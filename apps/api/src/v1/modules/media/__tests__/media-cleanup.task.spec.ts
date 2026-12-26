vi.mock('src/common/utils/cron-lock', async () => ({
  CRON_LOCK_TTL: { hourly: 1, daily: 86400 },
  runCronExclusive: async (_name: string, _ttl: number, job: () => Promise<void>) => {
    cronCalls.push({ name: _name, ttl: _ttl });
    await job();
    return true;
  },
}));

// The task gets fakes below; stubbing these keeps their import graph (Stripe needs a key at load) out.
vi.mock('../media.repository', () => ({ MediaRepository: class {} }));
vi.mock('../media.service', () => ({ MediaService: class {} }));

/** Job states by job id; anything absent has no job at all. */
const jobStates = new Map<string, string>();
const cronCalls: { name: string; ttl: number }[] = [];
const nightlyJobs = new Map<string, { id: string; name: string; data: unknown; state: string }[]>();

/** The inspector port the cleanup reads through; the states are the ones the port reports. */
const inspector = {
  getJob: async (_queue: { name: string }, id: string) =>
    jobStates.has(id) ? { id, name: 'job', state: jobStates.get(id) } : null,
  listJobs: async (queue: { name: string }, states: string | string[]) =>
    (nightlyJobs.get(queue.name) ?? [])
      .filter((job) => [states].flat().includes(job.state))
      .map((job) => ({ id: job.id, name: job.name, state: job.state, payload: job.data })),
};

import { Query } from '@repo/database/facades';
import { MediaRepository as DatabaseMediaRepository } from '@repo/database/repositories/media';
import { JOB_PROCESS_MEDIA, JOB_SET_VIDEO_THUMBNAIL, MEDIA_QUEUE, MEDIA_THUMBNAIL_QUEUE } from '@repo/common-lib/constants/queues';
import { StorageService } from '@repo/backend-lib/services/storage-service';
import type { RequestService } from 'src/common/services/request.service';
import type { Media } from '@repo/common-lib/types/media';
import { MediaCleanupTask } from '../media-cleanup.task';
import type { MediaRepository } from '../media.repository';
import type { MediaService } from '../media.service';

type StaleMedia = Pick<Media, 'id' | 'user_id' | 'public_id'>;

/** Records which media reached the service delete (the lint setup here cannot type `vi.fn`). */
const createTask = (candidates: StaleMedia[], stillStale = true) => {
  const deleteCalls: number[] = [];
  const repository = { findStaleProcessing: async () => candidates };
  const service = {
    deleteStaleProcessing: async (media: StaleMedia) => {
      deleteCalls.push(media.id);
      return stillStale;
    },
  };
  const scoped = { info: () => undefined, error: () => undefined };
  const requestService = { log: () => scoped };

  const task = new MediaCleanupTask(
    repository as unknown as MediaRepository,
    service as unknown as MediaService,
    requestService as unknown as RequestService,
    inspector as never,
  );
  return { task, deleteCalls };
};

const media = (id: number): StaleMedia => ({ id, user_id: 2, public_id: `public-${id}` });

describe('MediaCleanupTask', () => {
  beforeEach(() => {
    jobStates.clear();
    nightlyJobs.clear();
    cronCalls.length = 0;
  });
  afterEach(() => vi.restoreAllMocks());

  it('removes stale media that no queue is working on', async () => {
    const { task, deleteCalls } = createTask([media(1), media(2)]);

    await task.handleStaleMediaCleanup();

    expect(deleteCalls).toEqual([1, 2]);
  });

  it.each(['waiting', 'active', 'delayed'])(
    'keeps a media whose job is still %s',
    async (state: string) => {
      jobStates.set('process-media-1', state);
      const { task, deleteCalls } = createTask([media(1), media(2)]);

      await task.handleStaleMediaCleanup();

      expect(deleteCalls).toEqual([2]);
    },
  );

  it('keeps a media with a live job in any media queue, not only the upload one', async () => {
    jobStates.set('update-media-1', 'active');
    jobStates.set('generate-media-metadata-2', 'waiting');
    const { task, deleteCalls } = createTask([media(1), media(2)]);

    await task.handleStaleMediaCleanup();

    expect(deleteCalls).toEqual([]);
  });

  it('treats a settled job as gone', async () => {
    jobStates.set('process-media-1', 'failed');
    jobStates.set('process-media-2', 'completed');
    const { task, deleteCalls } = createTask([media(1), media(2)]);

    await task.handleStaleMediaCleanup();

    expect(deleteCalls).toEqual([1, 2]);
  });

  it('AC-11: uses the daily exclusive lock and picks up the remainder after the bounded batch', async () => {
    const pending = Array.from({ length: 101 }, (_, index) => ({
      id: index + 1,
      user_id: 2,
      public_id: `media-${index + 1}`,
      user_public_id: 'owner',
      delete_tries: 0,
    }));
    const pickedCounts: number[] = [];
    const deleteCalls: number[] = [];
    const repository = {
      findDueDeletionCandidates: vi.fn(async (limit: number) => {
        const batch = pending.slice(0, limit);
        pickedCounts.push(batch.length);
        return batch;
      }),
    };
    const service = {
      hardDeleteTombstone: vi.fn(async (candidate: { id: number }) => {
        deleteCalls.push(candidate.id);
        pending.splice(pending.findIndex((item) => item.id === candidate.id), 1);
        return 'deleted' as const;
      }),
    };
    const scoped = { info: vi.fn(), success: vi.fn(), error: vi.fn(), critical: vi.fn() };
    const task = new MediaCleanupTask(
      repository as never,
      service as never,
      { log: () => scoped } as unknown as RequestService,
      inspector as never,
    );

    await task.handleMediaDeleteCleanup();
    await task.handleMediaDeleteCleanup();

    expect(cronCalls).toEqual([
      { name: 'media-delete-cleanup', ttl: 86400 },
      { name: 'media-delete-cleanup', ttl: 86400 },
    ]);
    expect(repository.findDueDeletionCandidates).toHaveBeenNthCalledWith(1, 100);
    expect(repository.findDueDeletionCandidates).toHaveBeenNthCalledWith(2, 100);
    expect(pickedCounts).toEqual([100, 1]);
    expect(deleteCalls).toHaveLength(101);
    expect(pending).toHaveLength(0);
  });

  it.each([
    ['deterministic upload job', MEDIA_QUEUE, 'process-media-11', JOB_PROCESS_MEDIA, { media: { id: 11 } }],
    ['payload-keyed cover job', MEDIA_THUMBNAIL_QUEUE, 'cover-random-id', JOB_SET_VIDEO_THUMBNAIL, { media_id: 12 }],
  ])('AC-10/AC-11: leaves the candidate eligible but skips deletion while a %s is live', async (_label, queue, id, name, data) => {
    const candidates = [
      { id: 11, user_id: 2, public_id: 'media-11', user_public_id: 'owner', delete_tries: 0 },
      { id: 12, user_id: 2, public_id: 'media-12', user_public_id: 'owner', delete_tries: 0 },
    ];
    const repository = { findDueDeletionCandidates: vi.fn().mockResolvedValue(candidates) };
    const service = { hardDeleteTombstone: vi.fn().mockResolvedValue('deleted') };
    const scoped = { info: vi.fn(), success: vi.fn(), error: vi.fn(), critical: vi.fn() };
    if (String(queue) === MEDIA_QUEUE) {
      jobStates.set(String(id), 'active');
    } else {
      nightlyJobs.set(String(queue), [{ id: String(id), name: String(name), data, state: 'active' }]);
    }
    const task = new MediaCleanupTask(
      repository as never,
      service as never,
      { log: () => scoped } as unknown as RequestService,
      inspector as never,
    );

    await task.handleMediaDeleteCleanup();

    expect(repository.findDueDeletionCandidates).toHaveBeenCalledWith(100);
    expect(service.hardDeleteTombstone).toHaveBeenCalledTimes(1);
    expect(service.hardDeleteTombstone).toHaveBeenCalledWith(
      expect.objectContaining({ id: String(queue) === MEDIA_QUEUE ? 12 : 11 }),
    );
  });

  const createFairCleanup = async ({ keepLiveJobs }: { keepLiveJobs: boolean }) => {
    type CursorRow = {
      id: number;
      user_id: number;
      public_id: string;
      user_public_id: string;
      delete_tries: number;
      last_attempt: number;
    };
    const rows = new Map<number, CursorRow>();
    for (let id = 1; id <= 101; id++) {
      rows.set(id, {
        id,
        user_id: 7,
        public_id: `media-${id}`,
        user_public_id: 'owner',
        delete_tries: 0,
        last_attempt: 0,
      });
    }
    let clock = 0;
    const sql: string[] = [];
    const raw = vi.spyOn(Query, 'raw');
    raw.mockImplementation(async (statement: string, params?: unknown[]) => {
      const query = String(statement);
      sql.push(query);
      if (query.includes('ORDER BY m.delete_last_attempt_at ASC, m.id ASC')) {
        const limit = Number(params?.[0]);
        const candidates = [...rows.values()]
          .sort((left, right) => left.last_attempt - right.last_attempt || left.id - right.id)
          .slice(0, limit)
          .map(({ id, user_id, public_id, user_public_id, delete_tries }) => ({
            id,
            user_id,
            public_id,
            user_public_id,
            delete_tries,
          }));
        return { rows: candidates } as never;
      }
      const id = Number(params?.[0]);
      const row = rows.get(id);
      if (query.includes('SET delete_last_attempt_at = NOW()')) {
        if (!row) return { rows: [] } as never;
        row.last_attempt = ++clock;
        return { rows: [{ id }] } as never;
      }
      if (query.includes('SET delete_tries = delete_tries + 1')) {
        if (!row) return { rows: [] } as never;
        row.delete_tries += 1;
        row.last_attempt = ++clock;
        return { rows: [{ delete_tries: row.delete_tries }] } as never;
      }
      if (query.includes('DELETE FROM media')) {
        if (!row) return { rows: [] } as never;
        rows.delete(id);
        return { rows: [{ id }] } as never;
      }
      throw new Error(`Unexpected cleanup SQL: ${query}`);
    });

    if (keepLiveJobs) {
      nightlyJobs.set(MEDIA_THUMBNAIL_QUEUE, Array.from({ length: 100 }, (_, index) => ({
        id: `cover-random-${index + 1}`,
        name: JOB_SET_VIDEO_THUMBNAIL,
        data: { media_id: index + 1 },
        state: 'active',
      })));
    }

    const logger = { info: vi.fn(), success: vi.fn(), error: vi.fn(), critical: vi.fn() };
    const storage = {
      deleteDirectory: vi.fn(async (prefix: string) => {
        const mediaId = Number(/media-(\d+)$/.exec(prefix)?.[1]);
        return keepLiveJobs || mediaId === 101;
      }),
    };
    const actual = (await vi.importActual<any>('../media.service')) as typeof import('../media.service');
    const service = new actual.MediaService(
      new DatabaseMediaRepository() as never,
      {} as never,
      { log: () => logger, traceCarrier: () => ({ id: () => 'rotation-trace' }) } as never,
      storage as unknown as StorageService,
      { deleteCached: vi.fn().mockResolvedValue(undefined) } as never,
      { emit: vi.fn() } as never,
      {} as never,
      { deleteMediaOriginals: vi.fn().mockResolvedValue(true) } as never,
    );
    const task = new MediaCleanupTask(
      new DatabaseMediaRepository() as never,
      service,
      { log: () => logger } as unknown as RequestService,
      inspector as never,
    );
    return { rows, sql, storage, task, logger };
  };

  it('AC-11/AC-13: fair rotation lets a later tombstone progress when the first hundred candidates repeatedly fail S3', async () => {
    const { rows, sql, storage, task } = await createFairCleanup({ keepLiveJobs: false });

    await task.handleMediaDeleteCleanup();
    expect(rows.get(1)).toMatchObject({ delete_tries: 1 });
    expect(rows.get(100)).toMatchObject({ delete_tries: 1 });
    expect(rows.get(101)).toMatchObject({ delete_tries: 0 });
    expect(storage.deleteDirectory).toHaveBeenCalledTimes(100);

    await task.handleMediaDeleteCleanup();

    expect(rows.has(101)).toBe(false);
    expect(rows.get(1)).toMatchObject({ delete_tries: 2 });
    expect(rows.get(99)).toMatchObject({ delete_tries: 2 });
    expect(storage.deleteDirectory).toHaveBeenCalledTimes(200);
    expect(sql.filter((statement) => statement.includes('ORDER BY m.delete_last_attempt_at ASC, m.id ASC'))).toHaveLength(2);
  });

  it('AC-11/AC-13: fair rotation lets a later tombstone progress when the first hundred candidates are live-job skipped', async () => {
    const { rows, sql, storage, task } = await createFairCleanup({ keepLiveJobs: true });

    await task.handleMediaDeleteCleanup();

    expect(rows.get(1)).toMatchObject({ delete_tries: 0 });
    expect(rows.get(100)).toMatchObject({ delete_tries: 0 });
    expect(rows.get(101)).toMatchObject({ delete_tries: 0 });
    expect(storage.deleteDirectory).not.toHaveBeenCalled();
    expect(sql.filter((statement) => statement.includes('SET delete_last_attempt_at = NOW()'))).toHaveLength(100);

    await task.handleMediaDeleteCleanup();

    expect(rows.has(101)).toBe(false);
    expect(rows.get(1)).toMatchObject({ delete_tries: 0 });
    expect(rows.get(99)).toMatchObject({ delete_tries: 0 });
    expect(storage.deleteDirectory).toHaveBeenCalledTimes(1);
    expect(storage.deleteDirectory.mock.calls[0][0]).toBe('users/owner/media/media-101');
    expect(sql.filter((statement) => statement.includes('SET delete_last_attempt_at = NOW()'))).toHaveLength(199);
  });

  it('AC-14: overlapping cleanup runs use one atomic counter transition and emit the third-attempt critical once', async () => {
    const actual = (await vi.importActual<any>('../media.service')) as typeof import('../media.service');
    const databaseRepository = new DatabaseMediaRepository();
    let failedAttempts = 2;
    const sql: string[] = [];
    vi.spyOn(Query, 'raw').mockImplementation(async (query: string) => {
      sql.push(String(query));
      failedAttempts += 1;
      return { rows: [{ delete_tries: failedAttempts }] } as never;
    });

    const logger = {
      info: vi.fn(),
      success: vi.fn(),
      error: vi.fn(),
      critical: vi.fn(),
    };
    const requestService = {
      log: () => logger,
      traceCarrier: () => ({ id: () => 'cleanup-trace' }),
    };
    const service = new actual.MediaService(
      databaseRepository as never,
      {} as never,
      requestService as never,
      { deleteDirectory: vi.fn().mockResolvedValue(false) } as never,
      { deleteCached: vi.fn() } as never,
      { emit: vi.fn() } as never,
      {} as never,
      { deleteMediaOriginals: vi.fn().mockResolvedValue(true) } as never,
    );
    const candidate = {
      id: 77,
      user_id: 7,
      user_public_id: 'owner',
      public_id: 'media-77',
      delete_tries: 2,
    };
    const taskRepository = { findDueDeletionCandidates: vi.fn().mockResolvedValue([candidate]) };
    const task = new MediaCleanupTask(
      taskRepository as never,
      service,
      requestService as unknown as RequestService,
      inspector as never,
    );

    // The lock mock deliberately allows both callbacks to run, modeling its fail-open path.
    await Promise.all([
      task.handleMediaDeleteCleanup(),
      task.handleMediaDeleteCleanup(),
    ]);

    expect(taskRepository.findDueDeletionCandidates).toHaveBeenCalledTimes(2);
    expect(sql).toHaveLength(2);
    for (const statement of sql) {
      expect(statement).toMatch(/SET delete_tries = delete_tries \+ 1/);
      expect(statement).toMatch(/WHERE id = \$1 AND requested_to_delete_at IS NOT NULL/);
      expect(statement).toContain('RETURNING delete_tries');
    }
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error.mock.calls.map(([, context]) => context.delete_tries).sort()).toEqual([3, 4]);
    expect(logger.critical).toHaveBeenCalledTimes(1);
    expect(logger.critical).toHaveBeenCalledWith(
      'Media delete retry threshold reached',
      expect.objectContaining({ step: 'delete-retry-threshold', user_id: 7, media_id: 77, delete_tries: 3 }),
    );
  });
});
