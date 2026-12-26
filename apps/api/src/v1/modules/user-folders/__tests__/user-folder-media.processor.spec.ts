import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { MAX_MEDIA_FOLDER_UPDATE } from '@repo/common-lib/constants/limits';
import { JOB_UPDATE_FOLDER_MEDIA, MEDIA_FOLDER_UPDATE_QUEUE } from '@repo/common-lib/constants/queues';
import type { MockInstance } from 'vitest';
import { logService } from '@repo/logging/config/logging';
import { consoleLogger, consoleRequestService } from 'src/common/testing/console-logger';
import { BatchMediaUpdatesService } from '../../batch-media-updates/batch-media-updates.service';
import { MediaService } from '../../media/media.service';
import { UserFolderMediaProcessor } from '../user-folder-media.processor';
import { UserFoldersService } from '../user-folders.service';
import { runHandler } from 'src/common/testing/message-job';
import { runViaAdapter } from 'src/common/testing/memory-messaging';

/**
 * The folder media job end to end: the real processor, `UserFoldersService`, `MediaService` and
 * `BatchMediaUpdatesService`. Only the DB repositories, the location resolver, the cache helpers,
 * the event emitter and `JobDispatcher` (the queue boundary) are mocked. It runs with no request in
 * the async store, and `requestService.user` throws if anything on the job path reads it.
 */

const USER_ID = 7;
const FOLDER_ID = 42;
const BATCH_ID = 900;
const CARRIER = { service: 'api', id: 'job-trace-1' };
const FOLDER = { id: FOLDER_ID, public_id: '3f0c7a52-6d0e-4c0e-9a55-0d6f6d1b2a11', name: 'SECRETFOLDER', is_root: false, user_id: USER_ID, folder_id: 1 };
const TITLE = 'SECRETTITLE Dusk over the bay';
const PLACE = {
  place_id: 'SECRETPLACEID-123',
  formatted: 'SECRETFORMATTED, Lisbon, Portugal',
  name: 'SECRETNAME',
  result_type: 'city',
  latitude: 38.71667,
  longitude: -9.13333,
  country: 'Portugal',
  country_code: 'pt',
};

type Row = {
  id: number;
  user_id: number;
  public_id: string;
  status: string;
  blocked_at: Date | null;
  requested_to_delete_at: Date | null;
};
const row = (id: number, over: Partial<Row> = {}): Row => ({
  id,
  user_id: USER_ID,
  public_id: `pub-${id}`,
  status: 'COMPLETED',
  blocked_at: null,
  requested_to_delete_at: null,
  ...over,
});

const folders = { getOwned: vi.fn(), getLiveMediaIds: vi.fn() };
const mediaRepository = {
  findManyByIds: vi.fn(),
  selectableCategoryIds: vi.fn(),
  updateFieldsByIds: vi.fn(),
  attach: vi.fn(),
};
const batchRepository = { findById: vi.fn(), setEndState: vi.fn(), create: vi.fn() };
const locations = { resolve: vi.fn() };
const helpers = { getAsset: vi.fn(), deleteCached: vi.fn() };
const events = { emit: vi.fn() };

let requestService: ReturnType<typeof consoleRequestService>;
let userReads = 0;
let notify: MockInstance;

const batchRow = (over: Record<string, unknown> = {}) => ({
  id: BATCH_ID,
  user_id: USER_ID,
  folder_id: FOLDER_ID,
  include_children: false,
  status: 'loading',
  count: 0,
  error_message: null,
  processed_at: null,
  ...over,
});

const build = () => {
  const mediaService = new MediaService(
    mediaRepository as never,
    {} as never,
    requestService,
    {} as never,
    helpers as never,
    events as never,
    locations as never,
    {} as never,
  );
  const batches = new BatchMediaUpdatesService(batchRepository as never);
  const service = new UserFoldersService(folders as never, mediaService, {} as never, requestService, batches);
  return new UserFolderMediaProcessor(service);
};

const run = (update: Record<string, unknown> = { is_active: false }, name: string = JOB_UPDATE_FOLDER_MEDIA) =>
  runHandler(build(), {
    id: 'job-1',
    name,
    queueName: MEDIA_FOLDER_UPDATE_QUEUE,
    data: { batch_id: BATCH_ID, update },
    attemptsMade: 0,
    opts: { attempts: 1 },
  } as never);

type Line = { level: string; text: string; entry: Record<string, unknown> };
let output: Line[] = [];

const find = (value: unknown, key: string): unknown => {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (key in record) return record[key];
  for (const child of Object.values(record)) {
    const hit = find(child, key);
    if (hit !== undefined) return hit;
  }
  return undefined;
};
const flow = () => output.filter((line) => find(line.entry, 'operation') === 'update-folder-media');
const lineWith = (message: string) => flow().filter((line) => line.text.includes(message));

const expectNoMediaWrite = () => {
  expect(mediaRepository.updateFieldsByIds).not.toHaveBeenCalled();
  expect(mediaRepository.attach).not.toHaveBeenCalled();
};

const notificationJob = { type: 'BATCH_MEDIA_UPDATE', user_id: USER_ID, entity_id: BATCH_ID, read_at: null };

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
      output.push({ level: method, text, entry });
    });
  }

  requestService = consoleRequestService();
  userReads = 0;
  Object.defineProperty(requestService, 'user', {
    configurable: true,
    get() {
      userReads += 1;
      throw new Error('requestService.user read on the job path');
    },
  });
  vi.spyOn(requestService, 'traceCarrier').mockReturnValue(CARRIER as never);

  batchRepository.findById.mockResolvedValue(batchRow());
  batchRepository.setEndState.mockResolvedValue(undefined);
  folders.getOwned.mockResolvedValue(FOLDER);
  folders.getLiveMediaIds.mockResolvedValue([1, 2, 3]);
  mediaRepository.findManyByIds.mockImplementation(async (ids: number[]) => ids.map((id) => row(id)));
  mediaRepository.selectableCategoryIds.mockImplementation(async (ids: number[]) => ids);
  mediaRepository.updateFieldsByIds.mockResolvedValue(undefined);
  mediaRepository.attach.mockResolvedValue(undefined);
  locations.resolve.mockResolvedValue({ id: 55 });
  helpers.deleteCached.mockResolvedValue(undefined);
  notify = vi.spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob').mockResolvedValue(undefined as never);
});

afterAll(() => vi.restoreAllMocks());

describe('UserFolderMediaProcessor: success', () => {
  it('AC-6: writes only live, owned, unblocked, idle media and counts blocked and busy as skipped', async () => {
    folders.getLiveMediaIds.mockResolvedValue([1, 2, 3, 4, 5, 6]);
    mediaRepository.findManyByIds.mockResolvedValue([
      row(1),
      row(2, { blocked_at: new Date() }),
      row(3, { status: 'UPLOADING' }),
      row(4, { status: 'GENERATING_METADATA' }),
      row(5, { requested_to_delete_at: new Date() }),
      row(6),
    ]);

    await expect(run({ is_active: false })).resolves.toEqual({ status: 'updated', count: 2 });

    expect(mediaRepository.updateFieldsByIds).toHaveBeenCalledTimes(1);
    expect(mediaRepository.updateFieldsByIds).toHaveBeenCalledWith([1, 6], USER_ID, { is_active: false });
    const [success] = lineWith('Folder media batch updated');
    expect(success.entry).toBeDefined();
    expect(find(success.entry, 'updated')).toBe(2);
    expect(find(success.entry, 'skipped_blocked')).toBe(1);
    expect(find(success.entry, 'skipped_busy')).toBe(2);
  });

  it('AC-6: resolves the scope from the batch row (owner, folder, include_children) and the root takes unfiled media', async () => {
    batchRepository.findById.mockResolvedValue(batchRow({ include_children: true }));
    folders.getOwned.mockResolvedValue({ ...FOLDER, is_root: true });

    await run();

    expect(batchRepository.findById).toHaveBeenCalledWith(BATCH_ID);
    expect(folders.getOwned).toHaveBeenCalledWith(USER_ID, { id: FOLDER_ID });
    expect(folders.getLiveMediaIds).toHaveBeenCalledWith(USER_ID, FOLDER_ID, { includeChildren: true, withUnfiled: true });
  });

  it('AC-6: a non-root folder without children does not take unfiled media', async () => {
    await run();

    expect(folders.getLiveMediaIds).toHaveBeenCalledWith(USER_ID, FOLDER_ID, { includeChildren: false, withUnfiled: false });
  });

  it('AC-7: runs with no request user: the owner comes from the batch row, requestService.user is never read', async () => {
    await expect(run()).resolves.toEqual({ status: 'updated', count: 3 });

    expect(userReads).toBe(0);
    expect(mediaRepository.updateFieldsByIds).toHaveBeenCalledWith([1, 2, 3], USER_ID, { is_active: false });
  });

  it('AC-10: sends the BATCH_MEDIA_UPDATE notification (entity_id = batch id) at start and at end, through the queue with the trace carrier', async () => {
    const order: string[] = [];
    notify.mockImplementation(async () => { order.push('notify'); });
    mediaRepository.updateFieldsByIds.mockImplementation(async () => { order.push('write'); });
    batchRepository.setEndState.mockImplementation(async () => { order.push('finish'); });

    await run();

    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenNthCalledWith(1, notificationJob, CARRIER);
    expect(notify).toHaveBeenNthCalledWith(2, notificationJob, CARRIER);
    expect(order).toEqual(['notify', 'write', 'finish', 'notify']);
  });

  it('AC-10: on success the batch row ends as success with the written count, error_message null and processed_at set', async () => {
    folders.getLiveMediaIds.mockResolvedValue([1, 2, 3]);
    mediaRepository.findManyByIds.mockResolvedValue([row(1), row(2, { status: 'UPDATING' }), row(3)]);

    await run();

    expect(batchRepository.setEndState).toHaveBeenCalledTimes(1);
    const [id, state] = batchRepository.setEndState.mock.calls[0];
    expect(id).toBe(BATCH_ID);
    expect(state).toEqual({ status: 'success', count: 2, error_message: null, processed_at: expect.any(Date) });
    expect(lineWith('Folder media batch ended').some((line) => line.level === 'log')).toBe(true);
  });

  it('AC-10: everything skipped still ends as success with count 0 and notifies at start and end', async () => {
    mediaRepository.findManyByIds.mockResolvedValue([row(1, { blocked_at: new Date() }), row(2, { status: 'UPLOADING' })]);
    folders.getLiveMediaIds.mockResolvedValue([1, 2]);

    await expect(run()).resolves.toEqual({ status: 'updated', count: 0 });

    expectNoMediaWrite();
    expect(batchRepository.setEndState.mock.calls[0][1]).toMatchObject({ status: 'success', count: 0, error_message: null });
    expect(notify).toHaveBeenCalledTimes(2);
  });
});

describe('UserFolderMediaProcessor: cap', () => {
  const overCap = Array.from({ length: MAX_MEDIA_FOLDER_UPDATE + 1 }, (_, index) => index + 1);

  it('AC-8: over the cap writes nothing, logs one warn, does not throw and ends the batch as error', async () => {
    folders.getLiveMediaIds.mockResolvedValue(overCap);

    await expect(run({ title: TITLE })).resolves.toEqual({ status: 'over-cap' });

    expectNoMediaWrite();
    expect(events.emit).not.toHaveBeenCalled();
    const warns = lineWith('Folder media batch over the limit');
    expect(warns).toHaveLength(1);
    expect(warns[0].level).toBe('warn');
    expect(find(warns[0].entry, 'step')).toBe('cap');
    expect(find(warns[0].entry, 'media_count')).toBe(MAX_MEDIA_FOLDER_UPDATE + 1);
    expect(find(warns[0].entry, 'limit')).toBe(MAX_MEDIA_FOLDER_UPDATE);
    expect(find(warns[0].entry, 'batch_id') ?? find(warns[0].entry, 'folder_id')).toBeDefined();

    expect(batchRepository.setEndState).toHaveBeenCalledWith(BATCH_ID, {
      status: 'error',
      count: 0,
      error_message: 'TOO_MANY_MEDIA',
      processed_at: expect.any(Date),
    });
  });

  it('logging: the over-cap ending is WARN (expected, user-caused), never ERROR or CRITICAL', async () => {
    folders.getLiveMediaIds.mockResolvedValue(overCap);

    await run();

    const ended = lineWith('Folder media batch ended with an error');
    expect(ended).toHaveLength(1);
    expect(find(ended[0].entry, 'level')).toBe('WARN');
    expect(flow().filter((line) => ['ERROR', 'CRITICAL'].includes(String(find(line.entry, 'level'))))).toEqual([]);
  });

  it('AC-8: exactly the cap is written; busy and blocked media do not count toward it', async () => {
    const ids = Array.from({ length: MAX_MEDIA_FOLDER_UPDATE + 2 }, (_, index) => index + 1);
    folders.getLiveMediaIds.mockResolvedValue(ids);
    mediaRepository.findManyByIds.mockResolvedValue(
      ids.map((id) => (id === 1 ? row(id, { blocked_at: new Date() }) : id === 2 ? row(id, { status: 'UPLOADING' }) : row(id))),
    );

    await expect(run()).resolves.toEqual({ status: 'updated', count: MAX_MEDIA_FOLDER_UPDATE });
    expect(mediaRepository.updateFieldsByIds.mock.calls[0][0]).toHaveLength(MAX_MEDIA_FOLDER_UPDATE);
  });

  it('AC-8 (amended): the over-cap notification is the start and end job (status read from the error row), nothing else', async () => {
    folders.getLiveMediaIds.mockResolvedValue(overCap);

    await run();

    expect(notify).toHaveBeenCalledTimes(2);
    for (const call of notify.mock.calls) expect(call).toEqual([notificationJob, CARRIER]);
  });
});

describe('UserFolderMediaProcessor: folder or batch gone', () => {
  it('AC-9: a folder deleted after enqueue logs one warn, writes nothing, does not throw and ends the batch as error', async () => {
    folders.getOwned.mockResolvedValue(null);

    await expect(run()).resolves.toEqual({ status: 'folder-missing' });

    expectNoMediaWrite();
    expect(folders.getLiveMediaIds).not.toHaveBeenCalled();
    const warns = lineWith('Folder media batch skipped: folder not found');
    expect(warns).toHaveLength(1);
    expect(warns[0].level).toBe('warn');
    expect(find(warns[0].entry, 'step')).toBe('resolve-folder');
    expect(batchRepository.setEndState).toHaveBeenCalledWith(BATCH_ID, {
      status: 'error',
      count: 0,
      error_message: 'FOLDER_NOT_FOUND',
      processed_at: expect.any(Date),
    });
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('FOLDER_NOT_FOUND: a batch whose folder_id was nulled (folder deleted, ON DELETE SET NULL) ends without any lookup or write', async () => {
    batchRepository.findById.mockResolvedValue(batchRow({ folder_id: null }));

    await expect(run()).resolves.toEqual({ status: 'folder-missing' });

    expect(folders.getOwned).not.toHaveBeenCalled();
    expectNoMediaWrite();
    expect(batchRepository.setEndState).toHaveBeenCalledWith(BATCH_ID, {
      status: 'error',
      count: 0,
      error_message: 'FOLDER_NOT_FOUND',
      processed_at: expect.any(Date),
    });
    // Only the end notification: the job never started work.
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(notificationJob, CARRIER);
  });

  it('NO_MEDIA: an empty scope (resolved in the job, not the request) ends the batch as error NO_MEDIA at WARN', async () => {
    folders.getLiveMediaIds.mockResolvedValue([]);

    await expect(run()).resolves.toEqual({ status: 'no-media' });

    expectNoMediaWrite();
    expect(batchRepository.setEndState.mock.calls[0][1]).toMatchObject({ status: 'error', count: 0, error_message: 'NO_MEDIA' });
    const ended = lineWith('Folder media batch ended with an error');
    expect(find(ended[0].entry, 'level')).toBe('WARN');
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('logging: the folder-missing ending is WARN, never ERROR or CRITICAL', async () => {
    folders.getOwned.mockResolvedValue(null);

    await run();

    const ended = lineWith('Folder media batch ended with an error');
    expect(ended).toHaveLength(1);
    expect(find(ended[0].entry, 'level')).toBe('WARN');
    expect(flow().filter((line) => ['ERROR', 'CRITICAL'].includes(String(find(line.entry, 'level'))))).toEqual([]);
  });

  it('AC-9: a batch row that is gone logs one warn, does nothing else and sends no notification', async () => {
    batchRepository.findById.mockResolvedValue(null);

    await expect(run()).resolves.toEqual({ status: 'batch-missing' });

    expectNoMediaWrite();
    expect(folders.getOwned).not.toHaveBeenCalled();
    expect(batchRepository.setEndState).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    const warns = lineWith('Folder media batch skipped: batch not found');
    expect(warns).toHaveLength(1);
    expect(warns[0].level).toBe('warn');
  });
});

describe('UserFolderMediaProcessor: a thrown write', () => {
  it('AC-14: resolves (no rethrow), the shared core logs one error line with step/ids/done/error_name, and the batch ends as error', async () => {
    const failure = new Error(`DB down while writing ${TITLE}`);
    failure.name = 'QueryFailedError';
    mediaRepository.attach.mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure);

    await expect(run({ category_ids: [10] })).resolves.toEqual({ status: 'failed' });

    const errors = lineWith('Batch media update failed');
    expect(errors).toHaveLength(1);
    expect(errors[0].level).toBe('error');
    expect(find(errors[0].entry, 'step')).toBe('replace-categories');
    expect(find(errors[0].entry, 'user_id')).toBe(USER_ID);
    expect(find(errors[0].entry, 'folder_id')).toBe(FOLDER_ID);
    expect(find(errors[0].entry, 'done')).toBe(1);
    expect(find(errors[0].entry, 'error_name')).toBe('QueryFailedError');

    expect(batchRepository.setEndState).toHaveBeenCalledWith(BATCH_ID, {
      status: 'error',
      count: 0,
      error_message: 'UPDATE_FAILED',
      processed_at: expect.any(Date),
    });
  });

  it('AC-14 (amended): a thrown write sends the start and end notification jobs and no other', async () => {
    mediaRepository.updateFieldsByIds.mockRejectedValue(new Error('boom'));

    await expect(run()).resolves.toEqual({ status: 'failed' });

    expect(notify).toHaveBeenCalledTimes(2);
    for (const call of notify.mock.calls) expect(call).toEqual([notificationJob, CARRIER]);
  });

  it('AC-14: a failure to record the end state is logged and does not replace the write error', async () => {
    mediaRepository.updateFieldsByIds.mockRejectedValue(new Error('boom'));
    batchRepository.setEndState.mockRejectedValue(new Error('db gone'));

    await expect(run()).resolves.toEqual({ status: 'failed' });

    const errors = lineWith('Folder media batch end not recorded');
    expect(errors).toHaveLength(1);
    expect(find(errors[0].entry, 'level')).toBe('CRITICAL');
    expect(find(errors[0].entry, 'step')).toBe('finish');
    expect(find(errors[0].entry, 'error_name')).toBe('Error');
    // The end notification is not sent for a batch whose end was not recorded.
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('logging: a failed finish write after a success is also critical, and no success line follows', async () => {
    batchRepository.setEndState.mockRejectedValue(new Error('db gone'));

    await expect(run()).resolves.toEqual({ status: 'updated', count: 3 });

    const lines = lineWith('Folder media batch end not recorded');
    expect(lines).toHaveLength(1);
    expect(find(lines[0].entry, 'level')).toBe('CRITICAL');
    expect(lineWith('Folder media batch ended')).toHaveLength(0);
  });

  it('logging: a thrown write ends with an ERROR line (not warn)', async () => {
    mediaRepository.updateFieldsByIds.mockRejectedValue(new Error('boom'));

    await run();

    const ended = lineWith('Folder media batch ended with an error');
    expect(ended).toHaveLength(1);
    expect(find(ended[0].entry, 'level')).toBe('ERROR');
  });

  it('rejects an unknown job name', async () => {
    await expect(run({ is_active: true }, 'not-a-job')).rejects.toThrow('Job name "not-a-job" not recognized');
    expect(batchRepository.findById).not.toHaveBeenCalled();
  });
});

describe('UserFolderMediaProcessor: logging (AC-15)', () => {
  const secrets = /SECRET/;

  it('AC-15: success, cap, folder-missing and thrown paths log no title, place, folder name or error message', async () => {
    const update = { title: TITLE, location: PLACE, category_ids: [10], is_active: true };

    await run(update);

    folders.getLiveMediaIds.mockResolvedValue(Array.from({ length: MAX_MEDIA_FOLDER_UPDATE + 1 }, (_, i) => i + 1));
    await run(update);

    folders.getOwned.mockResolvedValueOnce(null);
    await run(update);

    folders.getLiveMediaIds.mockResolvedValue([1, 2]);
    mediaRepository.attach.mockRejectedValueOnce(new Error(`constraint failed for ${TITLE}`));
    await expect(run(update)).resolves.toEqual({ status: 'failed' });

    expect(flow().length).toBeGreaterThan(0);
    for (const line of output) expect(line.text).not.toMatch(secrets);
  });

  it('AC-15: error_message on the batch row is the UPDATE_FAILED code, never the thrown message', async () => {
    mediaRepository.updateFieldsByIds.mockRejectedValue(new Error(`write failed: ${TITLE}`));

    await expect(run({ title: TITLE })).resolves.toEqual({ status: 'failed' });

    const [, state] = batchRepository.setEndState.mock.calls[0];
    expect(state.error_message).toBe('UPDATE_FAILED');
    expect(state.error_message).not.toMatch(secrets);
  });

  it('AC-14/AC-15: an unresolvable place fails the job before any write and logs no title, address or coordinates', async () => {
    locations.resolve.mockRejectedValue(new Error('geocoder down'));

    await expect(run({ title: TITLE, location: PLACE })).resolves.toEqual({ status: 'failed' });

    expectNoMediaWrite();
    const all = output.map((line) => line.text).join('\n');
    expect(all).not.toContain('SECRETTITLE');
    expect(all).not.toContain('SECRETFORMATTED');
    expect(all).not.toContain('SECRETNAME');
    expect(all).not.toContain('38.71667');
    expect(batchRepository.setEndState.mock.calls[0][1]).toMatchObject({
      status: 'error',
      error_message: 'UPDATE_FAILED',
    });
  });

  it('AC-15: a failed job resolves { status: "failed" }, so the wrapper logs "Job completed" and never a failure line with the job data', async () => {
    // The job wrapper's queue / failed-job loggers print to the console too, so every line is read.
    vi.spyOn(logService, 'api').mockImplementation((cfg = {}) => consoleLogger(cfg));
    mediaRepository.attach.mockRejectedValueOnce(new Error(`constraint failed for ${TITLE}`));
    const update = { title: TITLE, location: PLACE, category_ids: [10], is_active: true };

    const outcome = await runViaAdapter(build(), JOB_UPDATE_FOLDER_MEDIA, { batch_id: BATCH_ID, update });
    expect(outcome).toMatchObject({ state: 'completed', result: { status: 'failed' } });

    const texts = output.map((line) => line.text);
    expect(texts.some((text) => text.includes('Job started'))).toBe(true);
    expect(texts.some((text) => text.includes('Job completed'))).toBe(true);
    expect(texts.some((text) => /Job (attempt )?failed/.test(text))).toBe(false);
    for (const text of texts) expect(text).not.toMatch(/SECRET|38\.71667|-9\.13333/);
  });

  it('AC-15 / redactJobData: even a permanent-failure line for this job carries the update key names, never their values', async () => {
    vi.spyOn(logService, 'api').mockImplementation((cfg = {}) => consoleLogger(cfg));
    // The adapter writes the permanent-failure line when the handler throws on the last attempt.
    const processor = build();
    (processor.handlers as Record<string, unknown>)[JOB_UPDATE_FOLDER_MEDIA] = async () => {
      throw new Error('boom');
    };

    const outcome = await runViaAdapter(processor, JOB_UPDATE_FOLDER_MEDIA, {
      batch_id: BATCH_ID,
      update: { title: TITLE, location: PLACE },
    });
    expect(outcome.state).toBe('failed');

    const failed = output.filter((line) => line.text.includes('Job failed permanently'));
    expect(failed).toHaveLength(1);
    expect(find(failed[0].entry, 'data')).toEqual({ batch_id: BATCH_ID, update: { title: '[redacted]', location: '[redacted]' } });
    for (const line of output) expect(line.text).not.toMatch(/SECRET|38\.71667|-9\.13333/);
  });

  it('AC-15: the success line carries field key names and counts, not values', async () => {
    await run({ title: TITLE, is_active: true });

    const [success] = lineWith('Folder media batch updated');
    expect(find(success.entry, 'fields')).toEqual(['title', 'is_active']);
  });
});
