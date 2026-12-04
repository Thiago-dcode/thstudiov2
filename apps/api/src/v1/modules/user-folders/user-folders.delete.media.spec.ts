import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { QueueHelper } from '@repo/backend-lib/utils';
import { CACHE_KEY_MEDIA_SEO } from '@repo/common-lib/constants/cache';
import { ARTIST_PUBLIC_PAGES_CHANGED_EVENT, UPDATE_PROFILE_STATUS_EVENT } from '@repo/common-lib/constants/events';
import { JOB_DELETE_USER_FOLDER } from '@repo/common-lib/constants/queues';
import { requestStorage } from 'src/common/services/request-storage';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { MediaService } from '../media/media.service';
import { UserFoldersProcessor } from './user-folders.processor';
import { UserFoldersService } from './user-folders.service';

const USER_ID = 7;
const USER_PUBLIC_ID = 'user-public-uuid';
const FOLDER_ID = 10;
const FOLDER_PUBLIC_ID = '3f0c7a52-6d0e-4c0e-9a55-0d6f6d1b2a11';
const OWNER = { id: USER_ID, public_id: USER_PUBLIC_ID, role: { name: 'USER' } };

type Row = { id: number; user_id: number; public_id: string; requested_to_delete_at?: Date | null };
/** The rows behind the mocked repositories; every row listed here sits in the folder's tree. */
let rows: Row[] = [];
let folderExists = true;

const seed = (count: number, first = 1) => {
  rows = Array.from({ length: count }, (_, i) => ({ id: first + i, user_id: USER_ID, public_id: `media-${first + i}` }));
};

const mediaRepository = {
  findById: jest.fn(),
  findManyByIds: jest.fn(),
  findDeletionRecordById: jest.fn(),
  findDeletionRecordsByIds: jest.fn(),
  markForDeletion: jest.fn(),
  hasLiveMedia: jest.fn(),
  deleteById: jest.fn(),
  exists: jest.fn(),
  moveFromFolders: jest.fn(),
};
const foldersRepository = {
  getOwned: jest.fn(),
  getRoot: jest.fn(),
  getSubtreeIds: jest.fn(),
  getSubtreeMediaIds: jest.fn(),
  markSnapshotMediaForDeletion: jest.fn(),
  deleteById: jest.fn(),
  deleteIfEmpty: jest.fn(),
};
const storage = { deleteDirectory: jest.fn() };
const helpers = { deleteCached: jest.fn() };
const events = { emit: jest.fn() };
const requestService = consoleRequestService();

let notify: jest.SpyInstance;
let metrics: jest.SpyInstance;
let enqueue: jest.SpyInstance;

const buildMedia = () =>
  new MediaService(
    mediaRepository as never,
    {} as never,
    requestService,
    storage as never,
    helpers as never,
    events as never,
    {} as never,
    {} as never,
  );
const buildFolders = () =>
  new UserFoldersService(foldersRepository as never, buildMedia(), mediaRepository as never, requestService);

const asUser = <T>(user: unknown, fn: () => Promise<T>) =>
  requestStorage.run({ requestId: 'req-media', user, method: null } as never, fn);

const purges = () => events.emit.mock.calls.filter(([name]) => name === ARTIST_PUBLIC_PAGES_CHANGED_EVENT);
const statusEvents = () => events.emit.mock.calls.filter(([name]) => name === UPDATE_PROFILE_STATUS_EVENT);

const runJob = (media_ids: number[], attemptsMade = 0) => {
  const processor = new UserFoldersProcessor(buildFolders(), requestService);
  return processor.process({
    id: 'job-1',
    name: JOB_DELETE_USER_FOLDER,
    queueName: 'user-folders',
    data: { user_id: USER_ID, user_public_id: USER_PUBLIC_ID, folder_id: FOLDER_ID, media_ids },
    attemptsMade,
    opts: { attempts: 3 },
  } as never);
};

beforeEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
  for (const method of ['log', 'warn', 'error', 'debug'] as const) jest.spyOn(console, method).mockImplementation(() => undefined);
  rows = [];
  folderExists = true;

  mediaRepository.findById.mockImplementation(async (id: number) => {
    const row = rows.find((r) => r.id === id);
    if (!row) throw new NotFoundException('Media not found');
    return row;
  });
  mediaRepository.findManyByIds.mockImplementation(async (ids: number[]) => rows.filter((r) => ids.includes(r.id)));
  mediaRepository.findDeletionRecordById.mockImplementation(async (id: number) => {
    const { id: rowId, user_id, public_id, requested_to_delete_at = null } = rows.find((r) => r.id === id) ?? {} as Row;
    return rowId === undefined ? null : { id: rowId, user_id, public_id, requested_to_delete_at };
  });
  mediaRepository.findDeletionRecordsByIds.mockImplementation(async (ids: number[]) =>
    rows.filter((r) => ids.includes(r.id)).map(({ id, user_id, public_id, requested_to_delete_at = null }) => ({ id, user_id, public_id, requested_to_delete_at })),
  );
  mediaRepository.markForDeletion.mockImplementation(async (id: number) => {
    const row = rows.find((item) => item.id === id);
    if (!row) return null;
    const newly_marked = !row.requested_to_delete_at;
    row.requested_to_delete_at ??= new Date();
    return {
      newly_marked,
      media: {
        id: row.id,
        user_id: row.user_id,
        public_id: row.public_id,
        requested_to_delete_at: row.requested_to_delete_at,
      },
    };
  });
  mediaRepository.hasLiveMedia.mockImplementation(async () => rows.some((row) => !row.requested_to_delete_at));

  const target = { id: FOLDER_ID, public_id: FOLDER_PUBLIC_ID, name: 'x', is_root: false, user_id: USER_ID, folder_id: 1 };
  foldersRepository.getOwned.mockImplementation(async () => (folderExists ? target : null));
  foldersRepository.getSubtreeMediaIds.mockImplementation(async () => (folderExists ? rows.map((r) => r.id) : []));
  foldersRepository.markSnapshotMediaForDeletion.mockImplementation(async (_userId: number, _folderId: number, ids: number[]) => {
    if (!folderExists) return [];
    const result = [];
    for (const row of rows.filter((item) => ids.includes(item.id) && item.user_id === USER_ID)) {
      const newly_marked = !row.requested_to_delete_at;
      row.requested_to_delete_at ??= new Date();
      result.push({
        id: row.id,
        user_id: row.user_id,
        public_id: row.public_id,
        requested_to_delete_at: row.requested_to_delete_at,
        newly_marked,
      });
    }
    return result;
  });
  foldersRepository.deleteIfEmpty.mockImplementation(async () => {
    if (!folderExists || rows.some((row) => !row.requested_to_delete_at)) return false;
    folderExists = false;
    return true;
  });

  storage.deleteDirectory.mockResolvedValue(true);
  helpers.deleteCached.mockResolvedValue(undefined);
  notify = jest.spyOn(QueueHelper, 'createOrUpdateUserNotificationJob').mockResolvedValue(undefined as never);
  metrics = jest.spyOn(QueueHelper, 'createComputeUserMetricsJob').mockResolvedValue(undefined as never);
  enqueue = jest.spyOn(QueueHelper, 'createDeleteUserFolderJob').mockResolvedValue(undefined);
});

afterAll(() => jest.restoreAllMocks());

const expectFullDelete = (ids: number[]) => {
  expect(storage.deleteDirectory).not.toHaveBeenCalled();
  expect(mediaRepository.deleteById).not.toHaveBeenCalled();
  expect(helpers.deleteCached.mock.calls.map(([key]) => key)).toEqual(ids.map((id) => CACHE_KEY_MEDIA_SEO(`media-${id}`)));
  expect(notify.mock.calls.map(([payload]) => payload)).toEqual(
    ids.map((id) => ({ type: 'DELETE_MEDIA', user_id: USER_ID, entity_id: id, read_at: null })),
  );
  expect(metrics.mock.calls.map(([userId]) => userId)).toEqual([USER_ID]);
  expect(statusEvents()).toHaveLength(1);
  expect(rows.filter((row) => ids.includes(row.id)).every((row) => !!row.requested_to_delete_at)).toBe(true);
};

describe('delete_items=true through the real MediaService', () => {
  it('AC-6: each media is marked immediately with coalesced owner side effects and no storage delete', async () => {
    seed(3);

    const result = await asUser(OWNER, async () => buildFolders().remove(USER_ID, FOLDER_PUBLIC_ID, true));

    expect(result).toMatchObject({ status: 'deleted', deleted: [1, 2, 3], errors: [], media_count: 3 });
    expectFullDelete([1, 2, 3]);
    expect(purges()).toHaveLength(1);
    expect(purges()[0][1]).toMatchObject({ userId: USER_ID });
    expect(folderExists).toBe(false);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('AC-6: 50 media are marked inline with exactly one owner purge', async () => {
    seed(50);

    const result = await asUser(OWNER, async () => buildFolders().remove(USER_ID, FOLDER_PUBLIC_ID, true));

    expect(result.deleted).toHaveLength(50);
    expect(purges()).toHaveLength(1);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('AC-7: an empty subtree is deleted with no purge, no storage call and no job', async () => {
    const result = await asUser(OWNER, async () => buildFolders().remove(USER_ID, FOLDER_PUBLIC_ID, true));

    expect(result).toMatchObject({ status: 'deleted', media_count: 0, deleted: [] });
    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(folderExists).toBe(false);
  });

  it('AC-6: a repeat mark is idempotent and does not create duplicate notification rows', async () => {
    seed(3);

    const first = await asUser(OWNER, async () => buildFolders().remove(USER_ID, FOLDER_PUBLIC_ID, true));
    expect(first).toMatchObject({ status: 'deleted', deleted: [1, 2, 3], errors: [] });
    const originalTime = rows[1].requested_to_delete_at;

    await asUser(OWNER, async () => buildMedia().announceDeletionMarks(OWNER, rows.map((row) => ({
      id: row.id,
      user_id: row.user_id,
      public_id: row.public_id,
      requested_to_delete_at: row.requested_to_delete_at!,
      newly_marked: false,
    }))));

    expect(rows[1].requested_to_delete_at).toBe(originalTime);
    expect(notify).toHaveBeenCalledTimes(6);
    expect(folderExists).toBe(false);
  });

  it('AC-8: a media of another user in the id list is never deleted', async () => {
    seed(1);
    rows.push({ id: 500, user_id: 8, public_id: 'foreign' });

    const result = await asUser(null, () =>
      buildMedia().deleteManyForOwner({ id: USER_ID, public_id: USER_PUBLIC_ID }, [500]),
    );

    expect(result.deleted).toEqual([]);
    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(mediaRepository.deleteById).not.toHaveBeenCalled();
    expect(purges()).toHaveLength(0);
  });
});

describe('the delete-user-folder job through the real services', () => {
  it('AC-12: with no request user, marks the snapshot and finalizes folder metadata only', async () => {
    seed(120);
    const ids = rows.map((r) => r.id);
    expect(requestService.user).toBeNull();
    const result = await runJob(ids);

    expect(result).toMatchObject({ status: 'deleted', errors: [] });
    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(mediaRepository.deleteById).not.toHaveBeenCalled();
    expect(helpers.deleteCached).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(metrics).not.toHaveBeenCalled();
    expect(statusEvents()).toHaveLength(0);
    expect(rows.every((row) => !!row.requested_to_delete_at)).toBe(true);
    expect(purges()).toHaveLength(0);
    expect(folderExists).toBe(false);
    expect(foldersRepository.deleteIfEmpty).toHaveBeenCalledTimes(1);
    expect(foldersRepository.deleteById).not.toHaveBeenCalled();
  });

  it('AC-13: redelivery is idempotent and does not hard-delete media', async () => {
    seed(60);
    const ids = rows.map((r) => r.id);
    await expect(runJob(ids)).resolves.toMatchObject({ status: 'deleted', deleted: ids });
    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    events.emit.mockClear();
    await expect(runJob(ids, 2)).resolves.toMatchObject({ status: 'deleted', deleted: [], errors: [] });
    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });
});

describe('the existing media delete routes are unchanged', () => {
  it('AC-1: delete(id) marks the caller\'s media with no request-path S3 or row delete', async () => {
    seed(2);

    await asUser(OWNER, () => buildMedia().delete(1));

    expectFullDelete([1]);
    expect(purges()).toHaveLength(1);
  });

  it('AC-15: delete(id) of another user\'s media is a 401 with nothing removed', async () => {
    seed(1);

    await expect(asUser({ id: 8, public_id: 'other' }, () => buildMedia().delete(1))).rejects.toBeInstanceOf(UnauthorizedException);

    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(mediaRepository.deleteById).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('AC-15: deleteMany refuses a missing id (404) or a foreign one (401) before deleting anything', async () => {
    seed(2);
    await expect(asUser(OWNER, () => buildMedia().deleteMany({ media: [1, 99] }))).rejects.toBeInstanceOf(NotFoundException);

    rows.push({ id: 500, user_id: 8, public_id: 'foreign' });
    await expect(asUser(OWNER, () => buildMedia().deleteMany({ media: [1, 500] }))).rejects.toBeInstanceOf(UnauthorizedException);

    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(mediaRepository.deleteById).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('AC-2: deleteMany dedupes and marks every item with one owner purge', async () => {
    seed(3);

    const result = await asUser(OWNER, () => buildMedia().deleteMany({ media: [1, 2, 2, 3, 1] }));

    expect(result).toEqual({ deleted: [1, 2, 3], errors: [] });
    expect(purges()).toHaveLength(1);
    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(mediaRepository.deleteById).not.toHaveBeenCalled();
  });

  it('AC-15: deleteMany with nothing deleted sends no purge', async () => {
    seed(1);
    mediaRepository.markForDeletion.mockRejectedValueOnce(new Error('db down'));

    await asUser(OWNER, () => buildMedia().deleteMany({ media: [1] }));

    expect(purges()).toHaveLength(0);
  });
});
