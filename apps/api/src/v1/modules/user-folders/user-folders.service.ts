import { BadRequestException, Injectable, InternalServerErrorException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { QueueHelper } from '@repo/backend-lib/utils';
import { MAX_MEDIA_DELETE_BATCH } from '@repo/common-lib/constants/limits';
import type { DeleteManyMediaError, Media } from '@repo/common-lib/types/media';
import { CreateUserFolderInput, DeleteUserFolderJobInput, DeleteUserFolderResult, UpdateUserFolderInput, MoveMediaToFolderResult, UserFolder, UserFolderContents, UserFolderLookup } from '@repo/common-lib/types/user-folder';
import { RequestService } from 'src/common/services/request.service';
import type { ApiLogger } from 'src/common/services/request.service';
import { withMediaNotificationSerialization } from 'src/common/utils/media-notification-serialization';
import { MediaRepository } from '../media/media.repository';
import { MediaService } from '../media/media.service';
import { IndexMediaRequest } from '../user-media/requests/index-media.request';
import { IndexUserFolderMediaRequest } from './requests/index-user-folder-media.request';
import { CreateUserFolderRequest } from './requests/create-user-folder.request';
import { UserFoldersRepository } from './user-folders.repository';

/** What deleting a folder together with its media ended up doing. */
export type DeleteFolderWithMediaResult = Pick<DeleteUserFolderResult, 'status' | 'deleted' | 'errors'>;

type DeleteFolderStep = 'snapshot' | 'ensure-root' | 'move-media' | 'mark' | 'enqueue' | 'delete-folder';

/** `folder_id` is optional here: a folder created without a parent goes into the user's root. */
export type CreateUserFolderPayload = Omit<CreateUserFolderInput, 'user_id' | 'folder_id'> & { folder_id?: number };

@Injectable()
export class UserFoldersService {
  /** One flow, whether the request or the job runs it; the trace id is read per line. */
  private readonly deleteLog: ApiLogger;

  constructor(
    private readonly userFoldersRepository: UserFoldersRepository,
    private readonly mediaService: MediaService,
    private readonly mediaRepository: MediaRepository,
    private readonly requestService: RequestService,
  ) {
    this.deleteLog = this.requestService.log('user-folders', { operation: 'user-folder-delete' });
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
      ? this.removeWithMedia({ user_id: userId, user_public_id: user.public_id, folder_id: folder.id }, folder.public_id)
      : this.removeKeepingMedia(userId, folder);
  }

  /**
   * Idempotently marks the snapshotted media still in the subtree, then removes folder metadata
   * once no live media remains. The hard-delete pass owns physical media deletion.
   */
  async deleteWithMedia(
    { user_id, user_public_id, folder_id, media_ids }: DeleteUserFolderJobInput,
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
      if (announceMarks && marked.length) {
        await this.mediaService.announceDeletionMarks(
          { id: user_id, public_id: user_public_id },
          marked,
          'folder',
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

  /** `delete_items=true`: small trees are deleted inside the request, big ones by a job. */
  private async removeWithMedia(
    target: Omit<DeleteUserFolderJobInput, 'media_ids'>,
    folderPublicId: string,
  ): Promise<DeleteUserFolderResult> {
    const { user_id, folder_id } = target;
    let step: DeleteFolderStep = 'snapshot';
    let mediaIds: number[];
    try {
      mediaIds = await this.userFoldersRepository.getSubtreeMediaIds(user_id, folder_id);
      this.deleteLog.info('Folder delete started', { user_id, folder_id, delete_items: true, media_count: mediaIds.length });

      if (mediaIds.length > MAX_MEDIA_DELETE_BATCH) {
        step = 'mark';
        const marked = await withMediaNotificationSerialization(() =>
          this.userFoldersRepository.markSnapshotMediaForDeletion(
            user_id,
            folder_id,
            mediaIds,
          ),
        );
        this.deleteLog.info('Folder media marked for deletion', {
          step: 'mark',
          user_id,
          folder_id,
          media_count: marked.length,
          snapshot_count: mediaIds.length,
        });
        if (marked.length) {
          await this.mediaService.announceDeletionMarks(
            { id: user_id, public_id: target.user_public_id },
            marked,
            'folder',
          );
        }
        step = 'enqueue';
        await QueueHelper.createDeleteUserFolderJob({ ...target, media_ids: mediaIds }, this.requestService.traceCarrier());
        this.deleteLog.info('Folder delete queued', { user_id, folder_id, media_count: mediaIds.length });
        return {
          folder_public_id: folderPublicId,
          status: 'queued',
          media_count: mediaIds.length,
          deleted: [],
          moved: 0,
          errors: [],
        };
      }
    } catch (error) {
      this.logDeleteFailure(error, step, { user_id, folder_id });
      throw error;
    }

    // Outside the try: it reports its own failures.
    const result = await this.deleteWithMedia({ ...target, media_ids: mediaIds });
    return { folder_public_id: folderPublicId, media_count: mediaIds.length, moved: 0, ...result };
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
