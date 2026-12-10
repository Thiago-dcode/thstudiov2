import { Injectable } from '@nestjs/common';
import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { MAX_CHILD_FOLDERS } from '@repo/common-lib/constants/limits';
import { UserFolderSchema, UserFolderSchemaColumns } from '@repo/common-lib/schemas/user-folder';
import { CreateUserFolderInput, UserFolder, UserFolderLookup, UserFolderWithChildren, UpdateUserFolderInput, UserFolderParent } from '@repo/common-lib/types/user-folder';
import { DbException } from '@repo/database/exceptions';
import type { SqlValue } from '@repo/common-lib/types/database';
import { Query } from '@repo/database/facades';
import { BaseRepository } from '@repo/database/repositories';
import { rawRows } from '@repo/database/repositories/user-milestones';

/** Columns a caller may write. An explicit list, so a stray `is_root`/`user_id` key can never get through. */
const CREATE_COLUMNS = ['user_id', 'name', 'description', 'color', 'folder_id'] as const;
const UPDATE_COLUMNS = ['name', 'description', 'color', 'folder_id'] as const;

const ROOT_FOLDER_NAME = 'root';

/**
 * `subtree`: the folder `$1` of user `$2` and every folder under it. `UNION` on `id` alone ends the
 * walk on a broken (cyclic) tree. No depth cap on purpose: a folder missed here would still be
 * removed by the cascade, leaving its media unfiled.
 */
const SUBTREE_CTE = `WITH RECURSIVE subtree AS (
         SELECT id FROM ${TABLES_ENUM.USER_FOLDERS} WHERE id = $1 AND user_id = $2
         UNION
         SELECT f.id FROM ${TABLES_ENUM.USER_FOLDERS} f JOIN subtree s ON f.folder_id = s.id
         WHERE f.user_id = $2
       )`;

const definedEntries = (data: object, allowed: readonly string[]) =>
  Object.entries(data).filter(([column, value]) => allowed.includes(column) && value !== undefined) as [string, SqlValue][];

@Injectable()
export class UserFoldersRepository extends BaseRepository {
  private readonly COLUMNS: UserFolderSchemaColumns[] = [
    'user_folders.id',
    'user_folders.public_id',
    'user_folders.name',
    'user_folders.description',
    'user_folders.color',
    'user_folders.is_root',
    'user_folders.user_id',
    'user_folders.folder_id',
  ] as const;

  constructor() {
    super(TABLES_ENUM.USER_FOLDERS);
  }

  /**
   * One folder of the user with its direct subfolders (their media is read separately, page by
   * page). `by` picks the folder by `id` or `public_id`; omitted means the root. `null` when the
   * folder doesn't exist or isn't the user's.
   */
  async getContents(userId: number, by?: UserFolderLookup): Promise<UserFolderWithChildren | null> {
    const folder = by === undefined ? await this.getRoot(userId) : await this.getOwned(userId, by);
    if (!folder) {
      return null;
    }

    return { ...folder, children: await this.getChildren(userId, folder.id) };
  }

  /**
   * The path from the user's root down to the folder, both included. Every step is the user's own,
   * and the walk stops after 64 levels so a broken tree can never loop.
   */
  async getParents(
  userId: number,
  folderId: number,
): Promise<UserFolderParent[]> {
  const result = await Query.raw(
    `WITH RECURSIVE path AS (
        SELECT id, public_id, name, description,
               is_root, folder_id, color, 0 AS depth
        FROM ${TABLES_ENUM.USER_FOLDERS}
        WHERE id = $1 AND user_id = $2

        UNION ALL

        SELECT f.id, f.public_id, f.name, f.description,
               f.is_root, f.folder_id, f.color, p.depth + 1
        FROM ${TABLES_ENUM.USER_FOLDERS} f
        JOIN path p ON f.id = p.folder_id
        WHERE f.user_id = $2
            AND p.depth < 64
            AND p.folder_id IS NOT NULL
            AND NOT p.is_root
    )
    SELECT id, public_id, name, description,
           is_root, folder_id, depth, color
    FROM path
    ORDER BY depth DESC;`,
    [folderId, userId],
  );

  return rawRows<UserFolderParent>(result).map((row) => ({
    ...row,
    user_id: userId,
  }));
}

  /** The folder's direct subfolders, by name. */
  async getChildren(userId: number, folderId: number): Promise<UserFolder[]> {
    const rows = await this.query()
      .select(this.COLUMNS)
      .where('user_id', '=', userId)
      .where('folder_id', '=', folderId)
      .orderBy('name', 'ASC')
      .orderBy('id', 'ASC')
      .get<UserFolderSchema[]>();

    return (rows ?? []).map((row) => this.format(row));
  }

  /** The user's folders, root first, then by name. */
  async getAll(userId: number): Promise<UserFolder[]> {
    const rows = await this.query()
      .select(this.COLUMNS)
      .where('user_id', '=', userId)
      .orderBy('is_root', 'DESC')
      .orderBy('name', 'ASC')
      .orderBy('id', 'ASC')
      .get<UserFolderSchema[]>();

    return (rows ?? []).map((row) => this.format(row));
  }

  /**
   * Creates the user's root folder, or returns the one they already have. Safe to call twice or
   * concurrently: the partial unique index (`uq_user_folders_user_root`) makes the insert a no-op
   * for the loser, which then reads the winner's row.
   */
  async createRoot(userId: number): Promise<UserFolder> {
    const result = await Query.raw(
      `INSERT INTO ${TABLES_ENUM.USER_FOLDERS} (name, is_root, user_id)
       VALUES ($1, true, $2)
       ON CONFLICT (user_id) WHERE is_root DO NOTHING
       RETURNING id, public_id, name, description, color, is_root, user_id, folder_id;`,
      [ROOT_FOLDER_NAME, userId],
    );

    const created = rawRows<UserFolderSchema>(result)[0];
    const root = created ? this.format(created) : await this.getRoot(userId);
    if (!root) {
      throw new DbException('Could not create root folder');
    }

    return root;
  }

  /** @throws DbException (400) when the parent folder isn't the user's own. */
  async create(data: CreateUserFolderInput): Promise<UserFolder> {
    await this.assertValidParent(data.user_id, data.folder_id);

    const entries = definedEntries(data, CREATE_COLUMNS);
    const result = await this.query().insertAndGet<UserFolderSchema>(
      entries.map(([column]) => column),
      entries.map(([, value]) => value),
      this.COLUMNS,
    );

    if (!result) {
      throw new DbException('Could not create user folder');
    }

    return this.format(result);
  }

  /**
   * Updates a folder the user owns. `null` when it doesn't exist or belongs to someone else, so the
   * caller can answer 404 without leaking which.
   *
   * @throws DbException (400) when `folder_id` is given and the folder is the root (it has no parent), or
   * the new parent isn't the user's own, is the folder itself or sits inside it (a cycle).
   */
  async updateById(id: number, userId: number, data: UpdateUserFolderInput): Promise<UserFolder | null> {
    const current = await this.findOwned(id, userId);
    if (!current) {
      return null;
    }

    const entries = definedEntries(data, UPDATE_COLUMNS);

    if (data.folder_id !== undefined) {
      if (current.is_root) {
        throw new DbException('The root folder cannot be moved', 400);
      }
      await this.assertValidParent(userId, data.folder_id, id);
    }

    if (entries.length) {
      await this.query()
        .where('id', '=', id)
        .where('user_id', '=', userId)
        .update(
          entries.map(([column]) => column),
          entries.map(([, value]) => value),
        );
    }

    return await this.findOwned(id, userId);
  }

  /** The user's root folder, or `null` when they don't have one yet. At most one exists (unique index). */
  async getRoot(userId: number): Promise<UserFolder | null> {
    const result = await this.query()
      .select(this.COLUMNS)
      .where('user_id', '=', userId)
      .where('is_root', '=', true)
      .first<UserFolderSchema>();

    return result ? this.format(result) : null;
  }

  /** The ids of the user's folder and of every folder under it; empty when it isn't theirs. */
  async getSubtreeIds(userId: number, folderId: number): Promise<number[]> {
    const result = await Query.raw(
      `${SUBTREE_CTE}
       SELECT id FROM subtree;`,
      [folderId, userId],
    );

    return rawRows<{ id: number | string }>(result).map((row) => Number(row.id));
  }

  /** The ids of the user's media anywhere in that folder's tree, whatever their status. */
  async getSubtreeMediaIds(userId: number, folderId: number): Promise<number[]> {
    const result = await Query.raw(
      `${SUBTREE_CTE}
       SELECT m.id FROM ${TABLES_ENUM.MEDIA} m
       WHERE m.user_id = $2 AND m.folder_id IN (SELECT id FROM subtree)
       ORDER BY m.id;`,
      [folderId, userId],
    );

    return rawRows<{ id: number | string }>(result).map((row) => Number(row.id));
  }

  /**
   * The ids of the user's live media (not marked for deletion) in that folder, or in its whole tree
   * with `includeChildren`. `withUnfiled` also takes media with no folder, which sit in the root.
   */
  async getLiveMediaIds(
    userId: number,
    folderId: number,
    { includeChildren, withUnfiled }: { includeChildren: boolean; withUnfiled: boolean },
  ): Promise<number[]> {
    const inFolder = includeChildren ? 'm.folder_id IN (SELECT id FROM subtree)' : 'm.folder_id = $1';
    // Grouped, so the unfiled branch never escapes the owner and live-media clauses.
    const folderMatch = withUnfiled ? `(${inFolder} OR m.folder_id IS NULL)` : `(${inFolder})`;
    const result = await Query.raw(
      `${includeChildren ? SUBTREE_CTE : ''}
       SELECT m.id FROM ${TABLES_ENUM.MEDIA} m
       WHERE m.user_id = $2 AND m.requested_to_delete_at IS NULL AND ${folderMatch}
       ORDER BY m.id;`,
      [folderId, userId],
    );

    return rawRows<{ id: number | string }>(result).map((row) => Number(row.id));
  }

  /**
   * Tombstone only the snapshotted media that are still in this owner's subtree at the atomic
   * update. Rows moved out before the statement wins are not marked; existing tombstones are
   * returned too so request-side effects can be retried safely.
   */
  async markSnapshotMediaForDeletion(
    userId: number,
    folderId: number,
    mediaIds: number[],
  ): Promise<{
    id: number;
    user_id: number;
    public_id: string;
    requested_to_delete_at: Date;
    content_hash: string | null;
    newly_marked: boolean;
  }[]> {
    if (!mediaIds.length) return [];
    const result = await Query.raw(
      `WITH RECURSIVE subtree AS (
         SELECT id FROM ${TABLES_ENUM.USER_FOLDERS} WHERE id = $1 AND user_id = $2
         UNION
         SELECT f.id FROM ${TABLES_ENUM.USER_FOLDERS} f JOIN subtree s ON f.folder_id = s.id
         WHERE f.user_id = $2
       ), candidates AS MATERIALIZED (
         SELECT m.id, m.user_id, m.public_id, m.content_hash, m.requested_to_delete_at
         FROM ${TABLES_ENUM.MEDIA} m
         WHERE m.user_id = $2 AND m.id = ANY($3::int[])
           AND m.folder_id IN (SELECT id FROM subtree)
       ), marked AS (
         UPDATE ${TABLES_ENUM.MEDIA} m
         SET requested_to_delete_at = NOW(), delete_tries = 0, delete_last_attempt_at = NOW()
         FROM candidates c
         WHERE m.id = c.id AND m.user_id = $2
           AND m.requested_to_delete_at IS NULL
           AND m.folder_id IN (SELECT id FROM subtree)
         RETURNING m.id
       )
       SELECT c.id, c.user_id, c.public_id, c.content_hash,
              COALESCE(c.requested_to_delete_at, NOW()) AS requested_to_delete_at,
              (marked.id IS NOT NULL) AS newly_marked
       FROM candidates c
       LEFT JOIN marked ON marked.id = c.id
       WHERE c.requested_to_delete_at IS NOT NULL OR marked.id IS NOT NULL
       ORDER BY c.id` ,
      [folderId, userId, mediaIds],
    );
    return rawRows<{
      id: number | string;
      user_id: number | string;
      public_id: string;
      content_hash: string | null;
      requested_to_delete_at: Date;
      newly_marked: boolean;
    }>(result).map((row) => ({
      id: Number(row.id),
      user_id: Number(row.user_id),
      public_id: row.public_id,
      content_hash: row.content_hash ?? null,
      requested_to_delete_at: row.requested_to_delete_at,
      newly_marked: row.newly_marked,
    }));
  }

  /**
   * Deletes the user's folder; the folders under it go by cascade, and media still in any of them
   * would be left unfiled. `false` when nothing matched (the root never does).
   */
  async deleteById(userId: number, folderId: number): Promise<boolean> {
    return await this.query()
      .where('id', '=', folderId)
      .where('user_id', '=', userId)
      .where('is_root', '=', false)
      .delete() as boolean;
  }

  /**
   * Like {@link deleteById}, but in one statement that matches nothing while any media is still in
   * the folder's tree. `false` when the folder was kept or nothing matched.
   */
  async deleteIfEmpty(userId: number, folderId: number): Promise<boolean> {
    const result = await Query.raw(
      `${SUBTREE_CTE}
       DELETE FROM ${TABLES_ENUM.USER_FOLDERS}
       WHERE id = $1 AND user_id = $2 AND is_root = false
         AND NOT EXISTS (
            SELECT 1 FROM ${TABLES_ENUM.MEDIA} m
            WHERE m.folder_id IN (SELECT id FROM subtree)
              AND m.requested_to_delete_at IS NULL
         )
       RETURNING id;`,
      [folderId, userId],
    );

    return rawRows(result).length > 0;
  }

  private findOwned(id: number, userId: number): Promise<UserFolder | null> {
    return this.getOwned(userId, { id });
  }

  /** The folder when it is the user's own, `null` otherwise (missing and foreign look the same). */
  async getOwned(userId: number, by: UserFolderLookup): Promise<UserFolder | null> {
    const query = this.query().select(this.COLUMNS).where('user_id', '=', userId);
    if ('public_id' in by) {
      query.where('public_id', '=', by.public_id);
    } else {
      query.where('id', '=', by.id);
    }

    const result = await query.first<UserFolderSchema>();
    return result ? this.format(result) : null;
  }

  /**
   * A parent must be the user's own folder: `folder_id` is `ON DELETE CASCADE`, so a foreign parent
   * would let its owner delete this user's folder. The parent may hold at most
   * {@link MAX_CHILD_FOLDERS} subfolders. When moving an existing folder (`movingId`) the parent
   * must also not be that folder or one of its descendants, and the folder itself doesn't count
   * towards the limit of the parent it is already in.
   *
   * The count and the write are separate statements, so two simultaneous creates can overshoot by
   * the number of racing requests; the limit guards the UI, not a hard invariant.
   */
  private async assertValidParent(userId: number, parentId: number, movingId?: number): Promise<void> {
    const owned = await this.query().where('id', '=', parentId).where('user_id', '=', userId).exists();
    if (!owned) {
      throw new DbException('Parent folder not found', 400);
    }

    const children = this.query().where('folder_id', '=', parentId).where('user_id', '=', userId);
    if (movingId !== undefined) {
      children.where('id', '!=', movingId);
    }
    if ((await children.count()) >= MAX_CHILD_FOLDERS) {
      throw new DbException(`A folder can hold at most ${MAX_CHILD_FOLDERS} subfolders`, 400);
    }

    if (movingId === undefined) {
      return;
    }

    // Walk up from the new parent: reaching the folder being moved means it would sit under itself.
    const result = await Query.raw(
      `WITH RECURSIVE ancestors AS (
         SELECT id, folder_id FROM ${TABLES_ENUM.USER_FOLDERS} WHERE id = $1
         UNION
         SELECT f.id, f.folder_id FROM ${TABLES_ENUM.USER_FOLDERS} f JOIN ancestors a ON f.id = a.folder_id
       )
       SELECT 1 FROM ancestors WHERE id = $2 LIMIT 1;`,
      [parentId, movingId],
    );
    if (rawRows(result).length > 0) {
      throw new DbException('A folder cannot be moved into itself or one of its subfolders', 400);
    }
  }

  private format(result: UserFolderSchema): UserFolder {
    return {
      id: result.id,
      public_id: result.public_id,
      name: result.name,
      description: result.description,
      color: result.color,
      is_root: result.is_root,
      user_id: result.user_id,
      folder_id: result.folder_id,
    };
  }
}
