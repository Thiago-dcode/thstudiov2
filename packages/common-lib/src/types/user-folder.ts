import { UserFolderSchema } from '../schemas/user-folder';
import type { EnumType } from '../constants/enums';
import type { DeleteManyMediaError, Media, UpdateManyMediaFields } from './media';
import type { OffsetPaginationRequest } from './request';

export type UserFolder = Omit<UserFolderSchema, 'created_at' | 'updated_at'>;

/**
 * `is_root` is never set by callers: the root folder is created by the system. A folder made by a
 * caller always has a parent, so `folder_id` is a required number (only the root has none).
 */
export type CreateUserFolderInput = Pick<UserFolderSchema, 'user_id' | 'name'> &
  Partial<Pick<UserFolderSchema, 'description' | 'color'>> & { folder_id: number };

/** `folder_id` moves the folder under another one; it can never become `null` (that is the root). */
export type UpdateUserFolderInput = Partial<Pick<UserFolderSchema, 'name' | 'description' | 'color'>> & {
  folder_id?: number;
};

/** Matching media in this folder and all its subfolders, independent of the current page. */
export type UserFolderWithMediaCount = UserFolder & {
  totalMediaCount: number;
};

export type UserFolderParent = UserFolder & { depth: number };

/** The direct media (one page when paginated) and direct subfolders of the counted folder. */
export type UserFolderContents = UserFolderWithMediaCount & {
  children: UserFolderWithMediaCount[];
  media: Media[];
  /** The path to this folder: the root first, this folder last. */
  parents: UserFolderParent[];
};

/** A folder with its direct subfolders only, as the repository reads it (no media, no counts). */
export type UserFolderWithChildren = UserFolder & {
  children: UserFolder[];
};

/** Body of `POST users/:id/folders`: the parent by its public UUID; without one, the root. */
export type CreateUserFolderBody = { name: string; parent_public_id?: string };

/** Body of `PATCH users/:id/folders/:public_id`. */
export type RenameUserFolderBody = { name: string };

/** Body of `PATCH users/:id/folders/:public_id/media`: the media to move into that folder. */
export type MoveMediaToFolderBody = { media_ids: number[] };

/** What a move did: how many of the requested media were the user's and now sit in the folder. */
export type MoveMediaToFolderResult = { moved: number; folder_public_id: string };

/**
 * Body of `PATCH users/:id/folders/:public_id/media/batch`: the same changes applied to every live
 * media in the folder, or in its whole tree with `include_children`.
 */
export type UpdateFolderMediaInput = { include_children: boolean; update: UpdateManyMediaFields };

/** A folder media edit is queued: the counts arrive later as a `BATCH_MEDIA_UPDATE` notification. */
export type UpdateFolderMediaResult = { queued: true };

/**
 * Job payload of a folder media edit. The batch row (`batch_media_updates`) holds the owner, the
 * folder and the scope; the job reads them from there, so it never trusts a copy in the payload.
 */
export type UpdateFolderMediaJobInput = {
  batch_id: number;
  update: UpdateManyMediaFields;
};

/** How to pick one of the user's folders: by its numeric id, or by the public UUID. */
export type UserFolderLookup = { id: number } | { public_id: string };

/** Query options for listing media in one folder with only the filters supported by prefill. */
export type UserFolderMediaQueryParams = OffsetPaginationRequest & {
  includeChildren?: boolean;
  /** Maximum rows for an unpaginated prefill; ignored when paginated. */
  limit?: number;
  search?: string;
  shape?: EnumType<'MEDIA_SHAPE'>;
  media_type?: EnumType<'MEDIA_TYPE'>;
};

/** Query of `DELETE users/:id/folders/:public_id`: delete the media in the folder tree, or move it to the root. */
export type DeleteUserFolderQuery = { delete_items: boolean };

export type DeleteUserFolderResult = {
  folder_public_id: string;
  /** `deleted`: the folder tree is gone. `queued`: a job will do it. `incomplete`: the folder was kept because media remain in it. */
  status: 'deleted' | 'queued' | 'incomplete';
  /** Media in the folder and its subfolders when the request was made. */
  media_count: number;
  /** Media deleted by this request. */
  deleted: number[];
  /** Media moved to the root (`delete_items=false`). */
  moved: number;
  errors: DeleteManyMediaError[];
};

/**
 * Job payload of a folder delete. The batch row (`batch_media_updates`, action DELETE) holds the
 * owner, the folder and the state; the job takes the media snapshot itself, so nothing outside it
 * is ever deleted.
 */
export type DeleteUserFolderJobInput = {
  batch_id: number;
  user_public_id: string;
};
