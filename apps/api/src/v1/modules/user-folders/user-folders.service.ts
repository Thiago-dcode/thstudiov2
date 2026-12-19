import { BadRequestException, Injectable, InternalServerErrorException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import type { DeleteManyMediaError, Media, UpdateManyMediaFields } from '@repo/common-lib/types/media';
import { CreateUserFolderInput, DeleteUserFolderJobInput, DeleteUserFolderResult, UpdateFolderMediaJobInput, UpdateFolderMediaResult, UpdateUserFolderInput, MoveMediaToFolderResult, UserFolder, UserFolderContents, UserFolderLookup } from '@repo/common-lib/types/user-folder';
import { RequestService } from 'src/common/services/request.service';
import type { ApiLogger } from 'src/common/services/request.service';
import { withMediaNotificationSerialization } from 'src/common/utils/media-notification-serialization';
import { MediaRepository } from '../media/media.repository';
import { FolderMediaOverLimitError, MediaService } from '../media/media.service';
import { IndexMediaRequest } from '../user-media/requests/index-media.request';
import { IndexUserFolderMediaRequest } from './requests/index-user-folder-media.request';
import { CreateUserFolderRequest } from './requests/create-user-folder.request';
import { UpdateFolderMediaRequest } from './requests/update-folder-media.request';
import { BatchMediaUpdatesService, BatchMediaUpdateErrorCode } from '../batch-media-updates/batch-media-updates.service';
import { UserFoldersRepository } from './user-folders.repository';

/** Name of a thrown error for logs and `error_message`; never its message (it can hold a title). */
const errorName = (error: unknown): string => (error instanceof Error ? error.name : 'Unknown error');

/** What deleting a folder together with its media ended up doing. */
export type DeleteFolderWithMediaResult = Pick<DeleteUserFolderResult, 'status' | 'deleted' | 'errors'>;

type DeleteFolderStep = 'snapshot' | 'ensure-root' | 'move-media' | 'mark' | 'enqueue' | 'delete-folder';

/** `folder_id` is optional here: a folder created without a parent goes into the user's root. */
export type CreateUserFolderPayload = Omit<CreateUserFolderInput, 'user_id' | 'folder_id'> & { folder_id?: number };

/** The owner, folder and snapshot of one folder delete (the job takes the snapshot). */
type FolderDeleteScope = { user_id: number; user_public_id: string; folder_id: number; media_ids: number[] };

/** The owner, folder, scope and edit of one folder media write (the batch row supplies the first three). */
type FolderMediaScope = { user_id: number; folder_id: number; include_children: boolean; update: UpdateManyMediaFields };

/** How a folder delete job ended. Every outcome but `failed` and `batch-missing` has ended the batch. */
export type DeleteFolderJobResult =
  | { status: 'deleted'; count: number }
  | { status: 'incomplete'; count: number }
  | { status: 'folder-missing' }
  | { status: 'already-ended' }
  | { status: 'batch-missing' }
  | { status: 'failed' };

/** How a folder media job ended. `updated` is the only success; the others end the batch as `error`. */
export type UpdateFolderMediaJobResult =
  | { status: 'folder-missing' }
  | { status: 'over-cap' }
  | { status: 'no-media' }
  | { status: 'batch-missing' }
  | { status: 'already-ended' }
  | { status: 'failed' }
  | { status: 'updated'; count: number };

@Injectable()
export class UserFoldersService {
  /** One flow, whether the request or the job runs it; the trace id is read per line. */
  private readonly deleteLog: ApiLogger;
  /** Folder media batch edits, queued by the request and run by the job. */
  private readonly mediaLog: ApiLogger;

  constructor(
    private readonly userFoldersRepository: UserFoldersRepository,
    private readonly mediaService: MediaService,
    private readonly mediaRepository: MediaRepository,
    private readonly requestService: RequestService,
    private readonly batchMediaUpdatesService: BatchMediaUpdatesService,
  ) {
    this.deleteLog = this.requestService.log('user-folders', { operation: 'user-folder-delete' });
    this.mediaLog = this.requestService.log('media', { operation: 'update-folder-media' });
  }

  /** Every folder of the user. The root is created first, so a first visit never lists nothing. */
  async getAll(userId: number): Promise<UserFolder[]> {
    await this.ensureRoot(userId);
    return this.userFoldersRepository.getAll(userId);
  }

  /**
   * A folder with its media and its direct subfolders. `filters` are the media list's filters
   * (search, shape, type, status, paging…): they narrow `media`, and each subfolder carries its
   * matching subtree total under the same filters.
   * @throws NotFoundException when the folder doesn't exist or isn't the user's.
   */
  async getContents(userId: number, by?: UserFolderLookup, filters: IndexMediaRequest = {} as IndexMediaRequest): Promise<UserFolderContents> {
    // The root is created on first read, so every user has one by the time they open their library.
    if (by === undefined) {
      await this.ensureRoot(userId);
    }

    const folder = await this.userFoldersRepository.getContents(userId, by);
    if (!folder) {
      throw new NotFoundException('Folder not found');
    }

    const childIds = folder.children.map((child) => child.id);
    const [media, counts, parents] = await Promise.all([
      this.mediaService.findAll({
        ...filters,
        // Rows must keep the shape the child counts were made for.
        compact: true,
        user_id: userId,
        folder_id: folder.id,
        with_unfiled: folder.is_root,
        with_usage_counts: true,
        with_categories: true,
      }),
      this.mediaRepository.countByFolders(userId, childIds, filters),
      this.userFoldersRepository.getParents(userId, folder.id),
    ]);

    const directCount = filters.paginated ? this.requestService.pagination?.total_count : media.length;
    if (directCount == null) {
      throw new InternalServerErrorException('Missing pagination total for folder media');
    }
    const children = folder.children.map((child) => ({ ...child, totalMediaCount: counts.get(child.id) ?? 0 }));
    return {
      ...folder,
      totalMediaCount: children.reduce((total, child) => total + child.totalMediaCount, directCount),
      children,
      media,
      parents,
    };
  }

  /** The user's root folder, created on first use. Safe to call repeatedly. */
  async ensureRoot(userId: number): Promise<UserFolder> {
    const existing = await this.userFoldersRepository.getRoot(userId);
    if (existing) {
      return existing;
    }

    const root = await this.userFoldersRepository.createRoot(userId);
    this.requestService
      .log('user-folders', { operation: 'user-folder-create-root' })
      .success('Root folder created', { user_id: userId, folder_id: root.id });
    return root;
  }


  async getAllFolderMedia(
    userId: number,
    publicId: string,
    filters: IndexUserFolderMediaRequest,
  ): Promise<Media[]> {
    if (this.requestService.user?.id !== userId) {
      throw new UnauthorizedException();
    }

    const { includeChildren, limit, paginated, page, per_page, search, shape, media_type } = filters;
    const folder = await this.userFoldersRepository.getOwned(userId, { public_id: publicId.toLowerCase() });
    if (!folder) {
      throw new NotFoundException('Folder not found');
    }

    const folderIds = includeChildren
      ? await this.userFoldersRepository.getSubtreeIds(userId, folder.id)
      : [folder.id];
    if (!folderIds.length) throw new NotFoundException('Folder not found');

    return this.mediaService.findAll({
      paginated, page, per_page, search, shape, media_type,
      user_id: userId,
      folder_id: folderIds,
      blocked: false,
      completed: true,
      is_active: true,
    }, { maxRows: limit });
  }

  /**
   * A new folder inside the user's folder `parent_public_id`, or in their root without one.
   * @throws NotFoundException when the parent doesn't exist or isn't the user's.
   * @throws DbException (400) when the parent already holds the most subfolders allowed.
   */
  async createIn(userId: number, data: CreateUserFolderRequest): Promise<UserFolder> {
    let folderId: number | undefined;
    if (data.parent_public_id) {
      const parent = await this.userFoldersRepository.getOwned(userId, { public_id: data.parent_public_id });
      if (!parent) {
        throw new NotFoundException('Folder not found');
      }
      folderId = parent.id;
    }

    return this.create(userId, { name: data.name, folder_id: folderId });
  }

  /**
   * @throws NotFoundException when the folder doesn't exist or isn't the user's.
   * @throws BadRequestException for the root: it is the library itself and has no name to show.
   */
  async rename(userId: number, publicId: string, name: string): Promise<UserFolder> {
    const folder = await this.userFoldersRepository.getOwned(userId, { public_id: publicId });
    if (!folder) {
      throw new NotFoundException('Folder not found');
    }
    if (folder.is_root) {
      throw new BadRequestException('The root folder cannot be renamed');
    }

    return this.update(userId, folder.id, { name });
  }

  /**
   * Moves the user's media among `mediaIds` into their folder `publicId`. Ids that aren't the
   * user's are skipped, so `moved` can be lower than the ids sent.
   * @throws NotFoundException when the folder doesn't exist or isn't the user's.
   */
  async moveMedia(userId: number, publicId: string, mediaIds: number[]): Promise<MoveMediaToFolderResult> {
    const folder = await this.userFoldersRepository.getOwned(userId, { public_id: publicId });
    if (!folder) {
      throw new NotFoundException('Folder not found');
    }

    const moved = await this.mediaRepository.moveToFolder(userId, mediaIds, folder.id);

    this.requestService
      .log('user-folders', { operation: 'user-folder-move-media' })
      .success('Media moved to folder', { user_id: userId, folder_id: folder.id, requested: mediaIds.length, moved });
    return { moved, folder_public_id: folder.public_id };
  }

  /**
   * Queues the same edit for every live media in one of the user's folders, or in its whole tree
   * with `include_children`. The request only validates, records the batch as `loading` and
   * enqueues the job: the job creates the notification and does the work. Owner only, like a
   * delete: an admin can't edit someone's library in bulk.
   *
   * @throws UnauthorizedException when the caller isn't the user.
   * @throws NotFoundException when the folder doesn't exist or isn't the user's.
   * @throws BadRequestException when nothing is set.
   */
  async updateMedia(userId: number, publicId: string, body: UpdateFolderMediaRequest): Promise<UpdateFolderMediaResult> {
    if (this.requestService.user?.id !== userId) {
      throw new UnauthorizedException();
    }

    const folder = await this.userFoldersRepository.getOwned(userId, { public_id: publicId });
    if (!folder) {
      throw new NotFoundException('Folder not found');
    }

    const fields = this.mediaService.batchUpdateFields(body.update);

    const batch = await this.batchMediaUpdatesService.create({
      user_id: userId,
      folder_id: folder.id,
      folder_name: folder.name,
      action: 'EDIT',
      include_children: body.include_children,
    });
    try {
      await JobDispatcher.createUpdateFolderMediaJob({ batch_id: batch.id, update: body.update }, this.requestService.traceCarrier());
    } catch (error) {
      // Nothing will run for this row, so it ends now instead of reading as loading. The API error
      // still reaches the client.
      try {
        await this.batchMediaUpdatesService.finish(batch.id, { status: 'error', count: 0, errorCode: 'ENQUEUE_FAILED' });
      } catch (finishError) {
        this.mediaLog.error('Folder media batch not ended after a failed enqueue', {
          user_id: userId,
          folder_id: folder.id,
          batch_id: batch.id,
          step: 'enqueue',
          error_name: errorName(finishError),
        });
      }
      throw error;
    }
    this.mediaLog.info('Folder media batch queued', {
      user_id: userId,
      folder_id: folder.id,
      batch_id: batch.id,
      include_children: body.include_children,
      fields,
    });

    return { queued: true };
  }

  /**
   * The folder media job. Runs with no request: the owner, the folder and the scope come from the
   * batch row, `update` from the payload. It never throws: BullMQ's permanent-failure line would
   * log this payload, and the payload holds the edit values. A batch that is no longer `loading`
   * (a stalled job re-run) is left alone. Otherwise the job sends the `loading` notification, does
   * the work, and ends the batch as `success` (count written) or `error`, sending the notification
   * again each time. Both notifications go through the queue, whose upsert keeps one per batch.
   */
  async updateMediaInJob({ batch_id, update }: UpdateFolderMediaJobInput): Promise<UpdateFolderMediaJobResult> {
    let batch: Awaited<ReturnType<BatchMediaUpdatesService['findById']>>;
    try {
      batch = await this.batchMediaUpdatesService.findById(batch_id);
    } catch (error) {
      this.mediaLog.error('Folder media batch skipped: batch lookup failed', { batch_id, step: 'resolve-batch', error_name: errorName(error) });
      return { status: 'failed' };
    }
    if (!batch) {
      this.mediaLog.warn('Folder media batch skipped: batch not found', { batch_id, step: 'resolve-batch' });
      return { status: 'batch-missing' };
    }
    if (batch.status !== 'loading') {
      this.mediaLog.warn('Folder media batch skipped: already ended', { batch_id, step: 'resolve-batch', batch_status: batch.status });
      return { status: 'already-ended' };
    }
    const { user_id: userId, folder_id: folderId } = batch;
    if (folderId === null) {
      await this.endBatch(batch_id, { log: this.mediaLog, userId, folderId, status: 'error', count: 0, errorCode: 'FOLDER_NOT_FOUND', level: 'warn' });
      return { status: 'folder-missing' };
    }

    let result: UpdateFolderMediaJobResult;
    try {
      await this.notifyBatch(batch_id, userId);
      this.mediaLog.info('Folder media batch loading', { user_id: userId, folder_id: folderId, batch_id });
      result = await this.applyFolderMediaUpdate({
        user_id: userId,
        folder_id: folderId,
        include_children: batch.include_children,
        update,
      });
    } catch (error) {
      // The shared core has logged the failing step; this line only records the end state.
      await this.endBatch(batch_id, { log: this.mediaLog, userId, folderId, status: 'error', count: 0, errorCode: 'UPDATE_FAILED', level: 'error', errorName: errorName(error) });
      return { status: 'failed' };
    }

    if (result.status === 'updated') {
      await this.endBatch(batch_id, { log: this.mediaLog, userId, folderId, status: 'success', count: result.count, errorCode: null, level: 'success' });
    } else {
      // Expected, user-caused outcomes: the job already logged its own `warn`.
      const errorCode = result.status === 'over-cap' ? 'TOO_MANY_MEDIA'
        : result.status === 'no-media' ? 'NO_MEDIA'
        : 'FOLDER_NOT_FOUND';
      await this.endBatch(batch_id, { log: this.mediaLog, userId, folderId, status: 'error', count: 0, errorCode, level: 'warn' });
    }
    return result;
  }

  /** The resolve, cap and write of a folder media job. Its failures are the job's failures. */
  private async applyFolderMediaUpdate({ user_id, folder_id, include_children, update }: FolderMediaScope): Promise<UpdateFolderMediaJobResult> {
    const folder = await this.userFoldersRepository.getOwned(user_id, { id: folder_id });
    if (!folder) {
      this.mediaLog.warn('Folder media batch skipped: folder not found', {
        user_id,
        folder_id,
        step: 'resolve-folder',
      });
      return { status: 'folder-missing' };
    }

    const mediaIds = await this.userFoldersRepository.getLiveMediaIds(user_id, folder.id, {
      includeChildren: include_children,
      withUnfiled: folder.is_root,
    });
    this.mediaLog.info('Folder media batch resolved', {
      user_id,
      folder_id,
      include_children,
      media_count: mediaIds.length,
    });
    if (!mediaIds.length) {
      this.mediaLog.warn('Folder media batch skipped: no media in scope', { user_id, folder_id, step: 'resolve-media' });
      return { status: 'no-media' };
    }

    let counts: Awaited<ReturnType<MediaService['updateManyInFolder']>>;
    try {
      counts = await this.mediaService.updateManyInFolder(user_id, folder, include_children, mediaIds, update);
    } catch (error) {
      if (error instanceof FolderMediaOverLimitError) {
        this.mediaLog.warn('Folder media batch over the limit', {
          user_id,
          folder_id,
          media_count: error.count,
          limit: error.limit,
          step: 'cap',
        });
        return { status: 'over-cap' };
      }
      throw error;
    }

    return { status: 'updated', count: counts.updated };
  }

  /**
   * The folder delete job (action DELETE). Runs with no request, like the edit job, and never
   * throws: BullMQ's permanent-failure line would log the payload. A batch that is no longer
   * `loading` is left alone. Otherwise it sends the `loading` notification, takes the snapshot of
   * the folder's tree, deletes it with the same logic as before, and ends the batch with the count
   * deleted (`success`), or a code (`DELETE_INCOMPLETE`, `DELETE_FAILED`). A folder already gone ends
   * as `FOLDER_NOT_FOUND`. The folder's own row goes with the job, so its batch keeps `folder_id` null.
   */
  async removeFolderInJob({ batch_id, user_public_id }: DeleteUserFolderJobInput): Promise<DeleteFolderJobResult> {
    let batch: Awaited<ReturnType<BatchMediaUpdatesService['findById']>>;
    try {
      batch = await this.batchMediaUpdatesService.findById(batch_id);
    } catch (error) {
      this.deleteLog.error('Folder delete skipped: batch lookup failed', { batch_id, step: 'resolve-batch', error_name: errorName(error) });
      return { status: 'failed' };
    }
    if (!batch) {
      this.deleteLog.warn('Folder delete skipped: batch not found', { batch_id, step: 'resolve-batch' });
      return { status: 'batch-missing' };
    }
    if (batch.status !== 'loading') {
      this.deleteLog.warn('Folder delete skipped: already ended', { batch_id, step: 'resolve-batch', batch_status: batch.status });
      return { status: 'already-ended' };
    }
    const { user_id: userId, folder_id: folderId } = batch;
    if (folderId === null) {
      await this.endBatch(batch_id, { log: this.deleteLog, userId, folderId, status: 'error', count: 0, errorCode: 'FOLDER_NOT_FOUND', level: 'warn' });
      return { status: 'folder-missing' };
    }

    let result: Awaited<ReturnType<UserFoldersService['deleteWithMedia']>>;
    try {
      await this.notifyBatch(batch_id, userId);
      const mediaIds = await this.userFoldersRepository.getSubtreeMediaIds(userId, folderId);
      this.deleteLog.info('Folder delete loading', { user_id: userId, folder_id: folderId, batch_id, media_count: mediaIds.length });
      result = await this.deleteWithMedia({ user_id: userId, user_public_id, folder_id: folderId, media_ids: mediaIds });
    } catch (error) {
      await this.endBatch(batch_id, { log: this.deleteLog, userId, folderId, status: 'error', count: 0, errorCode: 'DELETE_FAILED', level: 'error', errorName: errorName(error) });
      return { status: 'failed' };
    }

    if (result.status === 'deleted') {
      await this.endBatch(batch_id, { log: this.deleteLog, userId, folderId, status: 'success', count: result.deleted.length, errorCode: null, level: 'success' });
      return { status: 'deleted', count: result.deleted.length };
    }
    // Media moved into the tree after the snapshot kept the folder: the batch says so.
    await this.endBatch(batch_id, { log: this.deleteLog, userId, folderId, status: 'error', count: result.deleted.length, errorCode: 'DELETE_INCOMPLETE', level: 'warn' });
    return { status: 'incomplete', count: result.deleted.length };
  }

  /** Sends the batch notification (`entity_id` = batch id) through the queue; its state is read from the row. */
  private async notifyBatch(batchId: number, userId: number): Promise<void> {
    await JobDispatcher.createOrUpdateUserNotificationJob({
      type: 'BATCH_MEDIA_UPDATE',
      user_id: userId,
      entity_id: batchId,
      read_at: null,
    }, this.requestService.traceCarrier());
  }

  /**
   * Sets the batch's end state, then sends the notification again. A failed end write is
   * `critical`: the row stays `loading` (read as `error` after the stale cut-off) with no other
   * trace. A failed notification is `error`: the row is final and the next read shows it.
   */
  private async endBatch(
    batchId: number,
    { log, userId, folderId, status, count, errorCode, level, errorName: thrownName }: {
      /** The flow's own logger (edit: `update-folder-media`, delete: `user-folder-delete`). */
      log: ApiLogger;
      userId: number;
      folderId: number | null;
      status: 'success' | 'error';
      count: number;
      errorCode: BatchMediaUpdateErrorCode | null;
      level: 'success' | 'warn' | 'error';
      /** The thrown error's name, for the log line only: it never reaches `error_message`. */
      errorName?: string;
    },
  ): Promise<void> {
    const context = { user_id: userId, folder_id: folderId, batch_id: batchId, batch_status: status };
    try {
      await this.batchMediaUpdatesService.finish(batchId, { status, count, errorCode });
    } catch (error) {
      log.critical('Folder media batch end not recorded', { ...context, step: 'finish', error_name: errorName(error) });
      return;
    }
    try {
      await this.notifyBatch(batchId, userId);
    } catch (error) {
      log.error('Folder media batch notification not sent', { ...context, step: 'notify-end', error_name: errorName(error) });
    }
    if (level === 'success') {
      log.success('Folder media batch ended', { ...context, count });
    } else if (level === 'warn') {
      log.warn('Folder media batch ended with an error', context);
    } else {
      log.error('Folder media batch ended with an error', { ...context, error_name: thrownName });
    }
  }

  /**
   * Deletes one of the user's folders and every folder under it. The media in that tree is either
   * deleted with it (`deleteItems`) or moved to the user's root. Owner only: media is deleted
   * from the caller's own storage, so an admin can't do it on their behalf.
   *
   * @throws UnauthorizedException when the caller isn't the user.
   * @throws NotFoundException when the folder doesn't exist or isn't the user's.
   * @throws BadRequestException for the root: it is the library itself.
   */
  async remove(userId: number, publicId: string, deleteItems: boolean): Promise<DeleteUserFolderResult> {
    const user = this.requestService.user;
    if (user?.id !== userId) {
      throw new UnauthorizedException();
    }

    const folder = await this.userFoldersRepository.getOwned(userId, { public_id: publicId });
    if (!folder) {
      throw new NotFoundException('Folder not found');
    }
    if (folder.is_root) {
      throw new BadRequestException('The root folder cannot be deleted');
    }

    return deleteItems
      ? this.removeWithMedia({ user_id: userId, user_public_id: user.public_id, folder_id: folder.id, folder_name: folder.name }, folder.public_id)
      : this.removeKeepingMedia(userId, folder);
  }

  /**
   * Idempotently marks the snapshotted media still in the subtree, then removes folder metadata
   * once no live media remains. The hard-delete pass owns physical media deletion.
   */
  async deleteWithMedia(
    { user_id, user_public_id, folder_id, media_ids }: FolderDeleteScope,
    { announceMarks = true }: { announceMarks?: boolean } = {},
  ): Promise<DeleteFolderWithMediaResult> {
    let deleted: number[] = [];
    const errors: DeleteManyMediaError[] = [];
    let step: DeleteFolderStep = 'snapshot';
    try {
      step = 'mark';
      const marked = await withMediaNotificationSerialization(() =>
        this.userFoldersRepository.markSnapshotMediaForDeletion(
          user_id,
          folder_id,
          media_ids,
        ),
      );
      deleted = marked.map((media) => media.id);
      this.deleteLog.info('Folder media marked for deletion', {
        step: 'mark',
        user_id,
        folder_id,
        media_count: deleted.length,
        snapshot_count: media_ids.length,
      });
      // Always, not only when announcing: the duplicate-check cache must drop these fingerprints.
      for (const row of marked) {
        await this.mediaService.invalidateDuplicateCache(row.user_id, row.content_hash);
      }
      if (announceMarks && marked.length) {
        // The batch's own BATCH_MEDIA_UPDATE notification is the one the web gets for this delete.
        await this.mediaService.announceDeletionMarks(
          { id: user_id, public_id: user_public_id },
          marked,
          'folder',
          { notify: false },
        );
      }

      step = 'delete-folder';
      const gone = (await this.userFoldersRepository.deleteIfEmpty(user_id, folder_id))
        || (await this.userFoldersRepository.getOwned(user_id, { id: folder_id })) === null;

      const counts = { user_id, folder_id, deleted_count: deleted.length, failed_count: errors.length };
      if (gone) {
        this.deleteLog.success('Folder deleted', { ...counts, delete_items: true });
      } else {
        this.deleteLog.warn('Folder delete incomplete', { ...counts, step: 'delete-folder' });
      }

      return { status: gone ? 'deleted' : 'incomplete', deleted, errors };
    } catch (error) {
      this.logDeleteFailure(error, step, {
        user_id,
        folder_id,
        deleted_count: deleted.length,
        failed_count: errors.length,
      });
      throw error;
    }
  }

  /**
   * `delete_items=true`: the folder and its media are removed by a job. The request records the
   * batch (action DELETE, `loading`) and enqueues the job, which takes the snapshot, marks, deletes,
   * and ends the batch. `media_count` is 0: the request no longer counts the media.
   */
  private async removeWithMedia(
    target: { user_id: number; user_public_id: string; folder_id: number; folder_name: string },
    folderPublicId: string,
  ): Promise<DeleteUserFolderResult> {
    const { user_id, user_public_id, folder_id, folder_name } = target;
    const batch = await this.batchMediaUpdatesService.create({
      user_id,
      folder_id,
      folder_name,
      action: 'DELETE',
      include_children: true,
    });
    try {
      await JobDispatcher.createDeleteUserFolderJob({ batch_id: batch.id, user_public_id }, this.requestService.traceCarrier());
    } catch (error) {
      // Nothing will run for this row: end it now, as for an edit. The API error still reaches the client.
      try {
        await this.batchMediaUpdatesService.finish(batch.id, { status: 'error', count: 0, errorCode: 'ENQUEUE_FAILED' });
      } catch (finishError) {
        this.deleteLog.error('Folder delete batch not ended after a failed enqueue', {
          user_id,
          folder_id,
          batch_id: batch.id,
          step: 'enqueue',
          error_name: errorName(finishError),
        });
      }
      throw error;
    }
    this.deleteLog.info('Folder delete queued', { user_id, folder_id, batch_id: batch.id, delete_items: true });
    return {
      folder_public_id: folderPublicId,
      status: 'queued',
      media_count: 0,
      deleted: [],
      moved: 0,
      errors: [],
    };
  }

  /** `delete_items=false`: everything in the tree moves to the root, then the folders go. */
  private async removeKeepingMedia(userId: number, folder: UserFolder): Promise<DeleteUserFolderResult> {
    const context = { user_id: userId, folder_id: folder.id };
    let step: DeleteFolderStep = 'ensure-root';
    try {
      this.deleteLog.info('Folder delete started', { ...context, delete_items: false });
      const root = await this.ensureRoot(userId);

      step = 'move-media';
      const folderIds = await this.userFoldersRepository.getSubtreeIds(userId, folder.id);
      const moved = await this.mediaRepository.moveFromFolders(userId, folderIds, root.id);
      this.deleteLog.info('Folder media moved to root', { ...context, root_folder_id: root.id, moved });

      // Strictly after the move: the foreign key would otherwise leave the media unfiled.
      // Nothing matching means a concurrent request already removed it.
      step = 'delete-folder';
      await this.userFoldersRepository.deleteById(userId, folder.id);
      this.deleteLog.success('Folder deleted', { ...context, delete_items: false, moved, failed_count: 0 });

      return {
        folder_public_id: folder.public_id,
        status: 'deleted',
        media_count: moved,
        deleted: [],
        moved,
        errors: [],
      };
    } catch (error) {
      this.logDeleteFailure(error, step, context);
      throw error;
    }
  }

  /** The error's name only: its message may quote a storage path. */
  private logDeleteFailure(
    error: unknown,
    step: DeleteFolderStep,
    context: { user_id: number; folder_id: number; deleted_count?: number; failed_count?: number },
  ): void {
    this.deleteLog.error('Folder delete failed', {
      ...context,
      step,
      error_name: error instanceof Error ? error.name : 'Unknown error',
    });
  }

  /** @throws DbException (400) when `folder_id` isn't one of the user's folders. */
  async create(userId: number, data: CreateUserFolderPayload): Promise<UserFolder> {
    const folderId = data.folder_id ?? (await this.ensureRoot(userId)).id;
    const folder = await this.userFoldersRepository.create({ ...data, user_id: userId, folder_id: folderId });

    this.requestService
      .log('user-folders', { operation: 'user-folder-create' })
      .success('Folder created', { user_id: userId, folder_id: folder.id, parent_id: folderId });
    return folder;
  }

  /**
   * @throws NotFoundException when the folder doesn't exist or isn't the user's.
   * @throws DbException (400) when moving the root, or into a folder that isn't valid.
   */
  async update(userId: number, folderId: number, data: UpdateUserFolderInput): Promise<UserFolder> {
    const folder = await this.userFoldersRepository.updateById(folderId, userId, data);
    if (!folder) {
      throw new NotFoundException('Folder not found');
    }

    this.requestService
      .log('user-folders', { operation: 'user-folder-update' })
      .success('Folder updated', { user_id: userId, folder_id: folderId, moved: data.folder_id !== undefined });
    return folder;
  }
}
