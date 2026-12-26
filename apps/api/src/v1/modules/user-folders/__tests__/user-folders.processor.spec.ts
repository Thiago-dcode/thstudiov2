import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { logService } from '@repo/logging/config/logging';
import { JOB_DELETE_USER_FOLDER, USER_FOLDERS_QUEUE } from '@repo/common-lib/constants/queues';
import type { MockInstance } from 'vitest';
import { consoleLogger, consoleRequestService } from 'src/common/testing/console-logger';
import { BatchMediaUpdatesService } from '../../batch-media-updates/batch-media-updates.service';
import { UserFoldersProcessor } from '../user-folders.processor';
import { UserFoldersService } from '../user-folders.service';
import { runHandler } from 'src/common/testing/message-job';
import { runViaAdapter } from 'src/common/testing/memory-messaging';

/**
 * The delete processor contract after round 3: it hands `{ batch_id, user_public_id }` to
 * `removeFolderInJob` and resolves with its result on every outcome, so BullMQ never retries an
 * outcome and never writes its permanent-failure line. The batch row records the outcome.
 */

const BATCH_ID = 610;
const DATA = { batch_id: BATCH_ID, user_public_id: 'user-public-uuid' };
const LOADING = { id: BATCH_ID, user_id: 7, folder_id: 10, folder_name: 'SECRETFOLDER', action: 'DELETE', include_children: true, status: 'loading', count: 0 };

const repository = {
  getSubtreeMediaIds: vi.fn(),
  markSnapshotMediaForDeletion: vi.fn(),
  deleteIfEmpty: vi.fn(),
  getOwned: vi.fn(),
};
const mediaService = { announceDeletionMarks: vi.fn(), deleteManyForOwner: vi.fn(), invalidateDuplicateCache: vi.fn() };
const batchRepository = { findById: vi.fn(), setEndState: vi.fn() };
const requestService = consoleRequestService();
let notify: MockInstance;

type Line = { level: string; text: string; entry: Record<string, unknown> };
let output: Line[] = [];

const at = (level: string) => output.filter((line) => line.level === level);

const build = () =>
  new UserFoldersProcessor(
    new UserFoldersService(repository as never, mediaService as never, {} as never, requestService, new BatchMediaUpdatesService(batchRepository as never)),
  );
const run = ({ attemptsMade = 2, name = JOB_DELETE_USER_FOLDER as string } = {}) =>
  runHandler(build(), { id: 'job-1', name, queueName: USER_FOLDERS_QUEUE, data: DATA, attemptsMade, opts: { attempts: 3 } } as never);

beforeEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  output = [];
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      const text = args.map(String).join(' ');
      let entry: Record<string, unknown> = {};
      try {
        entry = JSON.parse(text);
      } catch {
        /* not a log line */
      }
      output.push({ level: String(entry.level ?? ''), text, entry });
    });
  }
  // The job wrapper's queue and failed-job loggers print too, so every line is read.
  vi.spyOn(logService, 'api').mockImplementation((cfg = {}) => consoleLogger(cfg));
  notify = vi.spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob').mockResolvedValue(undefined as never);
  batchRepository.findById.mockResolvedValue({ ...LOADING });
  batchRepository.setEndState.mockResolvedValue(undefined);
  repository.getSubtreeMediaIds.mockResolvedValue([91001, 91002]);
  repository.markSnapshotMediaForDeletion.mockImplementation(async (_userId: number, _folderId: number, ids: number[]) =>
    ids.map((id) => ({ id, user_id: 7, public_id: `media-${id}`, requested_to_delete_at: new Date(), newly_marked: true })),
  );
  repository.getOwned.mockResolvedValue({ id: 10 });
  repository.deleteIfEmpty.mockResolvedValue(true);
  mediaService.announceDeletionMarks.mockResolvedValue(undefined);
});

afterAll(() => vi.restoreAllMocks());

const ended = () => batchRepository.setEndState.mock.calls.map(([, state]) => state.error_message ?? state.status);

describe('UserFoldersProcessor (delete job, round 3)', () => {
  it.each([
    ['success', () => undefined, { status: 'deleted', count: 2 }, 'success'],
    ['incomplete (live media kept the folder)', () => repository.deleteIfEmpty.mockResolvedValue(false), { status: 'incomplete', count: 2 }, 'DELETE_INCOMPLETE'],
    ['a thrown mark', () => repository.markSnapshotMediaForDeletion.mockRejectedValue(new TypeError('SECRETPATH')), { status: 'failed' }, 'DELETE_FAILED'],
    ['a thrown snapshot', () => repository.getSubtreeMediaIds.mockRejectedValue(new TypeError('SECRETPATH')), { status: 'failed' }, 'DELETE_FAILED'],
    ['folder_id nulled', () => batchRepository.findById.mockResolvedValue({ ...LOADING, folder_id: null }), { status: 'folder-missing' }, 'FOLDER_NOT_FOUND'],
  ])('on the final attempt, %s resolves (no rethrow) and ends the batch with its code', async (_label, arrange, result, code) => {
    arrange();

    // Through the real consumer: the adapter writes the lifecycle lines around the handler.
    const outcome = await runViaAdapter(build(), JOB_DELETE_USER_FOLDER, DATA, { attempts: 3 });

    expect(outcome).toMatchObject({ state: 'completed', result });
    expect(ended()).toEqual([code]);
    expect(output.some((line) => line.text.includes('Job completed'))).toBe(true);
    expect(output.some((line) => /Job (attempt )?failed/.test(line.text))).toBe(false);
  });

  it('the job data is { batch_id, user_public_id }: the payload carries no snapshot, folder id or folder name', async () => {
    await run();

    expect(batchRepository.findById).toHaveBeenCalledWith(BATCH_ID);
    expect(repository.getSubtreeMediaIds).toHaveBeenCalledWith(7, 10);
    expect(mediaService.announceDeletionMarks).toHaveBeenCalledWith(
      { id: 7, public_id: 'user-public-uuid' },
      expect.any(Array),
      'folder',
      { notify: false },
    );
  });

  it.each(['success', 'error'])('skips a batch that is already %s: no snapshot, no write, no notification', async (status) => {
    batchRepository.findById.mockResolvedValue({ ...LOADING, status });

    await expect(run()).resolves.toEqual({ status: 'already-ended' });

    expect(repository.getSubtreeMediaIds).not.toHaveBeenCalled();
    expect(repository.markSnapshotMediaForDeletion).not.toHaveBeenCalled();
    expect(batchRepository.setEndState).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(at('WARN').some((line) => line.text.includes('already ended'))).toBe(true);
  });

  it('a missing batch row is a warn and a no-op', async () => {
    batchRepository.findById.mockResolvedValue(null);

    await expect(run()).resolves.toEqual({ status: 'batch-missing' });
    expect(repository.getSubtreeMediaIds).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('a failed batch lookup is logged at ERROR and resolves failed (the row stays loading until the stale cut-off)', async () => {
    batchRepository.findById.mockRejectedValue(new Error('db down'));

    await expect(run()).resolves.toEqual({ status: 'failed' });
    expect(at('ERROR').some((line) => line.text.includes('batch lookup failed'))).toBe(true);
    expect(repository.getSubtreeMediaIds).not.toHaveBeenCalled();
  });

  it('no line of any outcome carries the folder name, the user public id or a thrown message', async () => {
    repository.markSnapshotMediaForDeletion.mockRejectedValue(new TypeError('SECRETPATH'));
    await run();
    repository.markSnapshotMediaForDeletion.mockResolvedValue([]);
    repository.deleteIfEmpty.mockResolvedValue(false);
    await run();

    for (const line of output) {
      expect(line.text).not.toContain('SECRETPATH');
      expect(line.text).not.toContain('SECRETFOLDER');
      expect(line.text).not.toContain(DATA.user_public_id);
    }
    expect(at('CRITICAL')).toHaveLength(0);
  });

  it('an unknown job name throws', async () => {
    await expect(run({ name: 'something-else' })).rejects.toThrow('something-else');
    expect(batchRepository.findById).not.toHaveBeenCalled();
  });
});
