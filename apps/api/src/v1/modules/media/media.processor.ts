import { Processor } from '@nestjs/bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Job } from 'bullmq';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import {
  JOB_INVALIDATE_MEDIA_SEO_CACHE,
  JOB_UPDATE_MEDIA,
  MEDIA_UPDATE_QUEUE,
} from '@repo/common-lib/constants/queues';
import {
  InvalidateMediaSeoCacheJobInput,
  UpdateMediaJobInput,
} from '@repo/common-lib/types/media';
import { ARTIST_PUBLIC_PAGES_CHANGED_EVENT } from '@repo/common-lib/constants/events';
import { GlobalProcessor } from 'src/common/processors/global.processor';
import { ArtistPublicPagesChangedEvent } from '../edge-cache/events/artist-public-pages-changed.event';
import { MediaRepository } from './media.repository';
import { MediaService } from './media.service';
import { RequestService } from 'src/common/services/request.service';

@Processor(MEDIA_UPDATE_QUEUE)
export class MediaProcessor extends GlobalProcessor {
  constructor(
    private readonly mediaService: MediaService,
    private readonly mediaRepository: MediaRepository,
    private readonly requestService: RequestService,
    private readonly eventEmitter: EventEmitter2,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case JOB_UPDATE_MEDIA:
        return await this.handleUpdateMedia(job.data);
      case JOB_INVALIDATE_MEDIA_SEO_CACHE:
        // Sent by the worker after it changed a media's cover: `og:image` is cached by path.
        return await this.mediaService.invalidateSeoCache(
          (job.data as InvalidateMediaSeoCacheJobInput).public_id,
        );
      default:
        throw new Error(`Job name "${job.name}" not recognized`);
    }
  }

  private async handleUpdateMedia(input: UpdateMediaJobInput) {
    const log = this.requestService.log('media', { operation: JOB_UPDATE_MEDIA });

    const current = await this.mediaRepository.findOneByColumn('id', input.media_id);
    if (!current) {
      log.info('Skipping media update: media is no longer live', {
        media_id: input.media_id,
        user_id: input.user_id,
      });
      return;
    }

    try {
      const result = await this.mediaService.updateForUser(
        input.media_id,
        input.user_id,
        input.data,
      );

      // Never a flat `status: 'COMPLETED'`. This job edits metadata; it does not upload
      // anything, so it has no business minting a completion. `restoreStatus` hands the row back
      // to whatever `completed_at` says it had already earned - which for the ordinary case (an
      // edit on a finished media) is COMPLETED, and for an edit on a failed or still-processing
      // one is the FAILED / UPLOADING it was before. `completed_at` itself is never touched on
      // this path, so an edit mid-processing leaves the upload's own verdict alone.
      const restored = await this.mediaRepository.restoreStatus(input.media_id);
      if (!restored) {
        log.info('Skipping media update notification: media is no longer live', {
          media_id: input.media_id,
          user_id: input.user_id,
        });
        return result;
      }

      await JobDispatcher.createOrUpdateUserNotificationJob({
        type: 'CREATE_UPDATE_MEDIA',
        user_id: input.user_id,
        entity_id: input.media_id,
        read_at: null,
      }, this.requestService.traceCarrier());
      this.eventEmitter.emit(
        ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
        new ArtistPublicPagesChangedEvent(input.user_id),
      );

      return result;
    } catch (error) {
      // Same restore as the success path: the edit failing says nothing about whether the media
      // behind it is usable, so the row goes back exactly where it was rather than being
      // promoted to COMPLETED or demoted to FAILED by an unrelated job.
      const restored = await this.mediaRepository.restoreStatus(input.media_id);
      if (restored) {
        await JobDispatcher.createOrUpdateUserNotificationJob({
          type: 'CREATE_UPDATE_MEDIA',
          user_id: input.user_id,
          entity_id: input.media_id,
          read_at: null,
        }, this.requestService.traceCarrier());
      }
      throw error;
    }
  }
}
