import type { MockInstance } from 'vitest';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { CACHE_KEY_MEDIA_SEO } from '@repo/common-lib/constants/cache';
import { ARTIST_PUBLIC_PAGES_CHANGED_EVENT, UPDATE_PROFILE_STATUS_EVENT } from '@repo/common-lib/constants/events';
import { JOB_DELETE_USER_FOLDER } from '@repo/common-lib/constants/queues';
import { requestStorage } from 'src/common/services/request-storage';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { BatchMediaUpdatesService } from '../../batch-media-updates/batch-media-updates.service';
import { MediaService } from '../../media/media.service';
import { UserFoldersProcessor } from '../user-folders.processor';
import { UserFoldersService } from '../user-folders.service';
import { runHandler } from 'src/common/testing/message-job';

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
  findById: vi.fn(),
  findManyByIds: vi.fn(),
  findDeletionRecordById: vi.fn(),
  findDeletionRecordsByIds: vi.fn(),
  markForDeletion: vi.fn(),
  hasLiveMedia: vi.fn(),
  deleteById: vi.fn(),
  exists: vi.fn(),
  moveFromFolders: vi.fn(),
};
const foldersRepository = {
  getOwned: vi.fn(),
  getRoot: vi.fn(),
  getSubtreeIds: vi.fn(),
  getSubtreeMediaIds: vi.fn(),
  markSnapshotMediaForDeletion: vi.fn(),
  deleteById: vi.fn(),
  deleteIfEmpty: vi.fn(),
};
const storage = { deleteDirectory: vi.fn() };
const helpers = { deleteCached: vi.fn() };
const events = { emit: vi.fn() };
const requestService = consoleRequestService();
const BATCH_ID = 700;
/** The one batch row behind the mocked batch repository. */
let batch: Record<string, unknown> | null = null;
const batchRepository = { create: vi.fn(), findById: vi.fn(), setEndState: vi.fn() };

let notify: MockInstance;
let metrics: MockInstance;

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
  new UserFoldersService(
    foldersRepository as never,
    buildMedia(),
    mediaRepository as never,
    requestService,
    new BatchMediaUpdatesService(batchRepository as never),
  );

const asUser = <T>(user: unknown, fn: () => Promise<T>) =>
  requestStorage.run({ requestId: 'req-media', user, method: null } as never, fn);

const purges = () => events.emit.mock.calls.filter(([name]) => name === ARTIST_PUBLIC_PAGES_CHANGED_EVENT);
const statusEvents = () => events.emit.mock.calls.filter(([name]) => name === UPDATE_PROFILE_STATUS_EVENT);

const runJob = (attemptsMade = 0) => {
  const processor = new UserFoldersProcessor(buildFolders());
  return runHandler(processor, {
    id: 'job-1',
    name: JOB_DELETE_USER_FOLDER,
    queueName: 'user-folders',
    data: { batch_id: BATCH_ID, user_public_id: USER_PUBLIC_ID },
    attemptsMade,
    opts: { attempts: 3 },
  } as never);
};

beforeEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  for (const method of ['log', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation(() => undefined);
  rows = [];
  folderExists = true;
  batch = null;
  batchRepository.create.mockImplementation(async (data: Record<string, unknown>) => {
    batch = { id: BATCH_ID, error_message: null, processed_at: null, ...data };
    return { ...batch };
  });
  batchRepository.findById.mockImplementation(async () => (batch ? { ...batch, folder_id: folderExists ? batch.folder_id : null } : null));
  batchRepository.setEndState.mockImplementation(async (_id: number, data: Record<string, unknown>) => {
    Object.assign(batch!, data);
  });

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
  notify = vi.spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob').mockResolvedValue(undefined as never);
  metrics = vi.spyOn(JobDispatcher, 'createComputeUserMetricsJob').mockResolvedValue(undefined as never);
  // The request enqueues; the spec runs the job itself (`runJob`), so the enqueue is only stubbed.
  vi.spyOn(JobDispatcher, 'createDeleteUserFolderJob').mockResolvedValue(undefined);
});

afterAll(() => vi.restoreAllMocks());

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

const deleteMediaNotices = () => notify.mock.calls.map(([payload]) => payload).filter((payload) => payload.type === 'DELETE_MEDIA');
const batchNotices = () => notify.mock.calls.map(([payload]) => payload).filter((payload) => payload.type === 'BATCH_MEDIA_UPDATE');

/** The folder delete as the user sees it: the request records and queues, then the worker runs the job. */
const deleteFolder = async () => {
  const response = await asUser(OWNER, async () => buildFolders().remove(USER_ID, FOLDER_PUBLIC_ID, true));
  const job = await runJob();
  return { response, job };
};

describe('delete_items=true through the real MediaService (round 3: batch delete)', () => {
  it('round 3: the batch delete sends no per-media DELETE_MEDIA, only the BATCH_MEDIA_UPDATE start and end', async () => {
    seed(3);

    const { response, job } = await deleteFolder();

    expect(response).toMatchObject({ status: 'queued', deleted: [], media_count: 0 });
    expect(job).toEqual({ status: 'deleted', count: 3 });
    expect(deleteMediaNotices()).toEqual([]);
    expect(batchNotices()).toEqual([
      { type: 'BATCH_MEDIA_UPDATE', user_id: USER_ID, entity_id: BATCH_ID, read_at: null },
      { type: 'BATCH_MEDIA_UPDATE', user_id: USER_ID, entity_id: BATCH_ID, read_at: null },
    ]);
  });

  it('round 3 / AC-6: every other per-media effect still runs: SEO cache per media, one purge, one metrics job, one profile status', async () => {
    seed(3);

    await deleteFolder();

    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(mediaRepository.deleteById).not.toHaveBeenCalled();
    expect(helpers.deleteCached.mock.calls.map(([key]) => key)).toEqual([1, 2, 3].map((id) => CACHE_KEY_MEDIA_SEO(`media-${id}`)));
    expect(metrics.mock.calls.map(([userId]) => userId)).toEqual([USER_ID]);
    expect(statusEvents()).toHaveLength(1);
    expect(purges()).toHaveLength(1);
    expect(purges()[0][1]).toMatchObject({ userId: USER_ID });
    expect(rows.every((row) => !!row.requested_to_delete_at)).toBe(true);
    expect(folderExists).toBe(false);
  });

  it('AC-6: 120 media are marked by the job with exactly one owner purge and no DELETE_MEDIA', async () => {
    seed(120);

    const { job } = await deleteFolder();

    expect(job).toEqual({ status: 'deleted', count: 120 });
    expect(purges()).toHaveLength(1);
    expect(deleteMediaNotices()).toHaveLength(0);
  });

  it('AC-7: an empty subtree is deleted with no purge, no storage call and only the batch notifications', async () => {
    const { job } = await deleteFolder();

    expect(job).toEqual({ status: 'deleted', count: 0 });
    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
    expect(folderExists).toBe(false);
    expect(notify.mock.calls.every(([payload]) => payload.type === 'BATCH_MEDIA_UPDATE')).toBe(true);
  });

  it('AC-6: a repeat mark is idempotent (the original tombstone time is kept)', async () => {
    seed(3);
    await deleteFolder();
    const originalTime = rows[1].requested_to_delete_at;

    await asUser(OWNER, async () => buildMedia().announceDeletionMarks(OWNER, rows.map((row) => ({
      id: row.id,
      user_id: row.user_id,
      public_id: row.public_id,
      requested_to_delete_at: row.requested_to_delete_at!,
      newly_marked: false,
    })), 'folder', { notify: false }));

    expect(rows[1].requested_to_delete_at).toBe(originalTime);
    expect(deleteMediaNotices()).toHaveLength(0);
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
  it('AC-12: with no request user, the job marks the snapshot, finalizes the folder and ends the batch', async () => {
    seed(120);
    await asUser(OWNER, async () => buildFolders().remove(USER_ID, FOLDER_PUBLIC_ID, true));
    expect(requestService.user).toBeNull();

    const result = await runJob();

    expect(result).toEqual({ status: 'deleted', count: 120 });
    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(mediaRepository.deleteById).not.toHaveBeenCalled();
    expect(rows.every((row) => !!row.requested_to_delete_at)).toBe(true);
    expect(folderExists).toBe(false);
    expect(foldersRepository.deleteIfEmpty).toHaveBeenCalledTimes(1);
    expect(foldersRepository.deleteById).not.toHaveBeenCalled();
    expect(batch).toMatchObject({ status: 'success', count: 120, error_message: null });
  });

  it('AC-13: a redelivered job after a completed run is skipped and does not hard-delete or re-announce', async () => {
    seed(60);
    await deleteFolder();
    events.emit.mockClear();
    notify.mockClear();

    await expect(runJob(2)).resolves.toEqual({ status: 'already-ended' });
    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('the existing media delete routes still send DELETE_MEDIA', () => {
  it('round 3: a selection delete (deleteMany) sends one DELETE_MEDIA per media', async () => {
    seed(3);

    await asUser(OWNER, () => buildMedia().deleteMany({ media: [1, 2, 3] }));

    expect(deleteMediaNotices()).toEqual([1, 2, 3].map((id) => ({ type: 'DELETE_MEDIA', user_id: USER_ID, entity_id: id, read_at: null })));
    expect(batchNotices()).toEqual([]);
  });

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
