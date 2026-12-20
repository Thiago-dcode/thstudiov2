import {
  BadRequestException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { AiModerationService } from '@repo/ai/services/ai-moderation-service';
import { EDITOR_IMAGE_MAX_BYTES } from '@repo/common-lib/constants/limits';
import type { CreateMediaUploadUrl } from '@repo/common-lib/types/media';
import { withTempDir } from '@repo/media-compute/utils/temp-dir';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { MediaModerationException } from 'src/common/exceptions/media-moderation-exception';
import { Helpers } from 'src/common/services/helpers.service';
import { RequestService, type ApiLogger } from 'src/common/services/request.service';
import { TempUploadService } from 'src/common/services/temp-upload.service';
import { descriptiveFilename, versionedAssetPath } from 'src/common/utils/asset-path.util';
import { EditorAssetsRepository, type EditorAssetRow } from './editor-assets.repository';

/** Stored WebP target: about 1.5MB, long edge capped at 2400px (a body image, not a full media). */
const EDITOR_IMAGE_TARGET_MB = 1.5;
const EDITOR_IMAGE_MAX_EDGE_PX = 2400;
const STORED_MIME_TYPE = 'image/webp';

type ConfirmStep = 'download' | 'compress' | 'moderation' | 'store' | 'insert';

/** Who the asset is for, logged on every confirm line (e.g. `{ context_kind: 'journal', context_id: 12 }`). */
export type EditorAssetLogContext = { context_kind: string; context_id: number };

export type ConfirmEditorAssetInput = {
  user: { id: number; public_id: string };
  uploadId: string;
  /** Folder of the stored object; must start with `users/{user.public_id}/`. */
  pathPrefix: string;
  /** Descriptive file name parts (e.g. the journal slug). */
  nameParts: (string | null | undefined)[];
  logContext: EditorAssetLogContext;
};

/** Outcome of a best-effort storage cleanup; the caller logs it on its own channel. */
export type EditorAssetCleanupResult = {
  removed: number;
  failures: { path: string; error_name: string }[];
};

export const editorAssetErrorName = (error: unknown): string =>
  (error as Error)?.name ?? 'Error';

/**
 * Generic rich-text editor assets (`editor_assets`): presign, claim (re-encode, moderate, store,
 * insert), remove. Knows nothing about journals or any other context: the caller checks ownership
 * of its context, builds the storage folder (`pathPrefix`) and links the row through its own pivot.
 *
 * A row always means an approved, public asset: every confirm failure leaves no row and no public
 * object, and the private upload is deleted by `TempUploadService.downloadToFile`.
 */
@Injectable()
export class EditorAssetsService {
  private readonly confirmLog: ApiLogger;
  private readonly deleteLog: ApiLogger;

  constructor(
    private readonly editorAssetsRepository: EditorAssetsRepository,
    private readonly tempUploads: TempUploadService,
    private readonly helpers: Helpers,
    private readonly aiModerationService: AiModerationService,
    private readonly requestService: RequestService,
  ) {
    this.confirmLog = this.requestService.log('editor-assets', { operation: 'editor-asset-confirm' });
    this.deleteLog = this.requestService.log('editor-assets', { operation: 'editor-asset-delete' });
  }

  /** Presigned PUT (private bucket, 15 min, bound to `size`). `TempUploadService` logs the issue. */
  async createUploadUrl(userPublicId: string, size: number): Promise<CreateMediaUploadUrl> {
    return await this.tempUploads.createUploadUrl(userPublicId, size);
  }

  /**
   * Deletes a presigned upload that will not be claimed (e.g. the caller refused it). Best effort:
   * a failure is ignored, the private bucket's `uploads/` lifecycle rule expires it anyway.
   */
  async discardUpload(userPublicId: string, uploadId: string): Promise<void> {
    await this.tempUploads.delete(userPublicId, uploadId).catch(() => false);
  }

  /**
   * Claims a presigned upload: download (real size <= EDITOR_IMAGE_MAX_BYTES) -> re-encode to WebP
   * (decodable, long edge 2400) -> moderate -> store under `pathPrefix` -> insert the row.
   *
   * @throws Error when `pathPrefix` is outside `users/{public_id}/` (account deletion wipes only that prefix).
   * @throws BadRequestException for a missing, oversized or non-image upload; MediaModerationException when rejected.
   */
  async confirm({
    user,
    uploadId,
    pathPrefix,
    nameParts,
    logContext,
  }: ConfirmEditorAssetInput): Promise<{ row: EditorAssetRow; url: string }> {
    const ownerPrefix = `users/${user.public_id}/`;
    if (!user.public_id || !pathPrefix.startsWith(ownerPrefix) || pathPrefix.includes('..')) {
      throw new Error('Editor asset path must live under the owner prefix');
    }
    const folder = pathPrefix.replace(/\/+$/, '');
    const ids = { user_id: user.id, ...logContext };

    this.confirmLog.info('Editor asset processing started', { ...ids, upload_id: uploadId });

    let step: ConfirmStep = 'download';
    let storedPath: string | null = null;
    try {
      const stored = await withTempDir(async (workDir) => {
        const inputPath = join(workDir, 'source');
        await this.tempUploads.downloadToFile(user.public_id, uploadId, inputPath, EDITOR_IMAGE_MAX_BYTES);
        const { size: sourceBytes } = await stat(inputPath);

        step = 'compress';
        const outputPath = join(workDir, 'image.webp');
        let optimized: { size: number; width: number; height: number };
        try {
          optimized = await this.helpers.optimizeImageFile({
            inputPath,
            outputPath,
            targetSizeMb: EDITOR_IMAGE_TARGET_MB,
            maxEdgePx: EDITOR_IMAGE_MAX_EDGE_PX,
          });
        } catch {
          // Sharp failing to decode is how non-image bytes surface: the presigned PUT accepts any
          // body, whatever `content_type` the client declared.
          throw new BadRequestException('Uploaded file is not a valid image');
        }
        this.confirmLog.info('Editor asset compressed', {
          ...ids,
          size_bytes: optimized.size,
          source_bytes: sourceBytes,
        });

        step = 'moderation';
        // Inline, not a CDN URL, as avatars: nothing is public before the verdict.
        const bytes = await readFile(outputPath);
        const { moderation } = await this.aiModerationService.moderateContent(
          `data:${STORED_MIME_TYPE};base64,${bytes.toString('base64')}`,
          { user_id: user.id, moderated_for: `editor_asset_${logContext.context_kind}_${logContext.context_id}` },
          this.requestService.traceCarrier(),
        );
        if (!moderation.is_allowed) {
          throw new MediaModerationException(moderation.reason);
        }
        this.confirmLog.info('Editor asset moderated', ids);

        step = 'store';
        const path = await this.helpers.writeAssetFile(
          outputPath,
          versionedAssetPath(`${folder}/${descriptiveFilename(nameParts, 'image')}`),
        );
        // Pick the fields: the compressor's result also has a `path` (the local temp file), which
        // must never overwrite the storage key.
        return {
          path,
          size: optimized.size,
          width: optimized.width,
          height: optimized.height,
        };
      });
      storedPath = stored.path;

      step = 'insert';
      const row = await this.editorAssetsRepository.create({
        user_id: user.id,
        type: 'image',
        mime_type: STORED_MIME_TYPE,
        path: stored.path,
        size_bytes: stored.size,
        width: stored.width || null,
        height: stored.height || null,
      });
      // The row owns the object now: a later failure must not delete it.
      storedPath = null;

      try {
        await JobDispatcher.createGenerateEditorAssetAltTextJob(
          { editor_asset_id: row.id, user_id: user.id },
          this.requestService.traceCarrier(),
        );
      } catch (error) {
        this.confirmLog.error('Editor asset alt text enqueue failed', {
          ...ids,
          editor_asset_id: row.public_id,
          step: 'enqueue_alt_text',
          error_name: editorAssetErrorName(error),
        });
      }

      const url = await this.resolveUrl(row.path);

      this.confirmLog.success('Editor asset created', {
        ...ids,
        editor_asset_id: row.public_id,
        size_bytes: row.size_bytes,
        width: row.width,
        height: row.height,
      });

      return { row, url };
    } catch (error) {
      if (storedPath !== null) {
        // The public object was written but the row was not: remove it so nothing unowned stays public.
        const orphan: string = storedPath;
        let objectCleanup = true;
        try {
          await this.deleteStoredObject(orphan);
        } catch {
          objectCleanup = false;
        }
        this.confirmLog.error('Editor asset processing failed', {
          ...ids,
          step: 'insert',
          object_cleanup: objectCleanup,
          error_name: editorAssetErrorName(error),
        });
      } else {
        this.logConfirmFailure(error, step, ids);
      }
      throw error;
    }
  }

  /** Exactly one line per failed confirm: `warn` for a user-caused 4xx, `error` for ours. */
  private logConfirmFailure(error: unknown, step: ConfirmStep, ids: Record<string, unknown>): void {
    if (error instanceof MediaModerationException) {
      this.confirmLog.warn('Editor asset rejected', { ...ids, step, reason: 'moderation' });
      return;
    }
    if (error instanceof HttpException && error.getStatus() < 500) {
      this.confirmLog.warn('Editor asset rejected', {
        ...ids,
        step,
        reason: error.message,
        status_code: error.getStatus(),
      });
      return;
    }
    this.confirmLog.error('Editor asset processing failed', {
      ...ids,
      step,
      error_name: editorAssetErrorName(error),
    });
  }

  /**
   * Owner-scoped removal: the stored object first, then the row (its pivot row cascades), so a
   * storage failure leaves the row and the removal can be retried.
   *
   * @throws NotFoundException when `userId` owns no asset with that id.
   * @throws InternalServerErrorException when storage reports a failure.
   */
  async remove(userId: number, publicId: string): Promise<{ deleted: true }> {
    const asset = await this.editorAssetsRepository.findOwnedByPublicId(userId, publicId);
    if (!asset) {
      throw new NotFoundException('Image not found');
    }

    const ids = { user_id: userId, editor_asset_id: asset.public_id };
    this.deleteLog.info('Editor asset delete started', ids);

    try {
      await this.deleteStoredObject(asset.path);
    } catch (error) {
      this.deleteLog.error('Editor asset delete failed', {
        ...ids,
        step: 'storage_delete',
        error_name: editorAssetErrorName(error),
      });
      throw new InternalServerErrorException('The image could not be deleted. Try again in a moment.');
    }

    try {
      await this.editorAssetsRepository.deleteByIds([asset.id]);
    } catch (error) {
      this.deleteLog.error('Editor asset delete failed', {
        ...ids,
        step: 'row_delete',
        error_name: editorAssetErrorName(error),
      });
      throw error;
    }

    this.deleteLog.success('Editor asset deleted', ids);
    return { deleted: true };
  }

  async findByPublicIds(publicIds: string[]): Promise<EditorAssetRow[]> {
    return await this.editorAssetsRepository.findByPublicIds(publicIds);
  }

  async findOwnedByPublicId(userId: number, publicId: string) {
    return await this.editorAssetsRepository.findOwnedByPublicId(userId, publicId);
  }

  /** Deletes stored objects by key, best effort: failures are returned, never thrown. */
  async deleteStoredObjects(paths: string[]): Promise<EditorAssetCleanupResult> {
    const result: EditorAssetCleanupResult = { removed: 0, failures: [] };
    for (const path of paths) {
      try {
        await this.deleteStoredObject(path);
        result.removed += 1;
      } catch (error) {
        result.failures.push({ path, error_name: editorAssetErrorName(error) });
      }
    }
    return result;
  }

  /** Deletes rows by id (pivot rows cascade). Delete their objects first. */
  async deleteRowsByIds(ids: number[]): Promise<number> {
    return await this.editorAssetsRepository.deleteByIds(ids);
  }

  /** Public URL of a stored key (CDN URL in prod, a cached signed URL locally); `''` when none. */
  async resolveUrl(path: string): Promise<string> {
    return (await this.helpers.getAsset(path)) || '';
  }

  /** Deletes one stored object; throws when storage reports a failure (it returns `false`). */
  private async deleteStoredObject(path: string): Promise<void> {
    const result = await this.helpers.deleteAsset(path);
    if (result && result[0] === false) {
      const error = new Error('Storage delete returned false');
      error.name = 'StorageDeleteFailed';
      throw error;
    }
  }
}
