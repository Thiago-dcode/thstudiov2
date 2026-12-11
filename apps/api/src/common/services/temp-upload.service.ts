import { BadRequestException, Injectable } from '@nestjs/common';
import { StorageService } from '@repo/backend-lib/services/storage-service';
import { FactoryStorageService } from '@repo/backend-lib/services/storage-service';
import { s3PrivateStorageConfig } from '@repo/backend-lib/config/storage';
import { generateUUID } from '@repo/common-lib/utils/uuid';
import { PRIVATE_ORIGINALS_PREFIX } from '@repo/common-lib/constants/media';
import type { CreateMediaUploadUrl } from '@repo/common-lib/types/media';
import { apiLogger } from 'src/common/services/request.service';

/** Upload lifecycle start. The presigned URL is a bearer write link and is never logged. */
const uploadLog = apiLogger('storage', { operation: 'upload-url' });

/**
 * Expiry for a presigned upload URL. Deliberately short and independent of
 * `S3StorageConfig.signedUrlExpiration` (1h, used for asset display links): this URL is a one-shot
 * write, not a link a page keeps around, and a shorter window shrinks how long a leaked URL stays
 * useful.
 */
const UPLOAD_URL_EXPIRATION_SECONDS = 15 * 60;

/** Every presigned upload lives under this prefix; the private bucket's lifecycle rule expires it. */
const UPLOADS_PREFIX = 'uploads';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Both key segments must be uuids. The DTOs already validate `upload_id`, but this is the one
 * place keys are built, so it refuses anything that could reshape the key itself — and
 * `deleteUser` deletes recursively, so a blank or malformed public id must never widen its prefix.
 */
const assertUuid = (value: string, what: string) => {
  if (!UUID_PATTERN.test(value)) {
    throw new BadRequestException(`Invalid ${what}`);
  }
};

/**
 * The single owner of presigned uploads (media, avatar, banner): issues the URL, then inspects,
 * downloads, claims or deletes what the browser PUT. Nothing else builds a private-bucket upload or
 * original key.
 *
 * The objects live in the PRIVATE bucket, never the media bucket: they are unvalidated,
 * unmoderated bytes, and the media bucket is the public CDN origin. That includes claimed media
 * originals: a claim moves the upload to `originals/{userPublicId}/{mediaPublicId}/{uploadId}`, in
 * the same bucket, where it waits for the worker to moderate it. Only the worker's approved
 * outputs ever reach the media bucket.
 *
 * Every method takes the caller's `userPublicId` and rebuilds the key from it, and clients only
 * ever hold the bare `uploadId` — so an upload id stolen from another session resolves under the
 * caller's own prefix, where nothing exists.
 */
@Injectable()
export class TempUploadService {
  /** Created on first use so the API can boot without PRIVATE_BUCKET until an upload happens. */
  private storage?: StorageService;

  private get privateStorage(): StorageService {
    this.storage ??= FactoryStorageService.create(s3PrivateStorageConfig());
    return this.storage;
  }

  private userPrefix(userPublicId: string): string {
    assertUuid(userPublicId, 'user id');
    return `${UPLOADS_PREFIX}/${userPublicId}/`;
  }

  /**
   * Extensionless on purpose: the client is handed only `uploadId`, so the key must be
   * rebuildable from the authenticated user alone. The served `ContentType` is re-derived from the
   * destination key when the object is promoted (`S3StorageService.promoteFrom`).
   */
  private key(userPublicId: string, uploadId: string): string {
    assertUuid(uploadId, 'upload id');
    return `${this.userPrefix(userPublicId)}${uploadId}`;
  }

  /**
   * Where a claimed media original waits for moderation. `uploadId` keeps every claim's key
   * unique, so a replace-in-place upload never collides with one still being processed. Outside
   * `uploads/`, so that prefix's short expiry never removes an original from a backed-up queue.
   */
  originalKey(userPublicId: string, mediaPublicId: string, uploadId: string): string {
    return `${this.mediaOriginalsPrefix(userPublicId, mediaPublicId)}${this.uuid(uploadId, 'upload id')}`;
  }

  private userOriginalsPrefix(userPublicId: string): string {
    return `${PRIVATE_ORIGINALS_PREFIX}/${this.uuid(userPublicId, 'user id')}/`;
  }

  private mediaOriginalsPrefix(userPublicId: string, mediaPublicId: string): string {
    return `${this.userOriginalsPrefix(userPublicId)}${this.uuid(mediaPublicId, 'media id')}/`;
  }

  private uuid(value: string, what: string): string {
    assertUuid(value, what);
    return value;
  }

  /** Presigned PUT bound to `size` bytes. Callers enforce their own per-type caps before this. */
  async createUploadUrl(
    userPublicId: string,
    size: number,
  ): Promise<CreateMediaUploadUrl> {
    const uploadId = await generateUUID();
    const uploadUrl = await this.privateStorage.getUploadUrl(
      this.key(userPublicId, uploadId),
      { contentLength: size, expireIn: UPLOAD_URL_EXPIRATION_SECONDS },
    );
    uploadLog.info('Upload URL issued', { upload_id: uploadId, size_bytes: size });
    return {
      upload_url: uploadUrl,
      upload_id: uploadId,
      expires_in: UPLOAD_URL_EXPIRATION_SECONDS,
    };
  }

  /** Real size of the uploaded object, or `null` when nothing was uploaded under that id. */
  async head(
    userPublicId: string,
    uploadId: string,
  ): Promise<{ size: number } | null> {
    return await this.privateStorage.head(this.key(userPublicId, uploadId));
  }

  /**
   * Streams the upload to `filePath` and deletes it. The size is re-checked against the real
   * object: the signed `ContentLength` binds the URL, not what a raw client may PUT to it.
   */
  async downloadToFile(
    userPublicId: string,
    uploadId: string,
    filePath: string,
    maxBytes: number,
  ): Promise<void> {
    const head = await this.head(userPublicId, uploadId);
    if (!head || head.size === 0) {
      throw new BadRequestException('Upload could not be found');
    }
    if (head.size > maxBytes) {
      await this.delete(userPublicId, uploadId);
      throw new BadRequestException('File exceeds the allowed size limit');
    }
    const key = this.key(userPublicId, uploadId);
    await this.privateStorage.downloadToFile(key, filePath);
    await this.privateStorage.delete(key);
  }

  /**
   * Moves the upload to its media's originals prefix, in this bucket: a server-side copy, then a
   * delete of the upload, so the bytes never pass through the API.
   *
   * @returns the original's key, or `null` if the copy failed.
   */
  async claimOriginal(
    userPublicId: string,
    uploadId: string,
    mediaPublicId: string,
  ): Promise<string | null> {
    const originalKey = this.originalKey(userPublicId, mediaPublicId, uploadId);
    const claimed = await this.privateStorage.promoteFrom(
      this.privateStorage,
      this.key(userPublicId, uploadId),
      originalKey,
    );
    return claimed ? originalKey : null;
  }

  /** One claimed original, by the key {@link claimOriginal} returned. */
  async deleteOriginal(key: string): Promise<boolean> {
    if (!key.startsWith(`${PRIVATE_ORIGINALS_PREFIX}/`)) {
      throw new BadRequestException('Invalid original key');
    }
    return await this.privateStorage.delete(key);
  }

  /** Every original of one media, whatever upload it came from. */
  async deleteMediaOriginals(userPublicId: string, mediaPublicId: string): Promise<boolean> {
    return await this.privateStorage.deleteDirectory(
      this.mediaOriginalsPrefix(userPublicId, mediaPublicId),
    );
  }

  /** Every original of one user — for account deletion. */
  async deleteUserOriginals(userPublicId: string): Promise<boolean> {
    return await this.privateStorage.deleteDirectory(this.userOriginalsPrefix(userPublicId));
  }

  async delete(userPublicId: string, uploadId: string): Promise<boolean> {
    return await this.privateStorage.delete(this.key(userPublicId, uploadId));
  }

  /** Every pending upload of one user — for account deletion. */
  async deleteUser(userPublicId: string): Promise<boolean> {
    return await this.privateStorage.deleteDirectory(
      this.userPrefix(userPublicId),
    );
  }
}
