const mockCronRuns = vi.fn();
const mockQueueJobs = new Map<string, { name: string; data: unknown; state: string }[]>();
const mockDeterministicJobs = new Map<string, { name: string; data: unknown; state: string }>();
const mockNotification = vi.fn();
const mockMetrics = vi.fn();
/** The inspector port the cleanup reads through; the states are the ones the port reports. */
const inspector = {
  getJob: async (queue: { name: string }, jobId: string) => {
    const job = mockDeterministicJobs.get(`${queue.name}:${jobId}`);
    return job ? { id: jobId, name: job.name, state: job.state } : null;
  },
  listJobs: async (queue: { name: string }, states: string | string[]) =>
    (mockQueueJobs.get(queue.name) ?? [])
      .filter((job) => [states].flat().includes(job.state))
      .map((job, index) => ({ id: String(index), name: job.name, state: job.state, payload: job.data })),
};

vi.mock('src/common/utils/cron-lock', () => ({
  CRON_LOCK_TTL: { hourly: 3600, daily: 86400 },
  runCronExclusive: (...args: unknown[]) => mockCronRuns(...args),
}));

vi.mock('@repo/messaging/job-dispatcher', () => ({
  JobDispatcher: {
    createOrUpdateUserNotificationJob: (...args: unknown[]) => mockNotification(...args),
    createComputeUserMetricsJob: (...args: unknown[]) => mockMetrics(...args),
  },
}));

import { StorageService } from '@repo/backend-lib/services/storage-service';
import {
  JOB_PROCESS_MEDIA,
  JOB_SET_VIDEO_THUMBNAIL,
  MEDIA_QUEUE,
  MEDIA_VIDEO_QUEUE,
  MEDIA_THUMBNAIL_QUEUE,
} from '@repo/common-lib/constants/queues';
import { requestStorage } from 'src/common/services/request-storage';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { MediaCleanupTask } from '../media-cleanup.task';
import { MediaService } from '../media.service';

const USER_ID = 72;
const USER_PUBLIC_ID = 'owner-public-identifier';
const OWNER = { id: USER_ID, public_id: USER_PUBLIC_ID, role: { name: 'USER' } };

type Row = {
  id: number;
  user_id: number;
  user_public_id: string;
  public_id: string;
  requested_to_delete_at: Date | null;
  delete_tries: number;
  delete_last_attempt_at: Date | null;
};
type CapturedLine = { level: string; text: string; entry: Record<string, unknown> };

const rows = new Map<number, Row>();
const notificationRows = new Map<string, unknown>();
let output: CapturedLine[] = [];
let effects: string[] = [];

const repository = {
  findDeletionRecordById: vi.fn(),
  findDeletionRecordsByIds: vi.fn(),
  markForDeletion: vi.fn(),
  hasLiveMedia: vi.fn(),
  findOneByColumn: vi.fn(),
  isTombstonedByPublicId: vi.fn(),
  findDueDeletionCandidates: vi.fn(),
  incrementDeleteTries: vi.fn(),
  touchDeleteLastAttemptAt: vi.fn(),
  deleteTombstoneById: vi.fn(),
};
const storage = { deleteDirectory: vi.fn() };
const helpers = { deleteCached: vi.fn(), getAsset: vi.fn(), cacheRemember: vi.fn() };
const events = { emit: vi.fn() };
const requestService = consoleRequestService();

const captureConsole = () => {
  output = [];
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      const text = args.map(String).join(' ');
      let entry: Record<string, unknown> = {};
      try {
        entry = JSON.parse(text);
      } catch {
        // Non-JSON output is retained so secret-leak assertions include it too.
      }
      output.push({ level: String(entry.level ?? ''), text, entry });
    });
  }
};

const findDeep = (value: unknown, key: string): unknown => {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (key in record) return record[key];
  for (const child of Object.values(record)) {
    const found = findDeep(child, key);
    if (found !== undefined) return found;
  }
  return undefined;
};

const cleanupLines = () => output.filter((line) => findDeep(line.entry, 'operation') === 'media-delete-cleanup');
const row = (id: number, tries = 0, marked = true): Row => ({
  id,
  user_id: USER_ID,
  user_public_id: USER_PUBLIC_ID,
  public_id: `media-public-${id}`,
  requested_to_delete_at: marked ? new Date('2026-12-02T00:00:00.000Z') : null,
  delete_tries: tries,
  delete_last_attempt_at: marked ? new Date('2026-12-02T00:00:00.000Z') : null,
});
const seed = (...items: Row[]) => {
  rows.clear();
  for (const item of items) rows.set(item.id, { ...item });
};

const buildMedia = () => new MediaService(
  repository as never,
  {} as never,
  requestService,
  storage as unknown as StorageService,
  helpers as never,
  events as never,
  {} as never,
  { deleteMediaOriginals: vi.fn().mockResolvedValue(true) } as never,
);
const buildTask = (service = buildMedia()) => new MediaCleanupTask(
  repository as never,
  service,
  requestService,
  inspector as never,
);
const asOwner = <T>(fn: () => Promise<T>) => requestStorage.run(
  { requestId: 'delete-flow-trace', user: OWNER, method: 'DELETE' } as never,
  fn,
);

beforeEach(() => {
  vi.restoreAllMocks();
  rows.clear();
  notificationRows.clear();
  effects = [];
  mockQueueJobs.clear();
  mockDeterministicJobs.clear();
  mockCronRuns.mockReset().mockImplementation(async (_name: string, _ttl: number, job: () => Promise<void>) => {
    await job();
    return true;
  });
  mockNotification.mockReset().mockImplementation(async (payload: { type: string; entity_id: number }) => {
    notificationRows.set(`${payload.type}:${payload.entity_id}`, payload);
  });
  mockMetrics.mockReset().mockResolvedValue(undefined);
  for (const fn of Object.values(repository)) fn.mockReset();
  storage.deleteDirectory.mockReset().mockResolvedValue(true);
  helpers.deleteCached.mockReset().mockResolvedValue(undefined);
  helpers.getAsset.mockReset();
  helpers.cacheRemember.mockReset();
  events.emit.mockReset();
  captureConsole();

  repository.findDeletionRecordById.mockImplementation(async (id: number) => {
    const item = rows.get(id);
    return item ? {
      id: item.id,
      user_id: item.user_id,
      public_id: item.public_id,
      requested_to_delete_at: item.requested_to_delete_at,
    } : null;
  });
  repository.findDeletionRecordsByIds.mockImplementation(async (ids: number[]) => ids.flatMap((id) => {
    const item = rows.get(id);
    return item ? [{
      id: item.id,
      user_id: item.user_id,
      public_id: item.public_id,
      requested_to_delete_at: item.requested_to_delete_at,
    }] : [];
  }));
  repository.markForDeletion.mockImplementation(async (id: number) => {
    const item = rows.get(id);
    if (!item) return null;
    const newly_marked = item.requested_to_delete_at === null;
    item.requested_to_delete_at ??= new Date('2026-12-03T00:00:00.000Z');
    if (newly_marked) {
      item.delete_tries = 0;
      item.delete_last_attempt_at = item.requested_to_delete_at;
    }
    return {
      newly_marked,
      media: {
        id: item.id,
        user_id: item.user_id,
        public_id: item.public_id,
        requested_to_delete_at: item.requested_to_delete_at,
      },
    };
  });
  repository.hasLiveMedia.mockImplementation(async (userId: number) =>
    [...rows.values()].some((item) => item.user_id === userId && item.requested_to_delete_at === null),
  );
  repository.isTombstonedByPublicId.mockImplementation(async (publicId: string) =>
    [...rows.values()].some((item) => item.public_id === publicId && item.requested_to_delete_at !== null),
  );
  repository.findDueDeletionCandidates.mockImplementation(async (limit: number) =>
    [...rows.values()]
      .filter((item) => item.requested_to_delete_at !== null)
      .sort((left, right) =>
        (left.delete_last_attempt_at?.getTime() ?? 0) - (right.delete_last_attempt_at?.getTime() ?? 0) || left.id - right.id,
      )
      .slice(0, limit)
      .map((item) => ({ ...item })),
  );
  repository.incrementDeleteTries.mockImplementation(async (id: number) => {
    const item = rows.get(id);
    if (!item || item.requested_to_delete_at === null) return null;
    item.delete_tries += 1;
    item.delete_last_attempt_at = new Date(`2026-12-04T00:00:0${item.delete_tries}.000Z`);
    return { delete_tries: item.delete_tries, threshold_reached: item.delete_tries === 3 };
  });
  repository.touchDeleteLastAttemptAt.mockImplementation(async (id: number) => {
    const item = rows.get(id);
    if (!item || item.requested_to_delete_at === null) return false;
    item.delete_last_attempt_at = new Date('2026-12-04T00:00:10.000Z');
    return true;
  });
  repository.deleteTombstoneById.mockImplementation(async (id: number) => {
    effects.push(`row-delete:${id}`);
    const item = rows.get(id);
    if (!item?.requested_to_delete_at) return false;
    rows.delete(id);
    return true;
  });
  storage.deleteDirectory.mockImplementation(async (prefix: string) => {
    effects.push(`storage-delete:${prefix}`);
    return true;
  });
});

afterAll(() => vi.restoreAllMocks());

describe('media deletion lifecycle and nightly cleanup', () => {
  it('AC-1/AC-6: request marking retains the row, initializes retries, and upserts the existing DELETE_MEDIA notification', async () => {
    seed(row(1, 0, false));
    const service = buildMedia();

    await asOwner(() => service.delete(1));
    const firstMark = rows.get(1)!.requested_to_delete_at;
    await asOwner(() => service.delete(1));

    expect(rows.get(1)).toMatchObject({ requested_to_delete_at: firstMark, delete_tries: 0 });
    expect(rows.has(1)).toBe(true);
    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(repository.deleteTombstoneById).not.toHaveBeenCalled();
    expect(mockNotification.mock.calls.map(([payload]) => payload)).toEqual([
      { type: 'DELETE_MEDIA', user_id: USER_ID, entity_id: 1, read_at: null },
      { type: 'DELETE_MEDIA', user_id: USER_ID, entity_id: 1, read_at: null },
    ]);
    expect(notificationRows.size).toBe(1);
    expect(notificationRows.has('DELETE_MEDIA:1')).toBe(true);
    expect([...notificationRows.values()].some((payload) => (payload as { type?: string }).type === 'CREATE_UPDATE_MEDIA')).toBe(false);
  });

  it('AC-8/AC-10: public detail returns null for a tombstone before attempting to sign any asset', async () => {
    const service = buildMedia();
    repository.findOneByColumn.mockResolvedValue({
      id: 61,
      user_id: USER_ID,
      public_id: 'media-public-61',
      requested_to_delete_at: new Date('2026-12-03T00:00:00.000Z'),
      delete_tries: 2,
      blocked_at: null,
      is_active: true,
      completed_at: new Date('2026-12-02T00:00:00.000Z'),
      thumbnail: 'private/thumb.webp',
      url: 'private/media.webp',
      previews: ['private/frame.webp'],
      video_preview: 'private/preview.mp4',
      media_type: 'IMAGE',
      title: 'Private title',
      description: 'Private description',
      status: 'COMPLETED',
      user: { id: USER_ID, username: 'artist' },
    });

    const result = await service.getOneByPublicId('media-public-61');

    expect(result).toBeNull();
    expect(helpers.getAsset).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain('requested_to_delete_at');
    expect(JSON.stringify(result)).not.toContain('delete_tries');
  });

  it('AC-8: cached SEO metadata for a tombstone returns null before signing its og_image', async () => {
    helpers.cacheRemember.mockResolvedValue({
      title: 'Public title',
      description: 'Public description',
      seo_title: 'SEO title',
      seo_description: 'SEO description',
      thumbnail_path: 'private/cached-thumb.webp',
      canonical_path: '/artist/media/media-public-61',
      noindex: false,
    });
    repository.isTombstonedByPublicId.mockResolvedValue(true);

    const result = await buildMedia().getSeoMetadata('media-public-61');

    expect(result).toBeNull();
    expect(repository.isTombstonedByPublicId).toHaveBeenCalledWith('media-public-61');
    expect(helpers.getAsset).not.toHaveBeenCalled();
  });

  it('AC-11: uses the daily exclusive lock and carries excess candidates into a later bounded run', async () => {
    seed(...Array.from({ length: 101 }, (_, index) => row(index + 1)));
    const task = buildTask();

    await task.handleMediaDeleteCleanup();

    expect(mockCronRuns).toHaveBeenCalledWith('media-delete-cleanup', 86400, expect.any(Function));
    expect(repository.findDueDeletionCandidates).toHaveBeenNthCalledWith(1, 100);
    expect(rows.size).toBe(1);
    expect(rows.has(101)).toBe(true);

    await task.handleMediaDeleteCleanup();

    expect(repository.findDueDeletionCandidates).toHaveBeenNthCalledWith(2, 100);
    expect(rows.size).toBe(0);
  });

  it.each([
    ['deterministic processing job', MEDIA_QUEUE, `process-media-21`, JOB_PROCESS_MEDIA, { media: { id: 21 } }, 'active'],
    ['deterministic video processing job', MEDIA_VIDEO_QUEUE, `process-media-21`, JOB_PROCESS_MEDIA, { media: { id: 21 } }, 'waiting'],
    ...['waiting', 'active', 'delayed'].map((state) => [
      `payload-keyed cover job (${state})`,
      MEDIA_THUMBNAIL_QUEUE,
      `cover-random-${state}`,
      JOB_SET_VIDEO_THUMBNAIL,
      { media_id: 21 },
      state,
    ] as [string, string, string, string, unknown, string]),
  ])('AC-10/AC-11: skips the tombstone while a %s is still live', async (_label, queue, jobId, name, data, state) => {
    seed(row(21));
    const originalCursor = rows.get(21)!.delete_last_attempt_at;
    const job = { name: String(name), data, state: String(state) };
    if (String(jobId) === 'process-media-21') mockDeterministicJobs.set(`${String(queue)}:${String(jobId)}`, job);
    else mockQueueJobs.set(String(queue), [job]);

    await buildTask().handleMediaDeleteCleanup();

    expect(rows.has(21)).toBe(true);
    expect(rows.get(21)!.delete_tries).toBe(0);
    expect(rows.get(21)!.delete_last_attempt_at).not.toEqual(originalCursor);
    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(repository.deleteTombstoneById).not.toHaveBeenCalled();
  });

  it('AC-12/AC-13/AC-15: an incomplete S3 deletion retains the tombstone and the next run retries the same prefix before removing the row', async () => {
    seed(row(31));
    storage.deleteDirectory
      .mockImplementationOnce(async (prefix: string) => {
        effects.push(`storage-delete:${prefix}`);
        return false;
      })
      .mockImplementationOnce(async (prefix: string) => {
        effects.push(`storage-delete:${prefix}`);
        return true;
      });
    const task = buildTask();

    await task.handleMediaDeleteCleanup();

    expect(rows.get(31)).toMatchObject({ requested_to_delete_at: expect.any(Date), delete_tries: 1 });
    expect(repository.deleteTombstoneById).not.toHaveBeenCalled();
    expect(storage.deleteDirectory).toHaveBeenCalledTimes(1);
    expect(mockNotification).not.toHaveBeenCalled();
    expect(helpers.deleteCached).not.toHaveBeenCalled();

    await task.handleMediaDeleteCleanup();

    expect(storage.deleteDirectory.mock.calls).toEqual([
      ['users/owner-public-identifier/media/media-public-31'],
      ['users/owner-public-identifier/media/media-public-31'],
    ]);
    expect(rows.has(31)).toBe(false);
    expect(effects.map((entry) => entry.startsWith('storage-delete:') ? 'storage' : 'row')).toEqual(['storage', 'storage', 'row']);
    expect(helpers.deleteCached).toHaveBeenCalledTimes(1);
    expect(mockMetrics).toHaveBeenCalledTimes(1);
    expect(mockNotification).not.toHaveBeenCalled();
  });

  it('AC-13/AC-15: a DB-row failure after S3 success increments the failed attempt and retries safely', async () => {
    seed(row(41));
    repository.deleteTombstoneById
      .mockRejectedValueOnce(new Error('RAW_PROVIDER_MESSAGE users/secret/media/prefix'))
      .mockImplementationOnce(async (id: number) => {
        effects.push(`row-delete:${id}`);
        rows.delete(id);
        return true;
      });
    const task = buildTask();

    await task.handleMediaDeleteCleanup();

    expect(rows.get(41)).toMatchObject({ requested_to_delete_at: expect.any(Date), delete_tries: 1 });
    expect(storage.deleteDirectory).toHaveBeenCalledTimes(1);
    expect(helpers.deleteCached).not.toHaveBeenCalled();

    await task.handleMediaDeleteCleanup();

    expect(storage.deleteDirectory).toHaveBeenCalledTimes(2);
    expect(rows.has(41)).toBe(false);
    expect(helpers.deleteCached).toHaveBeenCalledTimes(1);
    expect(mockNotification).not.toHaveBeenCalled();
    const errors = cleanupLines().filter((line) => line.level === 'ERROR');
    expect(errors).toHaveLength(1);
    expect(findDeep(errors[0].entry, 'step')).toBe('delete-row');
    expect(findDeep(errors[0].entry, 'delete_tries')).toBe(1);
    expect(errors[0].text).not.toContain('RAW_PROVIDER_MESSAGE');
    expect(errors[0].text).not.toContain('users/secret/media/prefix');
  });

  it('AC-14/AC-18: only failure attempt three is critical; attempt four still retries and logs bounded pivots', async () => {
    seed(row(51));
    storage.deleteDirectory.mockImplementation(async (prefix: string) => {
      effects.push(`storage-delete:${prefix}`);
      return false;
    });
    const task = buildTask();

    await task.handleMediaDeleteCleanup();
    await task.handleMediaDeleteCleanup();
    expect(cleanupLines().filter((line) => line.level === 'CRITICAL')).toHaveLength(0);

    await task.handleMediaDeleteCleanup();
    expect(cleanupLines().filter((line) => line.level === 'CRITICAL')).toHaveLength(1);

    await task.handleMediaDeleteCleanup();

    const errors = cleanupLines().filter((line) => line.level === 'ERROR');
    const critical = cleanupLines().filter((line) => line.level === 'CRITICAL');
    expect(errors).toHaveLength(4);
    expect(critical).toHaveLength(1);
    expect(errors.map((line) => findDeep(line.entry, 'delete_tries'))).toEqual([1, 2, 3, 4]);
    for (const line of errors) {
      expect(findDeep(line.entry, 'operation')).toBe('media-delete-cleanup');
      expect(findDeep(line.entry, 'step')).toBe('storage-delete');
      expect(findDeep(line.entry, 'user_id')).toBe(USER_ID);
      expect(findDeep(line.entry, 'media_id')).toBe(51);
    }
    expect(findDeep(critical[0].entry, 'step')).toBe('delete-retry-threshold');
    expect(findDeep(critical[0].entry, 'operation')).toBe('media-delete-cleanup');
    expect(findDeep(critical[0].entry, 'user_id')).toBe(USER_ID);
    expect(findDeep(critical[0].entry, 'media_id')).toBe(51);
    expect(findDeep(critical[0].entry, 'delete_tries')).toBe(3);
    const emitted = cleanupLines().map((line) => line.text).join('\n');
    expect(emitted).not.toMatch(/users\/|https?:\/\/|TOKEN|RAW_PROVIDER_MESSAGE|secret\/media/);
    expect(rows.get(51)).toMatchObject({ delete_tries: 4, requested_to_delete_at: expect.any(Date) });
    expect(storage.deleteDirectory).toHaveBeenCalledTimes(4);
    expect(mockNotification).not.toHaveBeenCalled();
  });
});
