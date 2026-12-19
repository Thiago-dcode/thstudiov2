import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { MediaRepository } from './media.repository';
import { CreateMediaAsyncRequest } from './requests/create-media-async.request';
import { CreateMediaUploadUrlRequest } from './requests/create-media-upload-url.request';
import { CheckMediaDuplicatesRequest } from './requests/check-media-duplicates.request';
import { StorageService } from '@repo/backend-lib/services/storage-service';
import { UserService } from '../users/users.service';
import { generateUUID } from '@repo/common-lib/utils/uuid';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { CreateMediaInput, CreateMediaUploadUrl, DeleteManyMediaError, DeleteManyMediaResult, Media, MediaDuplicateCheck, MediaIndexRequest, MediaWithUser, UpdateManyMediaFields, UpdateMediaInternalInput } from '@repo/common-lib/types/media';
import { MAX_MEDIA_FOLDER_UPDATE } from '@repo/common-lib/constants/limits';
import { EntitySeoMetadata, MediaSeoTranslation } from '@repo/common-lib/types/ai';
import { cleanObj } from '@repo/common-lib/utils/object';
import {
  ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
  UPDATE_PROFILE_STATUS_EVENT,
} from '@repo/common-lib/constants/events';
import {
  CACHE_KEY_MEDIA_DUPLICATE,
  CACHE_KEY_MEDIA_SEO,
  MEDIA_DUPLICATE_CACHE_TTL,
  SEO_METADATA_CACHE_TTL,
} from '@repo/common-lib/constants/cache';
import { IndexMediaRequest } from '../user-media/requests/index-media.request';
import { Helpers } from 'src/common/services/helpers.service';
import { UpdateProfileStatusEvent } from '../profile-status/events/update-profile-status.event';
import { DeleteManyMediaRequest } from './requests/delete-many-media.request';
import { UpdateManyMediaRequest } from './requests/update-many-media.request';
import { UpdateMediaRequest } from './requests/update-media.request';
import { UpdateMediaThumbnailTimeRequest } from './requests/update-media-thumbnail-time.request';
import { RequestService } from 'src/common/services/request.service';
import { DEFAULT_COMPRESSION_LVL } from '@repo/common-lib/constants/enums';
import { MediaHelper } from '@repo/common-lib/utils/media';
import type { LocationInput } from '@repo/common-lib/types/location';
import { LocationService } from '../locations/location.service';
import { TempUploadService } from 'src/common/services/temp-upload.service';
import { ArtistPublicPagesChangedEvent } from '../edge-cache/events/artist-public-pages-changed.event';
import type { ApiLogger } from 'src/common/services/request.service';
import type { MediaDeleteCandidate, MediaDeletionRecord } from '@repo/database/repositories/media';
import { artistMediaPath } from '@repo/common-lib/utils/artist-path';
import { withMediaNotificationSerialization } from 'src/common/utils/media-notification-serialization';

/** The 409 for an edit on a media a job is still working on (`MediaHelper.isLoading`). */
const MEDIA_BUSY_MESSAGE = 'The media is being processed. Try again in a moment.';

/** A replacement keeps the artist's placement flags; only a new row starts with them cleared. */
const replacementFields = (media: CreateMediaInput): UpdateMediaInternalInput => {
  const { is_featured: _featured, is_value_pillars: _pillars, is_highlight: _highlight, ...fields } = media;
  return fields;
};

/** The partial unique index `uq_media_owner_content_hash_live` refused a second live copy. */
const isLiveContentHashViolation = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false;
  const { constraint, message } = error as { constraint?: unknown; message?: unknown };
  const name = 'uq_media_owner_content_hash_live';
  return constraint === name || String(message).includes(name);
};

/** Whose media is being deleted; the public id names their storage folder. */
type MediaOwner = { id: number; public_id: string };
type PublicMediaDetailCandidate = MediaWithUser & {
  requested_to_delete_at?: Date | null;
  delete_tries?: number;
};
type MarkedMediaDeletion = MediaDeletionRecord & { newly_marked: boolean };
type DeleteSideEffectStep = 'notification' | 'seo-cache' | 'edge-purge' | 'logical-metrics' | 'profile-status';
type CleanupSideEffectStep = 'seo-cache' | 'logical-metrics' | 'edge-purge';
const DELETE_SIDE_EFFECT_MESSAGES: Record<DeleteSideEffectStep, string> = {
  notification: 'Media deletion notification queued',
  'seo-cache': 'Media SEO cache invalidated',
  'edge-purge': 'Artist edge purge emitted',
  'logical-metrics': 'Logical media metrics refresh queued',
  'profile-status': 'Profile media status refreshed',
};

/** A folder media edit with more eligible media than `MAX_MEDIA_FOLDER_UPDATE`. Thrown before any write. */
export class FolderMediaOverLimitError extends Error {
  constructor(
    readonly count: number,
    readonly limit: number,
  ) {
    super(`Folder media edit over the limit: ${count} > ${limit}`);
    this.name = 'FolderMediaOverLimitError';
  }
}

/** What a folder media edit wrote. Busy and blocked media are left out and only counted. */
export type FolderMediaBatchCounts = {
  updated: number;
  skipped_busy: number;
  skipped_blocked: number;
  categories_applied: number;
};

@Injectable()
export class MediaService {
  private readonly logger: ApiLogger;
  private readonly deleteLog: ApiLogger;
  private readonly cleanupLog: ApiLogger;

  constructor(
    private readonly mediaRepository: MediaRepository,
    private readonly userService: UserService,
    private readonly requestService: RequestService,
    private readonly storageService: StorageService,
    private readonly helpers: Helpers,
    private readonly eventEmitter: EventEmitter2,
    private readonly locationService: LocationService,
    private readonly tempUploads: TempUploadService,
  ) {
    this.logger = this.requestService.log('media');
    this.deleteLog = this.requestService.log('media', { operation: 'media-delete-request' });
    this.cleanupLog = this.requestService.log('media', { operation: 'media-delete-cleanup' });
  }

  /** The owner's public pages show this media (or its absence): purge their edge cache. */
  private emitArtistPagesChanged(userId: number): void {
    this.eventEmitter.emit(
      ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
      new ArtistPublicPagesChangedEvent(userId),
    );
  }

  /**
   * The column value for a picked place: `undefined` leaves `location_id` untouched, `null`
   * clears it, and a place resolves (find-or-create) into its `locations` row.
   *
   * A place that cannot be resolved is logged and skipped (`undefined`), never thrown: it is
   * optional context, and by the time a create gets here the file is already in storage — losing
   * the upload over its location would be the worse outcome.
   */
  private async resolveLocationId(
    location: LocationInput | null | undefined,
  ): Promise<number | null | undefined> {
    if (location === undefined) return undefined;
    if (location === null) return null;
    try {
      return (await this.locationService.resolve(location)).id;
    } catch (error) {
      this.requestService.log('media', { operation: 'location' }).error(
        `Could not resolve location "${location.place_id}": ${error instanceof Error ? error.message : 'Unknown error'}`,
        error,
      );
      return undefined;
    }
  }
  /**
   * Signs the video-only asset keys in place, leaving them untouched when the row has none.
   *
   * `previews[0]` is always the thumbnail's key and `video_preview` is the media's own key
   * whenever the source was short enough to be its own preview, so the same path gets signed
   * more than once per row. {@link Helpers.getAsset} caches by path, so that is a cache hit
   * rather than a second signature.
   */
  private async signVideoAssets(media: Media): Promise<void> {
    const [previews, videoPreview] = await Promise.all([
      media.previews?.length
        ? Promise.all(media.previews.map((path) => this.helpers.getAsset(path)))
        : Promise.resolve(media.previews),
      media.video_preview
        ? this.helpers.getAsset(media.video_preview)
        : Promise.resolve(media.video_preview),
    ]);
    media.previews = previews;
    media.video_preview = videoPreview;
  }

  public async findAll(
    data: IndexMediaRequest &
      Pick<MediaIndexRequest, 'ids' | 'with_usage_counts' | 'with_categories' | 'folder_id' | 'with_unfiled'>,
    options: { maxRows?: number } = {},
  ) {
    const result = await this.mediaRepository.getAll(data, options);
    return await Promise.all(
      result.map(async (media) => {
        if (media.thumbnail) {
          media.thumbnail = await this.helpers.getAsset(media.thumbnail);
        }
        if (media.url) {
          media.url = await this.helpers.getAsset(media.url);
        }
        await this.signVideoAssets(media);
        return media;
      }),
    );
  }
  public async getOneByPublicId(publicId: string) {
    const candidate = await this.mediaRepository.findOneByColumn('public_id', publicId) as
      | PublicMediaDetailCandidate
      | null;

    // Public read (PublicArtistGuard only vets the owner account): a blocked, switched-off or
    // never-processed or deletion-requested media is not public, so it must not hand out signed
    // asset URLs. The repository filters tombstones in SQL; checking the internal projection here
    // also prevents a stale/mocked row from reaching the signing calls.
    if (
      !candidate ||
      candidate.requested_to_delete_at != null ||
      candidate.blocked_at ||
      !candidate.is_active ||
      !candidate.completed_at
    ) return null;

    // Response types and serializers never expose tombstone internals, even if a repository
    // adapter happened to attach them to its row projection.
    const media = { ...candidate };
    delete media.requested_to_delete_at;
    delete media.delete_tries;

    const [thumbnail, url, tags, seo] = await Promise.all([
      this.helpers.getAsset(media.thumbnail),
      this.helpers.getAsset(media.url),
      this.mediaRepository.getTagsByMediaId(media.id),
      this.mediaRepository.getSeoTranslation(media.id),
      this.signVideoAssets(media),
    ]);

    media.thumbnail = thumbnail;
    media.url = url;
    // The page's alt text, JSON-LD and visible AI description follow the page language, like its
    // <meta> (getSeoMetadata); the main row's English SEO is the fallback — also when the
    // translation is blank, not only missing, so a page never loses its H1 to an empty string.
    if (seo) {
      media.seo_title = seo.seo_title?.trim() ? seo.seo_title : media.seo_title;
      media.seo_description = seo.seo_description?.trim()
        ? seo.seo_description
        : media.seo_description;
      media.seo_alt = seo.seo_alt?.trim() ? seo.seo_alt : media.seo_alt;
    }
    // Localized content tags (LLM-assigned) for JSON-LD keywords + on-page chips.
    (media as MediaWithUser).tags = tags;

    return media;
  }
  public async getAsset(id: number) {
    const media = await this.mediaRepository.findOneByColumn('id', id);
    if (!media) return null;
    const [thumbnail, url] = await Promise.all([
      this.helpers.getAsset(media.thumbnail),
      this.helpers.getAsset(media.url),
      this.signVideoAssets(media),
    ]);
    return {
      thumbnail,
      url,
      // Signed by `signVideoAssets` above; drop any that failed to resolve to a URL.
      previews: media.previews?.filter(Boolean) ?? null,
      media_type: media.media_type,
      // What the artist wrote on upload: context for metadata generation.
      title: media.title,
      description: media.description,
      location_id: media.location_id ?? null,
    }
  }

  /** Remove a single trailing file extension while keeping any forward-slash S3 dirs intact. */
  private stripExtension(name: string): string {
    return name.replace(/\.[^./\\]+$/, '');
  }

  /**
   * Storage keys for a media upload. Filename is derived from the upload only
   * (clients cannot set seo_filename; AI may overwrite it later) and is slugified, because the
   * key is interpolated straight into a CDN URL.
   * The per-media `mediaPublicId` folder isolates each media so two uploads (or an AI
   * rename) that resolve to the same filename never collide within the same user.
   * GIFs keep `.gif` so S3 ContentType matches the bytes; still images are stored as WebP;
   * videos are transcoded to `.mp4`.
   * The thumbnail is always WebP whatever the media is — see {@link MediaHelper.thumbnailPath}.
   *
   * These are the PUBLIC keys of the processed outputs. The untouched upload never gets one: it
   * waits in the private bucket (`TempUploadService.claimOriginal`) until the worker approves it.
   */
  private buildMediaStoragePaths(
    userPublicId: string,
    mediaPublicId: string,
    originalName: string,
    mediaType: Media['media_type'],
  ) {
    const filename = MediaHelper.storageFilename(
      this.stripExtension(originalName),
      mediaPublicId,
    );
    const extension = MediaHelper.outputExtension(mediaType);
    const mediaPath = `users/${userPublicId}/media/${mediaPublicId}/${filename}.${extension}`;
    return {
      filename,
      extension,
      mediaPath,
      thumbnailPath: MediaHelper.thumbnailPath(mediaPath),
    };
  }

  private async notifyMediaUpdate(media: Pick<Media, 'id' | 'user_id'>): Promise<void> {
    await JobDispatcher.createOrUpdateUserNotificationJob({
      type: 'CREATE_UPDATE_MEDIA',
      user_id: media.user_id,
      entity_id: media.id,
      read_at: null,
    }, this.requestService.traceCarrier());
  }

  /**
   * Never throws — safe to call from fire-and-forget work.
   *
   * @param options.deleteUpload - The presigned upload a rejected claim never got to promote out of
   * the private bucket. Best-effort: that bucket's lifecycle rule is the backstop, so a delete
   * failure here is not retried.
   * @param options.deleteOriginal - The claimed original no job will ever read. Best-effort too:
   * the stale cleanup and the `originals/` backstop rule remove it otherwise.
   */
  private async markCreateFailed(
    media: Pick<Media, 'id' | 'user_id' | 'public_id'>,
    reason: string,
    options?: {
      deleteUpload?: { userPublicId: string; uploadId: string };
      deleteOriginal?: string;
    },
  ): Promise<void> {
    const log = this.requestService.log('media', { operation: 'create' });
    try {
      await this.mediaRepository.updateById(media.id, {
        status: 'FAILED',
        failed_reason: reason,
        // FAILED and `completed_at` must never coexist - see the CHECK constraint on `media`.
        completed_at: null,
      });
      // Each delete on its own: one failing must not keep the other from running.
      const deletes: Promise<unknown>[] = [];
      if (options?.deleteUpload) {
        deletes.push(this.tempUploads.delete(
          options.deleteUpload.userPublicId,
          options.deleteUpload.uploadId,
        ));
      }
      if (options?.deleteOriginal) {
        deletes.push(this.tempUploads.deleteOriginal(options.deleteOriginal));
      }
      await Promise.allSettled(deletes);
      await this.notifyMediaUpdate(media);
      log.error('Marked media as FAILED after storage write', {
        media_id: media.id,
        public_id: media.public_id,
        failed_reason: reason,
      });
    } catch (error) {
      log.error(
        `Could not mark media as FAILED: ${error instanceof Error ? error.message : 'Unknown error'}`,
        error,
      );
    }
  }

  /**
   * Claims the presigned upload + process-media enqueue. Do not await from createAsync.
   *
   * "Claim" means `head()` the object the browser PUT to the private bucket, then move it to the
   * media's `originals/` prefix in that same bucket — a server-side copy + delete, so the bytes
   * never pass through this process. The original stays private: the job names both its key and
   * the public `media_path`, and only the worker writes there, after moderation approves. `url`
   * stays NULL until then, so no asset URL exists for an unprocessed upload.
   */
  private async writeOriginalAndEnqueue({
    media,
    uploadId,
    originalName,
    contentType,
    userPublicId,
    generate_metadata,
  }: {
    media: Media;
    uploadId: string;
    originalName: string;
    contentType: string;
    userPublicId: string;
    generate_metadata?: boolean;
  }): Promise<void> {
    const log = this.requestService.log('media', { operation: 'create' });
    // The DTO only carries the bare uuid; `TempUploadService` rebuilds the key under THIS user's
    // own prefix, so a uuid stolen from another session has nothing to claim.
    const upload = { userPublicId, uploadId };
    // Set once the claim succeeds; from then on a failure has an original to remove.
    let originalKey: string | null = null;
    try {
      const mediaType =
        media.media_type ??
        MediaHelper.getMediaTypeFromMimeType(contentType) ??
        'IMAGE';
      const { extension, mediaPath } = this.buildMediaStoragePaths(
        userPublicId,
        media.public_id,
        originalName,
        mediaType,
      );

      const head = await this.tempUploads.head(userPublicId, uploadId);
      if (!head) {
        log.error('Presigned upload not found', {
          media_id: media.id,
          upload_id: uploadId,
        });
        await this.markCreateFailed(media, 'Upload could not be found');
        return;
      }
      if (head.size === 0) {
        log.error('Presigned upload is empty', {
          media_id: media.id,
          upload_id: uploadId,
        });
        await this.markCreateFailed(media, 'Uploaded file is empty', {
          deleteUpload: upload,
        });
        return;
      }
      // Belt and braces on top of the `ContentLength` pinned into the presigned URL: that binds
      // the SIGNATURE, but nothing stops a client from PUTting a different tool or a raw curl
      // request against the same URL with a different body. This is the real check against the
      // per-type cap (`MediaHelper.maxUploadBytes`) — `createUploadUrl` only ever validated the
      // SIZE THE CLIENT DECLARED before any bytes existed.
      const maxBytes = MediaHelper.maxUploadBytes(contentType);
      if (!maxBytes || head.size > maxBytes) {
        log.error('Presigned upload exceeds the allowed size', {
          media_id: media.id,
          upload_id: uploadId,
          size: head.size,
          max_bytes: maxBytes,
        });
        await this.markCreateFailed(media, 'File exceeds the allowed size limit', {
          deleteUpload: upload,
        });
        return;
      }

      const claimLog = { media_id: media.id, upload_id: uploadId, step: 'claim-original' };
      log.info('Claiming presigned upload into storage', { ...claimLog, size: head.size });
      const claimed = await this.tempUploads.claimOriginal(userPublicId, uploadId, media.public_id);
      if (!claimed) {
        log.error('Storage promote returned false', claimLog);
        // No `deleteUpload` here: when it is unclear which side holds the bytes, deleting the
        // upload risks removing the only remaining copy. The original's key is deleted, since a
        // half-finished copy there is never read.
        await this.markCreateFailed(media, 'Storage write could not complete', {
          deleteOriginal: this.tempUploads.originalKey(userPublicId, media.public_id, uploadId),
        });
        return;
      }
      originalKey = claimed;
      log.info('Original claimed into private storage', claimLog);

      // `url` is left NULL: it only ever names a processed asset in the public bucket, and the
      // worker sets it when it commits COMPLETED. Do not spread the placeholder row: `extension`
      // is varchar(5).
      const stored = await this.mediaRepository.updateById(media.id, { extension });
      await this.notifyMediaUpdate(stored);
      await JobDispatcher.createProcessMediaJob({
        media: stored,
        generate_metadata,
        source: { original_key: claimed, media_path: mediaPath },
      }, this.requestService.traceCarrier());
      log.info('Enqueued process-media job', {
        media_id: media.id,
        public_id: media.public_id,
        source_store: 'private',
      });
    } catch (error) {
      log.error(
        `Storage write threw: ${error instanceof Error ? error.message : 'Unknown error'}`,
        error,
      );
      // Both, whichever side the bytes are on: past a claim the upload is already gone and the
      // original is never read, since no job was queued for it.
      await this.markCreateFailed(media, 'Something went wrong during creation', {
        deleteUpload: upload,
        ...(originalKey ? { deleteOriginal: originalKey } : {}),
      });
    }
  }

  public async createAsync({
    upload_id,
    original_name,
    content_type,
    generate_metadata,
    location,
    category_ids,
    thumbnail_time_seconds,
    folder_public_id,
    replace_if_duplicated,
    ...data
  }: CreateMediaAsyncRequest) {
    const log = this.requestService.log('media', { operation: 'create' });
    log.info('Starting async media create', {
      user_id: data.user_id,
      original_name,
      upload_id,
      content_type,
    });

    const [user, mediaPublicId, locationId, folderId] = await Promise.all([
      this.userService.findOne(data.user_id),
      generateUUID(),
      this.resolveLocationId(location),
      this.mediaRepository.resolveUploadFolderId(data.user_id, folder_public_id),
    ]);
    if (folder_public_id && folderId.fellBackToRoot) {
      log.warn('Upload folder not found for this user, filed in the root', {
        user_id: data.user_id,
        folder_public_id,
      });
    }

    // Checked before any row exists. The browser may already have PUT the file, so a refused upload's
    // temp object is removed here: nothing else ever claims it. Best-effort, so the 409 still returns.
    const duplicated = await this.isDuplicated(data.user_id, data.content_hash);
    if (duplicated && !replace_if_duplicated) {
      try {
        await this.tempUploads.delete(user.public_id, upload_id);
      } catch (error) {
        log.error(
          `Could not remove refused upload [${upload_id}]: ${error instanceof Error ? error.message : 'Unknown error'}`,
          error,
        );
      }
      throw new ConflictException('This file is already in your library');
    }

    const mediaType = MediaHelper.getMediaTypeFromMimeType(content_type) ?? 'IMAGE';
    // Replacing: the owner's live copy is updated in place, so it keeps its id, public id and URL,
    // its collections and portfolios. The processing job then rewrites its files.
    // A copy marked for deletion is never replaced: the lookup skips it, and a mark that lands after
    // the lookup is caught here, so the upload becomes a plain new media instead of an error.
    const found =
      duplicated && replace_if_duplicated
        ? await this.mediaRepository.findLiveOwnerMediaByContentHash(data.user_id, data.content_hash)
        : null;
    // Live means: the row exists and has no deletion mark. A missing row is not live.
    const current = found ? await this.mediaRepository.findDeletionRecordById(found.id) : null;
    const replacing = current && !current.requested_to_delete_at ? found : null;
    const publicId = replacing?.public_id ?? mediaPublicId;
    // Same slug the storage key will use, so `seo_filename` and the stored object stay aligned.
    const filename = MediaHelper.storageFilename(
      this.stripExtension(original_name),
      publicId,
    );
    const compressionLevel = data.compression_level || DEFAULT_COMPRESSION_LVL;

    // Placeholder row: files are not stored yet. Required columns get defaults;
    // shape / bytes / aspect_ratio are filled in when processing completes.
    const baseMedia: CreateMediaInput = {
      ...data,
      public_id: publicId,
      bytes: 0,
      thumbnail_bytes: 0,
      extension: null,
      url: null,
      seo_filename: filename,
      blocked_at: null,
      is_featured: false,
      is_value_pillars: false,
      is_highlight: false,
      aspect_ratio: '1:1',
      media_type: mediaType,
      is_active: true,
      // Seeded from the artist's own title only. There used to be a `"{username} photo"` fallback,
      // which an upload that never gets AI metadata then published as its <title> and image alt —
      // the handle the SEO rules forbid, and "photo" even on a video or GIF. Left empty, the pages
      // fall back to their localized, medium-neutral defaults instead.
      seo_title: data.seo_title || data.title,
      seo_alt: data.seo_alt || data.title,
      compression_level: compressionLevel,
      seo_description: data.seo_description || data.description,
      content_hash: data?.content_hash,
      status: 'UPLOADING',
      completed_at: null,
      failed_reason: null,
      location_id: locationId,
      folder_id: folderId.id,
      // A cover second only means something for a video; anything else would be a dead column.
      thumbnail_time_seconds: mediaType === 'VIDEO' ? thumbnail_time_seconds ?? null : null,
    };
    cleanObj(baseMedia);

    let mediaModel: Media;
    try {
      mediaModel = replacing
        ? await this.mediaRepository.updateById(replacing.id, replacementFields(baseMedia))
        : await this.mediaRepository.create(baseMedia);
    } catch (error) {
      // Two uploads of one file can both pass the check above; the partial unique index lets one win.
      if (isLiveContentHashViolation(error)) {
        try {
          await this.tempUploads.delete(user.public_id, upload_id);
        } catch (cleanupError) {
          log.error(
            `Could not remove refused upload [${upload_id}]: ${cleanupError instanceof Error ? cleanupError.message : 'Unknown error'}`,
            cleanupError,
          );
        }
        throw new ConflictException('This file is already in your library');
      }
      throw error;
    }
    log.info(replacing ? 'Replaced media row in place' : 'Created placeholder media row', {
      media_id: mediaModel.id,
      public_id: mediaModel.public_id,
      status: mediaModel.status,
    });
    // A live row with this fingerprint: any cached "not duplicated" answer is now wrong.
    await this.invalidateDuplicateCache(data.user_id, data.content_hash);

    // Stored now, before any AI job exists: the metadata job reads the pivot, and a media that
    // already has the artist's categories is classified by them rather than by the model.
    // Best-effort like the place — the file is already uploaded, and losing it over an optional
    // classification would be the worse outcome (the AI still fills it in when asked to).
    if (category_ids?.length) {
      try {
        await this.replaceCategories(mediaModel.id, category_ids);
      } catch (error) {
        log.error(
          `Could not attach categories to media [${mediaModel.id}]: ${error instanceof Error ? error.message : 'Unknown error'}`,
          error,
        );
      }
    }

    await this.notifyMediaUpdate(mediaModel);
    log.info('Enqueued CREATE_UPDATE_MEDIA notification', {
      media_id: mediaModel.id,
      user_id: mediaModel.user_id,
    });

    void this.writeOriginalAndEnqueue({
      media: mediaModel,
      uploadId: upload_id,
      originalName: original_name,
      contentType: content_type,
      userPublicId: user.public_id,
      generate_metadata,
    });
    return mediaModel;
  }

  /**
   * Issues a presigned PUT URL the browser uploads straight to, ahead of `createAsync`.
   *
   * This is the first point the per-type cap (`MediaHelper.maxUploadBytes`) is enforced against
   * anything the SERVER can act on — everywhere else it was (and, for the sync `POST /media`
   * multipart path, still is) only a browser-side check the client can trivially skip. It is
   * enforced again, against the object's REAL size, once the upload lands (see
   * `writeOriginalAndEnqueue`'s `head()` check) — this one only bounds what gets signed.
   */
  public async createUploadUrl(data: CreateMediaUploadUrlRequest): Promise<CreateMediaUploadUrl> {
    const maxBytes = MediaHelper.maxUploadBytes(data.content_type);
    if (!maxBytes || data.size > maxBytes) {
      throw new BadRequestException(
        `File size ${data.size} bytes exceeds the allowed maximum of ${maxBytes} bytes for "${data.content_type}"`,
      );
    }

    const publicIdRow = await this.userService.getPublicId(data.user_id);
    // `@ModelExist('users')` on the DTO only checks the row exists, not the `banned = false`
    // condition `getPublicId`'s query carries — so a banned user can pass validation and still
    // resolve to no public id here.
    if (!publicIdRow) {
      throw new UnauthorizedException();
    }

    // Refused before a URL is signed, so the browser never uploads a file the owner already has.
    // A replacing upload is let through: `createAsync` updates the existing copy.
    if (!data.replace_if_duplicated && (await this.isDuplicated(data.user_id, data.content_hash))) {
      throw new ConflictException('This file is already in your library');
    }

    return await this.tempUploads.createUploadUrl(publicIdRow.public_id, data.size);
  }


  /**
   * Whether the owner already holds a live media with this content fingerprint. Cached for
   * {@link MEDIA_DUPLICATE_CACHE_TTL}; the entry is dropped whenever such a media is created or
   * tombstoned (see {@link invalidateDuplicateCache}), so a deleted original stops counting at once.
   */
  public async isDuplicated(user_id: number, content_hash: string | null | undefined): Promise<boolean> {
    if (!content_hash) return false;
    return this.helpers.cacheRemember(
      CACHE_KEY_MEDIA_DUPLICATE(user_id, content_hash),
      () => this.mediaRepository.isMediaOwnerDuplicated(user_id, content_hash),
      { ttl: MEDIA_DUPLICATE_CACHE_TTL },
    );
  }

  /** Drops the duplicate-check entry for a fingerprint whose live rows just changed. */
  public async invalidateDuplicateCache(user_id: number, content_hash: string | null | undefined): Promise<void> {
    if (!content_hash) return;
    await this.helpers.deleteCached(CACHE_KEY_MEDIA_DUPLICATE(user_id, content_hash));
  }

  /**
   * For each fingerprint, whether the caller already holds a live media with it. One query for the
   * whole batch; answers keep the request's order and repeats. Not cached: a batch answer goes stale
   * as soon as any of its media is created or deleted, and the single-hash cache is per fingerprint.
   */
  public async checkDuplicates(body: CheckMediaDuplicatesRequest): Promise<MediaDuplicateCheck[]> {
    const userId = this.requestService.user.id;
    const held = new Set(
      await this.mediaRepository.findOwnerContentHashes(userId, body.content_hashes),
    );
    return body.content_hashes.map((content_hash): MediaDuplicateCheck => [content_hash, held.has(content_hash)]);
  }

  public async delete(id: number): Promise<void> {
    const owner = this.requestService.user;
    this.deleteLog.info('Media deletion started', {
      user_id: owner.id,
      media_count: 1,
      mode: 'single',
    });
    let media: { media: MediaDeletionRecord; newly_marked: boolean } | null;
    try {
      media = await this.markOwnedForDeletion(id, owner);
    } catch (error) {
      if (!(error instanceof HttpException) || error.getStatus() >= 500) {
        this.deleteLog.error('Media deletion mark failed', {
          step: 'mark',
          user_id: owner.id,
          media_id: id,
          error_name: error instanceof Error ? error.name : 'Unknown error',
        });
      }
      throw error;
    }
    if (!media) {
      throw new NotFoundException(`Media not found with id ${id}`);
    }
    await this.announceDeletionMarks(owner, [{ ...media.media, newly_marked: media.newly_marked }]);
    this.deleteLog.success('Media deletion request completed', {
      user_id: owner.id,
      media_count: 1,
      mode: 'single',
    });
  }

  /**
   * Atomically marks an owned media row. The record lookup deliberately includes existing
   * tombstones so repeating a delete can safely retry its idempotent side effects.
   */
  private async markOwnedForDeletion(
    id: number,
    owner: MediaOwner,
  ): Promise<{ media: MediaDeletionRecord; newly_marked: boolean } | null> {
    const media = await this.mediaRepository.findDeletionRecordById(id);
    if (!media) return null;
    if (media.user_id !== owner.id) {
      throw new UnauthorizedException();
    }
    const marked = await withMediaNotificationSerialization(() =>
      this.mediaRepository.markForDeletion(id),
    );
    if (marked) {
      await this.invalidateDuplicateCache(marked.media.user_id, marked.media.content_hash);
    }
    return marked;
  }

  /**
   * Removes a first upload whose processing died without ever reaching a verdict (see
   * `MediaCleanupTask`). The row goes first and only if it is still stale, so a job that finished
   * in the meantime keeps its media; storage and the owner's views follow the user delete.
   * False when the row was kept.
   */
  public async deleteStaleProcessing(
    media: Pick<Media, 'id' | 'user_id' | 'public_id'>,
    olderThanHours: number,
  ): Promise<boolean> {
    const owner = await this.userService.getPublicId(media.user_id);
    // No owner key (a banned account's lookup comes back empty) means no storage path to clean,
    // so the row stays rather than leaving its files orphaned.
    if (!owner) return false;

    const removed = await this.mediaRepository.deleteIfStaleProcessing(media.id, olderThanHours);
    if (!removed) return false;
    await this.invalidateDuplicateCache(removed.user_id, removed.content_hash);

    // Best-effort: the row is already gone, so a storage hiccup must not keep the owner's open
    // pages from hearing about it. Leftover files are logged with their path for a manual sweep.
    const directory = `users/${owner.public_id}/media/${media.public_id}`;
    try {
      await this.storageService.deleteDirectory(directory);
    } catch (error) {
      this.requestService
        .log('media', { operation: 'delete' })
        .error(
          `Could not remove storage for stale media [${media.id}] at ${directory}: ${error instanceof Error ? error.message : 'Unknown error'}`,
          error,
        );
    }
    // The original a dead job never got to delete. Best-effort too: the `originals/` backstop
    // expiry removes it otherwise.
    let originalsError: string | null = null;
    try {
      if (!(await this.tempUploads.deleteMediaOriginals(owner.public_id, media.public_id))) {
        originalsError = 'StorageDeleteReturnedFalse';
      }
    } catch (error) {
      originalsError = error instanceof Error ? error.name : 'Unknown error';
    }
    if (originalsError) {
      this.requestService
        .log('media', { operation: 'delete' })
        .error('Could not remove private originals for stale media', {
          media_id: media.id,
          user_id: media.user_id,
          error_name: originalsError,
        });
    }
    await this.announceDeleted(media);
    return true;
  }

  /**
   * Request-time effects after one or more rows have been tombstoned. All are repeat-safe.
   * `notify: false` skips the per-media DELETE_MEDIA notification: a folder batch sends one
   * BATCH_MEDIA_UPDATE for the whole batch instead. Everything else still runs.
   */
  async announceDeletionMarks(
    owner: MediaOwner,
    media: MarkedMediaDeletion[],
    mode?: 'folder',
    { notify = true }: { notify?: boolean } = {},
  ): Promise<void> {
    if (mode === 'folder') {
      this.deleteLog.info('Media deletion started', {
        user_id: owner.id,
        media_count: media.length,
        mode,
      });
    }
    for (const item of media) {
      this.deleteLog.info(item.newly_marked ? 'Media marked for deletion' : 'Media deletion mark already present', {
        step: 'mark',
        user_id: owner.id,
        media_id: item.id,
        public_id: item.public_id,
      });
      if (notify) {
        await this.runDeleteSideEffect('notification', owner.id, item.id, async () => {
          await JobDispatcher.createOrUpdateUserNotificationJob({
            type: 'DELETE_MEDIA',
            user_id: owner.id,
            entity_id: item.id,
            read_at: null,
          }, this.requestService.traceCarrier());
        });
      }
      await this.runDeleteSideEffect('seo-cache', owner.id, item.id, async () => {
        await this.invalidateSeoCache(item.public_id);
      });
    }

    await this.runDeleteSideEffect('edge-purge', owner.id, undefined, async () => {
      this.emitArtistPagesChanged(owner.id);
    });
    await this.runDeleteSideEffect('logical-metrics', owner.id, undefined, async () => {
      await JobDispatcher.createComputeUserMetricsJob(owner.id, this.requestService.traceCarrier());
    });
    await this.runDeleteSideEffect('profile-status', owner.id, undefined, async () => {
      const stillHasMedia = await this.mediaRepository.hasLiveMedia(owner.id);
      this.eventEmitter.emit(
        UPDATE_PROFILE_STATUS_EVENT,
        new UpdateProfileStatusEvent(owner.id, { has_media: stillHasMedia }),
      );
    });
  }

  private async runDeleteSideEffect(
    step: DeleteSideEffectStep,
    userId: number,
    mediaId: number | undefined,
    effect: () => Promise<void> | void,
  ): Promise<void> {
    try {
      await effect();
      const message = DELETE_SIDE_EFFECT_MESSAGES[step];
      this.deleteLog.info(message, {
        step,
        user_id: userId,
        ...(mediaId !== undefined && { media_id: mediaId }),
      });
    } catch (error) {
      this.deleteLog.error('Media deletion side effect failed', {
        step,
        user_id: userId,
        ...(mediaId !== undefined && { media_id: mediaId }),
        error_name: error instanceof Error ? error.name : 'Unknown error',
      });
    }
  }

  /**
   * Nightly hard delete: storage must report complete success before the conditional row delete.
   * Each failure increments the counter atomically; exactly its transition to three alerts.
   */
  async hardDeleteTombstone(
    media: MediaDeleteCandidate,
  ): Promise<'deleted' | 'failed' | 'gone'> {
    const log = this.cleanupLog;
    let step: 'storage-delete' | 'originals-delete' | 'delete-row' = 'storage-delete';
    try {
      const storageDeleted = await this.storageService.deleteDirectory(
        `users/${media.user_public_id}/media/${media.public_id}`,
      );
      if (!storageDeleted) {
        await this.recordDeleteAttemptFailure(media, step, 'StorageDeleteReturnedFalse');
        return 'failed';
      }
      log.info('Media storage removed', {
        step,
        user_id: media.user_id,
        media_id: media.id,
      });

      // Any original still waiting in the private bucket: a job that never ran, or a delete
      // that failed. Required like the public folder, so the row outlives neither.
      step = 'originals-delete';
      const originalsDeleted = await this.tempUploads.deleteMediaOriginals(
        media.user_public_id,
        media.public_id,
      );
      if (!originalsDeleted) {
        await this.recordDeleteAttemptFailure(media, step, 'StorageDeleteReturnedFalse');
        return 'failed';
      }
      log.info('Media originals removed', {
        step,
        user_id: media.user_id,
        media_id: media.id,
      });

      step = 'delete-row';
      const rowRemoved = await this.mediaRepository.deleteTombstoneById(media.id);
      if (!rowRemoved) return 'gone';
      log.info('Media row removed', {
        step,
        user_id: media.user_id,
        media_id: media.id,
      });
    } catch (error) {
      await this.recordDeleteAttemptFailure(
        media,
        step,
        error instanceof Error ? error.name : 'Unknown error',
      );
      return 'failed';
    }

    await this.runCleanupSideEffect('seo-cache', media, async () => {
      await this.invalidateSeoCache(media.public_id);
    });
    await this.runCleanupSideEffect('logical-metrics', media, async () => {
      await JobDispatcher.createComputeUserMetricsJob(media.user_id, this.requestService.traceCarrier());
    });
    await this.runCleanupSideEffect('edge-purge', media, async () => {
      this.emitArtistPagesChanged(media.user_id);
    });
    log.success('Media delete cleanup completed', {
      step: 'final-cleanup',
      user_id: media.user_id,
      media_id: media.id,
    });
    return 'deleted';
  }

  private async recordDeleteAttemptFailure(
    media: MediaDeleteCandidate,
    failedStep: string,
    errorName: string,
  ): Promise<void> {
    let attempts = media.delete_tries;
    let thresholdReached: boolean;
    try {
      const result = await this.mediaRepository.incrementDeleteTries(media.id);
      if (!result) return;
      attempts = result.delete_tries;
      thresholdReached = result.threshold_reached;
    } catch (error) {
      this.cleanupLog.error('Media delete cleanup failed', {
        step: failedStep,
        user_id: media.user_id,
        media_id: media.id,
        delete_tries: attempts,
        error_name: errorName,
        counter_update_failed: true,
        counter_error_name: error instanceof Error ? error.name : 'Unknown error',
      });
      return;
    }

    this.cleanupLog.error('Media delete cleanup failed', {
      step: failedStep,
      user_id: media.user_id,
      media_id: media.id,
      delete_tries: attempts,
      error_name: errorName,
    });
    if (thresholdReached) {
      this.cleanupLog.critical('Media delete retry threshold reached', {
        step: 'delete-retry-threshold',
        user_id: media.user_id,
        media_id: media.id,
        delete_tries: attempts,
        error_name: errorName,
      });
    }
  }

  private async runCleanupSideEffect(
    step: CleanupSideEffectStep,
    media: MediaDeleteCandidate,
    effect: () => Promise<void> | void,
  ): Promise<void> {
    try {
      await effect();
      this.cleanupLog.info('Media delete final cleanup step completed', {
        step,
        user_id: media.user_id,
        media_id: media.id,
      });
    } catch (error) {
      this.cleanupLog.error('Media delete final cleanup step failed', {
        step,
        user_id: media.user_id,
        media_id: media.id,
        error_name: error instanceof Error ? error.name : 'Unknown error',
      });
    }
  }

  /** What follows a non-tombstone delete: the owner's open pages drop the media and counts catch up. */
  private async announceDeleted(media: Pick<Media, 'id' | 'user_id'>): Promise<void> {
    await JobDispatcher.createOrUpdateUserNotificationJob({
      type: 'DELETE_MEDIA',
      user_id: media.user_id,
      entity_id: media.id,
      read_at: null,
    }, this.requestService.traceCarrier());

    await JobDispatcher.createComputeUserMetricsJob(media.user_id, this.requestService.traceCarrier());
    const stillHasMedia = await this.mediaRepository.hasLiveMedia(media.user_id);
    this.eventEmitter.emit(
      UPDATE_PROFILE_STATUS_EVENT,
      new UpdateProfileStatusEvent(media.user_id, {
        has_media: stillHasMedia,
      }),
    );
  }

  /**
   * The batch form of {@link delete}: every id must exist and belong to the caller (checked up
   * front, so a bad id deletes nothing), then they are deleted by {@link deleteManyForOwner}.
   */
  public async deleteMany(data: DeleteManyMediaRequest): Promise<DeleteManyMediaResult> {
    const userId = this.requestService.user.id;
    const ids = [...new Set(data.media)];

    const existing = await this.mediaRepository.findDeletionRecordsByIds(ids);
    if (existing.length !== ids.length) {
      throw new NotFoundException('One or more media were not found');
    }
    if (existing.some((media) => media.user_id !== userId)) {
      throw new UnauthorizedException();
    }

    return this.deleteManyForOwner(this.requestService.user, ids);
  }

  /**
   * Marks each of the owner's media in turn. A mark that fails is reported and the rest still run.
   * Owner-wide logical metrics/profile and edge effects are coalesced once per request.
   */
  public async deleteManyForOwner(
    owner: MediaOwner,
    ids: number[],
  ): Promise<DeleteManyMediaResult> {
    const deleted: number[] = [];
    const errors: DeleteManyMediaError[] = [];
    const marked: MarkedMediaDeletion[] = [];
    this.deleteLog.info('Media deletion started', {
      user_id: owner.id,
      media_count: ids.length,
      mode: 'batch',
    });
    for (const id of ids) {
      try {
        const result = await this.markOwnedForDeletion(id, owner);
        if (!result) {
          errors.push({ media_id: id, message: 'Media not found' });
          continue;
        }
        marked.push({ ...result.media, newly_marked: result.newly_marked });
        deleted.push(id);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        this.deleteLog.error('Media deletion mark failed', {
          step: 'mark',
          user_id: owner.id,
          media_id: id,
          error_name: error instanceof Error ? error.name : 'Unknown error',
        });
        errors.push({ media_id: id, message });
      }
    }

    if (marked.length) await this.announceDeletionMarks(owner, marked);
    this.deleteLog.success('Media deletion request completed', {
      user_id: owner.id,
      media_count: ids.length,
      marked_count: deleted.length,
      failed_count: errors.length,
      mode: 'batch',
    });

    return { deleted, errors };
  }

  public async update(
    id: number,
    data: UpdateMediaRequest & Pick<UpdateMediaInternalInput, 'seo_filename' | 'seo_generated_at'>,
  ) {
    // Checked here, not in `updateForUser`: the update and AI jobs persist through it while the
    // row is busy.
    const media = await this.mediaRepository.findById(id);
    if (media.user_id !== this.requestService.user.id) {
      throw new UnauthorizedException();
    }
    if (MediaHelper.isLoading(media)) {
      throw new ConflictException(MEDIA_BUSY_MESSAGE);
    }

    const result = await this.updateForUser(id, this.requestService.user.id, data);
    this.emitArtistPagesChanged(this.requestService.user.id);
    return result;
  }

  /**
   * The batch form of an edit: the same title, categories, place and visibility written onto every
   * listed media. An absent field is left alone; `title: ""`, `category_ids: []` and
   * `location: null` remove it. Categories replace each media's, exactly like
   * {@link replaceCategories} on a single edit.
   *
   * There is no transaction, so everything that can reject the request (ownership, the blocked
   * and busy checks, the categories, resolving the place) runs before the first write.
   */
  public async updateMany({ media, update }: UpdateManyMediaRequest): Promise<Media[]> {
    const userId = this.requestService.user.id;
    const ids = [...new Set(media)];
    const fields = this.batchUpdateFields(update);

    const log = this.requestService.log('media', { operation: 'update-many' });
    log.info('Batch media update started', { user_id: userId, media_count: ids.length, fields });

    const existing = await this.mediaRepository.findManyByIds(ids);
    if (existing.length !== ids.length) {
      throw new NotFoundException('One or more media were not found');
    }
    const foreignCount = existing.filter((item) => item.user_id !== userId).length;
    if (foreignCount) {
      log.critical('Batch media update on foreign media', {
        user_id: userId,
        foreign_count: foreignCount,
      });
      throw new UnauthorizedException();
    }
    if (existing.some((item) => item.blocked_at)) {
      throw new UnauthorizedException('This content is blocked media');
    }
    if (existing.some((item) => MediaHelper.isLoading(item))) {
      throw new ConflictException(MEDIA_BUSY_MESSAGE);
    }

    const { categoriesApplied } = await this.applyBatchUpdate(existing, ids, userId, update, { log });
    log.success('Batch media updated', {
      user_id: userId,
      media_count: ids.length,
      fields,
      categories_applied: categoriesApplied,
    });

    // With `categories`: the card's saved state comes from this response, not a page reload.
    return this.signBatchResult(ids, await this.mediaRepository.findManyByIdsWithCategories(ids));
  }

  /**
   * {@link updateMany} over every live media in one of the user's folders (or its whole tree), as
   * the folders service resolved them. Unlike a hand-picked selection, busy and blocked media don't
   * reject the request: they are left out and counted, so one upload still processing doesn't
   * block the whole folder. Runs in the folder media job, so it takes the owner as an argument.
   *
   * @throws FolderMediaOverLimitError when more than {@link MAX_MEDIA_FOLDER_UPDATE} media are
   * eligible. Nothing is written.
   */
  public async updateManyInFolder(
    userId: number,
    folder: { id: number },
    includeChildren: boolean,
    mediaIds: number[],
    update: UpdateManyMediaFields,
  ): Promise<FolderMediaBatchCounts> {
    const fields = this.batchUpdateFields(update);

    const log = this.requestService.log('media', { operation: 'update-folder-media' });
    const context = { user_id: userId, folder_id: folder.id, include_children: includeChildren };

    const rows = await this.mediaRepository.findManyByIds(mediaIds);
    // Can't happen while the repository scopes the ids by owner.
    const foreignCount = rows.filter((item) => item.user_id !== userId).length;
    if (foreignCount) {
      log.critical('Batch media update on foreign media', {
        user_id: userId,
        folder_id: folder.id,
        foreign_count: foreignCount,
      });
      throw new UnauthorizedException();
    }

    let skippedBusy = 0;
    let skippedBlocked = 0;
    const eligible: Media[] = [];
    for (const item of rows as (Media & { requested_to_delete_at?: Date | null })[]) {
      // The read already leaves marked media out; a row marked since is never written.
      if (item.requested_to_delete_at) continue;
      if (item.blocked_at) skippedBlocked++;
      else if (MediaHelper.isLoading(item)) skippedBusy++;
      else eligible.push(item);
    }

    if (eligible.length > MAX_MEDIA_FOLDER_UPDATE) {
      throw new FolderMediaOverLimitError(eligible.length, MAX_MEDIA_FOLDER_UPDATE);
    }

    let categoriesApplied = 0;
    if (eligible.length) {
      ({ categoriesApplied } = await this.applyBatchUpdate(
        eligible,
        eligible.map((item) => item.id),
        userId,
        update,
        { log, logContext: { folder_id: folder.id } },
      ));
    }
    log.success('Folder media batch updated', {
      ...context,
      updated: eligible.length,
      skipped_busy: skippedBusy,
      skipped_blocked: skippedBlocked,
      fields,
      categories_applied: categoriesApplied,
    });

    return {
      updated: eligible.length,
      skipped_busy: skippedBusy,
      skipped_blocked: skippedBlocked,
      categories_applied: categoriesApplied,
    };
  }

  /**
   * The key names a batch edit sets, for its log lines (the values, title and place, stay out).
   * @throws BadRequestException when none is set.
   */
  public batchUpdateFields(update: UpdateManyMediaFields): string[] {
    const fields = Object.entries(update)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);
    if (!fields.length) {
      throw new BadRequestException('Nothing to update');
    }
    return fields;
  }

  /**
   * Writes one batch edit to `rows`, already checked (owned, not blocked, not busy), in the order
   * of `ids` (the same media), then drops their cached SEO and purges the owner's edge cache.
   * `logContext` is added to the failure line.
   *
   * There is no transaction, so everything that can reject the request (the categories, resolving
   * the place) runs before the first write.
   */
  private async applyBatchUpdate(
    rows: Media[],
    ids: number[],
    userId: number,
    update: UpdateManyMediaFields,
    { log, logContext = {} }: { log: ApiLogger; logContext?: Record<string, unknown> },
  ): Promise<{ categoriesApplied: number }> {
    const { title, category_ids, location, is_active } = update;

    // Checked once for the whole batch: a replace with nothing selectable would wipe every media.
    let selectable: number[] = [];
    if (category_ids?.length) {
      selectable = await this.mediaRepository.selectableCategoryIds(category_ids);
      if (!selectable.length) {
        throw new BadRequestException('None of the picked categories can be applied');
      }
    }

    // Unlike a single edit, a place that cannot be resolved fails the request: nothing is lost by
    // asking again, and the rest of the batch would otherwise land without it.
    const locationId = await this.resolveLocationId(location);
    if (location && typeof locationId !== 'number') {
      throw new UnprocessableEntityException('Could not resolve location');
    }

    const rowFields: Parameters<MediaRepository['updateFieldsByIds']>[2] = {};
    if (title !== undefined) rowFields.title = title.trim() || null;
    if (locationId !== undefined) rowFields.location_id = locationId;
    if (is_active !== undefined) rowFields.is_active = is_active;
    // Set once something may have been written, so a failure after that point still purges.
    let written = false;
    try {
      if (Object.keys(rowFields).length) {
        await this.mediaRepository.updateFieldsByIds(ids, userId, rowFields);
        written = true;
      }

      if (category_ids !== undefined) {
        // One media at a time: each is a delete plus a handful of inserts, and a large batch
        // fired at once would take every connection in the pool.
        for (const [done, id] of ids.entries()) {
          // Before the call: a step that throws midway may already have deleted the old rows. The
          // step starts with a read, so this can purge when nothing was written; that is harmless
          // and cheaper than splitting the step to find out.
          written = true;
          try {
            await this.replaceCategories(id, selectable);
          } catch (error) {
            log.error('Batch media update failed', {
              step: 'replace-categories',
              user_id: userId,
              ...logContext,
              media_id: id,
              done,
              media_count: ids.length,
              error_name: error instanceof Error ? error.name : 'Unknown error',
            });
            throw error;
          }
        }
      }
    } catch (error) {
      // No transaction: the rows written so far stay written, so the cached SEO and the owner's
      // public pages must not keep serving what they showed before. A purge problem here must not
      // replace the error that is being reported.
      if (written) await this.announceBatchUpdated(rows, userId, { strict: false });
      throw error;
    }

    await this.announceBatchUpdated(rows, userId, { strict: true });
    return { categoriesApplied: selectable.length };
  }

  /**
   * What follows a batch write: each media's cached SEO is dropped, and the owner's edge cache is
   * purged once for the whole batch. The purge runs even when a cache delete throws (`finally`),
   * or the edge would keep serving what the write just changed (a media turned private).
   * `strict: false` swallows cache failures, for the path that is already reporting a different
   * error; `strict: true` rethrows the first one after the purge was emitted.
   */
  private async announceBatchUpdated(
    items: Pick<Media, 'public_id'>[],
    userId: number,
    { strict }: { strict: boolean },
  ): Promise<void> {
    const invalidations = items.map((item) => this.invalidateSeoCache(item.public_id));
    try {
      if (strict) await Promise.all(invalidations);
      else await Promise.allSettled(invalidations);
    } finally {
      this.emitArtistPagesChanged(userId);
    }
  }

  /** A batch edit's rows in the order they were asked for, with their assets signed. */
  private async signBatchResult(ids: number[], updated: Media[]): Promise<Media[]> {
    const byId = new Map(updated.map((media) => [media.id, media]));

    return Promise.all(
      ids.map(async (id) => {
        const media = byId.get(id);
        if (!media) {
          throw new NotFoundException('One or more media were not found');
        }
        if (media.thumbnail) {
          media.thumbnail = await this.helpers.getAsset(media.thumbnail);
        }
        if (media.url) {
          media.url = await this.helpers.getAsset(media.url);
        }
        await this.signVideoAssets(media);
        return media;
      }),
    );
  }

  public async updateForUser(
    id: number,
    userId: number,
    data: UpdateMediaRequest & Pick<UpdateMediaInternalInput, 'seo_filename' | 'seo_generated_at'>,
  ) {
    cleanObj(data);

    const media = await this.mediaRepository.findById(id);
    if (media.user_id !== userId) {
      throw new UnauthorizedException();
    }

    const { location, category_ids, ...fields } = data;
    const internalData: UpdateMediaInternalInput = { ...fields };
    const locationId = await this.resolveLocationId(location);
    if (locationId !== undefined) internalData.location_id = locationId;

    // On the FIRST SEO generation, rename the stored objects so their S3 keys become keyword-rich.
    // Every asset the media owns is moved so they stay aligned (as the processor produces them):
    // the media file, its thumbnail, a video's sampled frames, and its preview clip.
    if (data.seo_filename && !media.seo_generated_at && media.url) {
      // Slugified like an upload: the prompt asks the model for a URL-safe filename but nothing
      // makes it comply, and this value goes straight into an S3 key.
      const newFilename = MediaHelper.storageFilename(
        this.stripExtension(data.seo_filename),
        media.public_id,
      );
      const dir = media.url.slice(0, media.url.lastIndexOf('/'));
      const currentFilename = this.stripExtension(media.url.slice(dir.length + 1));
      if (newFilename && newFilename !== currentFilename) {
        const extension = media.extension || MediaHelper.outputExtension(media.media_type);
        const newUrl = `${dir}/${newFilename}.${extension}`;
        // Rename only — the object is moved, not re-encoded, so it keeps whatever format it was
        // written in. Rows created before thumbnails were standardised on WebP may still hold a
        // `.gif` thumbnail, and moving that under a `.webp` key would mislabel its ContentType.
        const keepExtension = (current: string, target: string) =>
          MediaHelper.withExtension(target, current.split('.').pop() || 'webp');

        const newPreviews = media.previews?.length
          ? media.previews.map((path, index) =>
            keepExtension(path, MediaHelper.previewScreenshotPath(newUrl, index)),
          )
          : media.previews;

        // A video's thumbnail IS `previews[0]`, and that has to survive the rename: giving it a
        // `-thumbnail.webp` key of its own would move the object out from under `previews[0]`,
        // leaving a dangling reference nothing would ever repair.
        const thumbnailIsFirstPreview =
          !!newPreviews?.length && media.thumbnail === media.previews?.[0];
        const newThumbnail = !media.thumbnail
          ? media.thumbnail
          : thumbnailIsFirstPreview
            ? newPreviews![0]
            : keepExtension(media.thumbnail, MediaHelper.thumbnailPath(newUrl));

        // `video_preview` equal to `url` means the video is its own preview: it needs the new
        // key, but the move of the media itself is the only move there is.
        const videoPreviewIsMedia = media.video_preview === media.url;
        const newVideoPreview = !media.video_preview
          ? media.video_preview
          : videoPreviewIsMedia
            ? newUrl
            : keepExtension(media.video_preview, MediaHelper.videoPreviewPath(newUrl));

        // Keyed by source so each object moves exactly once — the aliases above mean the same
        // key can be reached from two columns, and the second move would fail with the source
        // already gone.
        const moves = new Map<string, string>([[media.url, newUrl]]);
        media.previews?.forEach((path, index) => {
          const target = newPreviews?.[index];
          if (target) moves.set(path, target);
        });
        if (media.thumbnail && newThumbnail) {
          moves.set(media.thumbnail, newThumbnail);
        }
        if (media.video_preview && newVideoPreview && !videoPreviewIsMedia) {
          moves.set(media.video_preview, newVideoPreview);
        }

        await Promise.all(
          [...moves].map(([from, to]) => this.helpers.moveAsset(from, to)),
        );

        media.url = newUrl;
        internalData.url = newUrl;
        internalData.seo_filename = newFilename;
        if (media.thumbnail && newThumbnail) {
          media.thumbnail = newThumbnail;
          internalData.thumbnail = newThumbnail;
        }
        if (newPreviews?.length) {
          media.previews = newPreviews;
          internalData.previews = newPreviews;
        }
        if (media.video_preview && newVideoPreview) {
          media.video_preview = newVideoPreview;
          internalData.video_preview = newVideoPreview;
        }
      }
    }

    // `[]` is a real instruction here (the artist cleared them), `undefined` is "leave alone".
    if (category_ids !== undefined) {
      await this.replaceCategories(id, category_ids);
    }

    // Process assets once and store them (using the possibly-renamed key)
    const processedThumbnail = media.thumbnail
      ? await this.helpers.getAsset(media.thumbnail)
      : media.thumbnail;
    const processedUrl = media.url
      ? await this.helpers.getAsset(media.url)
      : media.url;

    if (!Object.values(internalData).length) {
      // A categories-only edit changes nothing on the row, but the cached SEO payload is keyed by it.
      if (category_ids !== undefined) await this.invalidateSeoCache(media.public_id);
      // Return media with processed assets
      media.thumbnail = processedThumbnail;
      media.url = processedUrl;
      return media;
    }

    const result = await this.mediaRepository.updateById(id, internalData);

    // Reuse the processed assets
    result.thumbnail = processedThumbnail;
    result.url = processedUrl;

    // SEO (title/description/alt/blocked/active) may have changed → drop the cached metadata.
    await this.invalidateSeoCache(media.public_id);

    return result;
  }

  public async updateAsync(id: number, data: UpdateMediaRequest) {
    const userId = this.requestService.user.id;
    const media = await this.mediaRepository.findById(id);

    if (!media || media.user_id !== userId) {
      throw new UnauthorizedException();
    }

    // A conditional claim rather than a status check: a second job for a busy media would be
    // dropped by its deterministic jobId, losing that edit.
    if (!(await this.mediaRepository.claimForUpdate(id, userId))) {
      throw new ConflictException(MEDIA_BUSY_MESSAGE);
    }

    const updatingMedia: Media = { ...media, status: 'UPDATING' };
    let step: 'notify' | 'enqueue' = 'notify';

    try {
      await this.notifyMediaUpdate(updatingMedia);

      step = 'enqueue';
      await JobDispatcher.createUpdateMediaJob({
        media_id: id,
        user_id: userId,
        data,
      }, this.requestService.traceCarrier());

      this.logger.info(`Update media job enqueued: media [${id}]`, {
        media_id: id,
        user_id: userId,
      });

      return updatingMedia;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const lower = message.toLowerCase();
      if (
        step === 'enqueue' &&
        lower.includes('job') &&
        (lower.includes('already') || lower.includes('exists') || lower.includes('exist'))
      ) {
        this.logger.info(`Update media job already queued (skipped): media [${id}]`);
        return updatingMedia;
      }
      await this.releaseUpdateClaim(id, userId, step, error);
      throw error;
    }
  }

  /**
   * Hands a claimed row back when no job was queued to do it. Never throws, so the caller's error
   * is the one that reaches the client.
   */
  private async releaseUpdateClaim(
    id: number,
    userId: number,
    step: 'notify' | 'enqueue',
    error: unknown,
  ): Promise<void> {
    let releaseErrorName: string | undefined;
    try {
      await this.mediaRepository.restoreStatus(id);
    } catch (releaseError) {
      releaseErrorName = releaseError instanceof Error ? releaseError.name : 'Unknown error';
    }
    this.requestService.log('media', { operation: 'update-async' }).error('Media update enqueue failed', {
      step,
      user_id: userId,
      media_id: id,
      error_name: error instanceof Error ? error.name : 'Unknown error',
      ...(releaseErrorName && { release_error_name: releaseErrorName }),
    });
  }

  /**
   * Queues a new cover for a finished video. The frame is extracted and moderated by the worker
   * (`JOB_SET_VIDEO_THUMBNAIL`), which notifies the owner either way, so this returns the media
   * as it stands — the editor waits for that notification rather than for this response.
   */
  public async updateThumbnailTime(id: number, { thumbnail_time_seconds }: UpdateMediaThumbnailTimeRequest) {
    const userId = this.requestService.user.id;
    const media = await this.mediaRepository.findById(id);

    if (!media || media.user_id !== userId) {
      throw new UnauthorizedException();
    }
    if (media.media_type !== 'VIDEO') {
      throw new BadRequestException('Only a video has a cover frame to pick');
    }
    if (!media.completed_at || media.status === 'FAILED') {
      throw new BadRequestException('The video is still processing');
    }
    // An edit or the AI metadata job may be renaming every frame key right now (the first SEO
    // generation moves them all); a cover swapped in underneath would be moved out from under it.
    if (MediaHelper.isLoading(media)) {
      throw new ConflictException('The video is being updated. Try again in a moment.');
    }

    // Takes this pick's sequence number in one conditional UPDATE. The worker commits a cover only
    // while its seq is still the requested one, so the artist's last pick wins. Null means the row
    // went busy, was deleted or changed hands since the read above.
    const seq = await this.mediaRepository.claimCoverRequest(id, userId);
    if (seq === null) {
      throw new ConflictException('The video is being updated. Try again in a moment.');
    }

    const log = this.requestService.log('media', { operation: 'set-video-thumbnail' });
    try {
      await JobDispatcher.createSetVideoThumbnailJob({
        media_id: id,
        thumbnail_time_seconds,
        seq,
      }, this.requestService.traceCarrier());
    } catch (error) {
      // The bumped counter stays: a later pick takes the next number, and no job carries this one.
      log.error('Cover change enqueue failed', {
        step: 'enqueue',
        media_id: id,
        user_id: userId,
        seq,
        error_name: error instanceof Error ? error.name : typeof error,
      });
      throw error;
    }
    log.info('Cover change queued', { media_id: id, user_id: userId, seq, thumbnail_time_seconds });
    // The worker purges again once the new cover is stored; this one is coalesced with it when the
    // extraction finishes inside the debounce window.
    this.emitArtistPagesChanged(userId);

    return media;
  }

  /** Clear the cached SEO metadata for a media (all locales). */
  public async invalidateSeoCache(publicId: string) {
    await this.helpers.deleteCached(CACHE_KEY_MEDIA_SEO(publicId), {
      appended_language: true,
    });
  }

  /**
   * Replace the media's category tags with `categoryIds` (media_categories pivot).
   * Ownership-checked like {@link update}. A no-op (returns early) when the list is empty so an
   * empty AI result does not wipe existing tags.
   */
  public async attachCategories(id: number, categoryIds: number[]) {
    return this.attachCategoriesForUser(id, this.requestService.user.id, categoryIds);
  }

  public async attachCategoriesForUser(
    id: number,
    userId: number,
    categoryIds: number[],
  ) {
    if (!categoryIds.length) return;

    const media = await this.mediaRepository.findById(id);
    if (media.user_id !== userId) {
      throw new UnauthorizedException();
    }

    return this.mediaRepository.attach('media_categories', {
      modelCol: 'media_id',
      modelValue: id,
      attachCol: 'category_id',
      valuesToAttach: categoryIds,
      removePrevious: true,
    });
  }

  /**
   * Sets the artist's disciplines / art styles, replacing every category the media had — including
   * its AI tags, which the next metadata run regenerates around the new set. Unlike
   * {@link attachCategoriesForUser}, an empty list is honoured: it clears them.
   *
   * Ids are filtered down to what a person may pick (active, not TAGS) first, so this is safe to
   * hand a client-supplied list. Ownership is the caller's job (`createAsync` just made the row,
   * `updateForUser` checked it).
   */
  private async replaceCategories(id: number, categoryIds: number[]) {
    const selectable = await this.mediaRepository.selectableCategoryIds(categoryIds);
    return this.mediaRepository.attach('media_categories', {
      modelCol: 'media_id',
      modelValue: id,
      attachCol: 'category_id',
      valuesToAttach: selectable,
      removePrevious: true,
    });
  }

  /**
   * Persist per-locale media SEO (media_translations). Called right after {@link update}, which
   * already ownership-checks the media, so no extra check here. No-op on an empty list.
   */
  public async upsertSeoTranslations(id: number, rows: MediaSeoTranslation[]) {
    if (!rows.length) return;
    return this.mediaRepository.upsertSeoTranslations(id, rows);
  }

  /**
   * Lean, locale-resolved SEO for `generateMetadata` on the media detail page.
   * Cached per (publicId, language); invalidated on media update.
   */
  public async getSeoMetadata(publicId: string): Promise<EntitySeoMetadata | null> {
    // Cache the thumbnail PATH (stable); sign `og_image` fresh per request (presigned URL expires ~1h).
    const cached = await this.helpers.cacheRemember(
      CACHE_KEY_MEDIA_SEO(publicId),
      async () => {
        const meta = await this.mediaRepository.getSeoMetadataByPublicId(publicId);
        if (!meta) return null;
        return {
          title: meta.title,
          description: meta.description,
          seo_title: meta.seo_title,
          seo_description: meta.seo_description,
          thumbnail_path: meta.thumbnail,
          canonical_path: artistMediaPath(meta.username, publicId),
          // Mirrors the sitemap (`INDEXABLE_MEDIA_PREDICATE`): atelier-only drafts, unprocessed
          // uploads and an incomplete artist's work stay out of the index even when someone has the
          // URL. A public media with no text of its own is `noindex, follow`: too thin to rank, but
          // its links (artist, portfolio) are still worth crawling.
          noindex: meta.is_indexable ? false : meta.is_public ? ('follow' as const) : true,
        };
      },
      { ttl: SEO_METADATA_CACHE_TTL, append_language: true },
    );
    if (!cached) return null;
    // The cached payload may predate the request-time mark. Re-read deletion state on every hit
    // and do so before signing the cached path for `og_image`.
    if (await this.mediaRepository.isTombstonedByPublicId(publicId)) return null;
    const { thumbnail_path, ...rest } = cached;
    return {
      ...rest,
      og_image: thumbnail_path ? await this.helpers.getAsset(thumbnail_path) : null,
    };
  }
}
