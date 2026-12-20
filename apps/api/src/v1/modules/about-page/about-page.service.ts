import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Helpers } from 'src/common/services/helpers.service';
import { AboutPageRepositoy } from './about-page.repository';
import { CreateAboutPageRequest } from './requests/create-about-page.request';
import {
  CreateAboutPageInput,
  UpdateAboutPageInput,
} from '@repo/common-lib/types/about-page';
import { generateUUID } from '@repo/common-lib/utils/uuid';
import { UpdateAboutPageRequest } from './requests/update-about-page.request';
import { AiModerationService } from '@repo/ai/services/ai-moderation-service';
import { MediaModerationException } from 'src/common/exceptions/media-moderation-exception';
import { RequestService } from 'src/common/services/request.service';
import {
  ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
  UPDATE_PROFILE_STATUS_EVENT,
} from '@repo/common-lib/constants/events';
import { UpdateProfileStatusEvent } from '../profile-status/events/update-profile-status.event';
import { ArtistPublicPagesChangedEvent } from '../edge-cache/events/artist-public-pages-changed.event';

@Injectable()
export class AboutPageService {
  constructor(
    private readonly aboutPageRepository: AboutPageRepositoy,
    private readonly helpers: Helpers,
    private readonly aiModerationService: AiModerationService,
    private readonly requestService: RequestService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  public async findOneByUser(id: number) {
    const result = await this.aboutPageRepository.getFirstByUser(id);
    if (result && result.photo) {
      result.photo = await this.helpers.getAsset(result.photo);
    }
    return result;
  }

  public async create({ photo, ...rest }: CreateAboutPageRequest) {
    // Never trust client-supplied user_id — always bind to the authenticated caller.
    const userId = this.requestService.user.id;
    const data: CreateAboutPageInput = { ...rest, user_id: userId };
    if (photo) {
      // `getPublicId` resolves to a `{ public_id }` row, not the id itself — interpolating it built
      // `users/[object Object]/about_page/…`, one prefix shared by every user. The authenticated
      // caller already carries its public id. `.webp` because setAsset always encodes WebP and the
      // storage layer derives Content-Type from the extension (no extension → octet-stream).
      const photoPath = `users/${this.requestService.user.public_id}/about_page/${await generateUUID()}.webp`;
      await this.helpers.setAsset({
        asset: photo,
        path: photoPath,
        targetSizeMb: 0.5,
        targetQuality: 90,
      });
      const photoUrl = await this.helpers.getAsset(photoPath);
      const { moderation } = await this.aiModerationService.moderateContent(photoUrl, {
        user_id: userId,
        moderated_for: 'about_page_photo',
      }, this.requestService.traceCarrier());
      if (!moderation.is_allowed) {
        await this.helpers.deleteAsset(photoPath);
        throw new MediaModerationException(moderation.reason);
      }
      data.photo = photoPath;
    }
    const aboutPage = await this.aboutPageRepository.create(data);
    this.eventEmitter.emit(
      UPDATE_PROFILE_STATUS_EVENT,
      new UpdateProfileStatusEvent(userId, { has_about_page: true }),
    );
    this.eventEmitter.emit(
      ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
      new ArtistPublicPagesChangedEvent(userId),
    );
    return aboutPage;
  }

  public async update(id: number, { photo, ...rest }: UpdateAboutPageRequest) {
    const data: UpdateAboutPageInput = rest;
    const aboutPage = await this.aboutPageRepository.getOneById(id);
    if (!aboutPage) {
      throw new NotFoundException();
    }
    if (aboutPage.user_id !== this.requestService.user.id) {
      throw new UnauthorizedException();
    }
    if (photo) {
      // Ownership is checked above, so the caller's public id is the owner's (see create()).
      const newPhotoPath = await this.helpers.setAsset({
        asset: photo,
        path: `users/${this.requestService.user.public_id}/about_page/${await generateUUID()}.webp`,
        targetSizeMb: 0.5,
        targetQuality: 90,
      });
      const photoUrl = await this.helpers.getAsset(newPhotoPath);
      const { moderation } = await this.aiModerationService.moderateContent(photoUrl, {
        user_id: aboutPage.user_id,
        moderated_for: `about_page_photo_${aboutPage.id}`,
      }, this.requestService.traceCarrier());
      if (!moderation.is_allowed) {
        await this.helpers.deleteAsset(newPhotoPath);
        throw new MediaModerationException(moderation.reason);
      }
      // Only delete the old photo after the new one passes moderation
      if (aboutPage.photo) {
        await this.helpers.deleteAsset(aboutPage.photo);
      }
      data.photo = newPhotoPath;
    }
    const updated = await this.aboutPageRepository.updateAndGet(id, data);
    this.eventEmitter.emit(
      ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
      new ArtistPublicPagesChangedEvent(aboutPage.user_id),
    );
    return updated;
  }

  public async delete(id: number) {
    const log = this.requestService.log('users', { operation: 'about-page.delete' });
    const aboutPage = await this.aboutPageRepository.getOneById(id);
    if (!aboutPage) {
      throw new NotFoundException();
    }
    if (aboutPage.user_id !== this.requestService.user.id) {
      throw new UnauthorizedException();
    }
    // Row first: a failed photo delete then leaves an orphaned file, never a page pointing at a missing photo.
    await this.aboutPageRepository.delete(id);
    if (aboutPage.photo) {
      try {
        await this.helpers.deleteAsset(aboutPage.photo);
      } catch (error) {
        log.error('About page photo delete failed', {
          about_page_id: id,
          path: aboutPage.photo,
          error,
        });
      }
    }
    log.info('About page deleted', {
      about_page_id: id,
      user_id: aboutPage.user_id,
    });
    this.eventEmitter.emit(
      UPDATE_PROFILE_STATUS_EVENT,
      new UpdateProfileStatusEvent(aboutPage.user_id, { has_about_page: false }),
    );
    this.eventEmitter.emit(
      ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
      new ArtistPublicPagesChangedEvent(aboutPage.user_id),
    );
  }
}
