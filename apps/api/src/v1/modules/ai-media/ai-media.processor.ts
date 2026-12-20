import { Processor } from '@nestjs/bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Job } from 'bullmq';
import { AiSeoService } from '@repo/ai/services/ai-seo-service';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import {
  AI_MEDIA_QUEUE,
  JOB_GENERATE_MEDIA_METADATA,
  JOB_GENERATE_MEDIA_METADATA_AND_NOTIFY,
} from '@repo/common-lib/constants/queues';
import { GenerateMediaMetadataInput } from '@repo/common-lib/types/ai';
import { ARTIST_PUBLIC_PAGES_CHANGED_EVENT } from '@repo/common-lib/constants/events';
import { GlobalProcessor } from 'src/common/processors/global.processor';
import { CategoriesService } from '../categories/categories.service';
import { CollectionRepository } from '../collections/collection.repository';
import { LocationService } from '../locations/location.service';
import { MediaRepository } from '../media/media.repository';
import { MediaService } from '../media/media.service';
import { PortfolioRepository } from '../portfolios/portfolio.repository';
import { ArtistPublicPagesChangedEvent } from '../edge-cache/events/artist-public-pages-changed.event';
import { AiMediaService } from './ai-media.service';
import { RequestService } from 'src/common/services/request.service';
import type { ApiLogger } from 'src/common/services/request.service';

@Processor(AI_MEDIA_QUEUE)
export class AiMediaProcessor extends GlobalProcessor {
  private readonly logger: ApiLogger;

  constructor(
    private readonly aiSeoService: AiSeoService,
    private readonly aiMediaService: AiMediaService,
    private readonly mediaService: MediaService,
    private readonly mediaRepository: MediaRepository,
    private readonly categoriesService: CategoriesService,
    private readonly portfolioRepository: PortfolioRepository,
    private readonly collectionRepository: CollectionRepository,
    private readonly locationService: LocationService,
    private readonly requestService: RequestService,
    private readonly eventEmitter: EventEmitter2,
  ) {
    super();
    this.logger = this.requestService.log('ai-media');
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case JOB_GENERATE_MEDIA_METADATA:
        return await this.generateMediaMetadata(job.data);
      case JOB_GENERATE_MEDIA_METADATA_AND_NOTIFY:
        return await this.generateMediaMetadataAndNotify(job.data);
      default:
        throw new Error(`Job name "${job.name}" not recognized`);
    }
  }

  private async generateMediaMetadataAndNotify(request: GenerateMediaMetadataInput) {
    return this.aiMediaService.generateMediaMetadataAndNotify(request);
  }

  /**
   * Generate SEO for a media image in ALL app languages (EN/ES/PT) + category tags in ONE call, then
   * persist: main-row EN fallback + language-neutral filename, the category pivot, and the per-locale
   * media_translations rows.
   */
  private async generateMediaMetadata(request: GenerateMediaMetadataInput) {
    const log = this.requestService.log('ai-media', { operation: 'generate-media-metadata' });

    try {
      const current = await this.mediaRepository.findOneByColumn('id', request.media_id);
      if (!current) {
        log.info('Skipping metadata generation: media is no longer live', {
          media_id: request.media_id,
          user_id: request.user_id,
        });
        return;
      }

      const [asset, categories, currentCategoryIds] = await Promise.all([
        this.mediaService.getAsset(request.media_id),
        this.categoriesService.findAllActive(),
        this.mediaRepository.categoryIdsByMediaId(request.media_id),
      ]);

      if (!asset) {
        throw new Error(`Media [${request.media_id}] not found`);
      }

      // The artist's own disciplines / styles, when they set any (at upload or in the editor): those
      // are final and the model only adds tags around them. With none, the model classifies as ever.
      // TAGS never count — they are the model's output, so an earlier run's tags do not make the
      // next run think the artist chose something. Intersected with the ACTIVE list, so a category
      // deactivated since is ignored instead of being fed back into the prompt.
      const currentIds = new Set(currentCategoryIds);
      const selectedCategories = categories.filter(
        (c) => c.type !== 'TAGS' && currentIds.has(c.id),
      );

      const location = asset.location_id
        ? await this.locationService.getSummaryById(asset.location_id)
        : null;

      // Like moderation, this is an `image_url` vision call: it cannot read an MP4. A video is
      // described from the frames sampled across it — the same real WebPs moderation judged —
      // falling back to the single poster frame for a video processed before previews existed.
      const urls =
        asset.media_type === 'VIDEO'
          ? asset.previews?.length
            ? asset.previews
            : [asset.thumbnail]
          : [asset.url];

      const metadata = await this.aiSeoService.generateMediaMetadata(
        urls,
        categories,
        {
          media_id: request.media_id,
          user_id: request.user_id,
          media_type: asset.media_type,
        },
        // The artist's own title/description/place — set at upload or edited later — so the model
        // can name what the pixels cannot (subject, project, where it was made).
        { title: asset.title, description: asset.description, location },
        selectedCategories,
        this.requestService.traceCarrier(),
      );

      if (!(await this.mediaRepository.findOneByColumn('id', request.media_id))) {
        log.info('Skipping metadata persistence: media is no longer live', {
          media_id: request.media_id,
          user_id: request.user_id,
        });
        return;
      }

      // EN row (fallback to first) → the main-row SEO columns; filename is shared across locales.
      const en =
        metadata.translations.find((t) => t.language_code === 'EN') ?? metadata.translations[0];

      const media = await this.mediaService.updateForUser(request.media_id, request.user_id, {
        seo_title: en?.seo_title ?? null,
        seo_description: en?.seo_description ?? null,
        seo_alt: en?.seo_alt ?? null,
        seo_generated_at: new Date(),
        // Only overwrite the filename when the model actually returned one (it shapes the asset path).
        ...(metadata.seo_filename ? { seo_filename: metadata.seo_filename } : {}),
      });

      await Promise.all([
        this.mediaService.attachCategoriesForUser(
          request.media_id,
          request.user_id,
          metadata.category_ids,
        ),
        this.mediaService.upsertSeoTranslations(request.media_id, metadata.translations),
        this.mediaService.invalidateSeoCache(media.public_id),
        this.markParentSeoStale(request.media_id),
        // Back to the status `completed_at` says the media earned, not a flat COMPLETED: this
        // job only parked the row in GENERATING_METADATA, and generating SEO text is not what
        // makes a media usable. `completed_at` is left untouched either way.
        this.mediaRepository.restoreStatus(request.media_id),
      ]);
      if (!(await this.mediaRepository.findOneByColumn('id', request.media_id))) {
        log.info('Skipping metadata notification: media is no longer live', {
          media_id: request.media_id,
          user_id: request.user_id,
        });
        return;
      }
      // The media's title, description and alt text (and its page's <head>) just changed. The
      // AND_NOTIFY job needs no purge of its own: it only reserves credits and queues this one.
      this.eventEmitter.emit(
        ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
        new ArtistPublicPagesChangedEvent(request.user_id),
      );

      await JobDispatcher.createOrUpdateUserNotificationJob({
        type: 'GENERATE_MEDIA_METADATA',
        user_id: request.user_id,
        entity_id: request.media_id,
        read_at: null,
      }, this.requestService.traceCarrier());

      return media;
    } catch (error) {
      if (!(await this.mediaRepository.findOneByColumn('id', request.media_id))) {
        log.info('Skipping metadata failure update: media is no longer live', {
          media_id: request.media_id,
          user_id: request.user_id,
        });
        return;
      }
      // A metadata failure must not drag the media down with it - the asset is still there and
      // still serving - so the row is released to its earned status rather than marked FAILED.
      await this.mediaRepository.restoreStatus(request.media_id);

      await JobDispatcher.createOrUpdateUserNotificationJob({
        type: 'FAILED_GENERATE_MEDIA_METADATA',
        user_id: request.user_id,
        entity_id: request.media_id,
        read_at: null,
      }, this.requestService.traceCarrier());

      throw error;
    }
  }

  /**
   * Portfolio/collection SEO is written from the text of the media they display, so an image that
   * only now received its own metadata leaves its parents describing content they can no longer see.
   * Nothing else marks them stale — the pivot changes, not their `updated_at`.
   *
   * Only the stamp is moved, so the nightly `AiTask` sweep regenerates them ONCE — and no sooner
   * than `SEO_REGENERATION_MIN_INTERVAL_DAYS` after their last rewrite. Generating here instead would
   * fire a call per image: an artist running AI across a gallery would pay for the same portfolio a
   * dozen times over and could exhaust their credits on intermediate results.
   *
   * Best-effort — a failure here must not fail the media generation the user paid for.
   */
  private async markParentSeoStale(mediaId: number): Promise<void> {
    try {
      await Promise.all([
        this.portfolioRepository.markSeoStaleByMediaId(mediaId),
        this.collectionRepository.markSeoStaleByMediaId(mediaId),
      ]);
    } catch (error) {
      this.logger.error(
        `Failed to mark parent SEO stale for media [${mediaId}] - ${error instanceof Error ? error.message : 'Unknown error'}`,
        {
          operation: 'mark-parent-seo-stale',
          error_name: error instanceof Error ? error.name : typeof error,
          error_message: error instanceof Error ? error.message : String(error),
        },
      );
    }
  }
}
