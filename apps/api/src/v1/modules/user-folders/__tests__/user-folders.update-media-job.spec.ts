import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { consoleLogger } from 'src/common/testing/console-logger';
import { UserFoldersService } from '../user-folders.service';

const USER_ID = 7;
const FOLDER_ID = 42;
const BATCH_ID = 99;
const UPDATE = { title: 'SECRETTITLE Dusk over the bay', location: { formatted: 'SECRETFORMATTED, Lisbon' } };

const folders = { getOwned: vi.fn(), getLiveMediaIds: vi.fn() };
const mediaService = { updateManyInFolder: vi.fn(), batchUpdateFields: vi.fn() };
const batches = { create: vi.fn(), findById: vi.fn(), finish: vi.fn() };
// Only the request-side test may read the user: the job path must never do it.
let userReadAllowed = false;
const requestService = {
  get user() {
    if (!userReadAllowed) throw new Error('requestService.user read on the job path');
    return { id: USER_ID };
  },
  log: (channel: string, { operation }: { operation?: string } = {}) =>
    consoleLogger({ defaultOptions: (operation ? { channel, operation } : { channel }) as never }),
  traceCarrier: () => ({ trace_id: 'trace-1' }),
};

const build = () =>
  new UserFoldersService(folders as never, mediaService as never, {} as never, requestService as never, batches as never);

const loadingBatch = { id: BATCH_ID, user_id: USER_ID, folder_id: FOLDER_ID, include_children: false, status: 'loading' };

describe('UserFoldersService.updateMediaInJob', () => {
  let notify: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    notify = vi.spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob').mockResolvedValue(undefined);
    batches.findById.mockResolvedValue(loadingBatch);
    batches.finish.mockResolvedValue(undefined);
    folders.getOwned.mockResolvedValue({ id: FOLDER_ID, is_root: false });
    folders.getLiveMediaIds.mockResolvedValue([1, 2]);
  });

  afterEach(() => {
    notify.mockRestore();
  });

  it('a throwing write ends the batch as error with a short reason and the job resolves (no rethrow, no edit values)', async () => {
    mediaService.updateManyInFolder.mockRejectedValue(new Error('DB down while writing SECRETTITLE'));

    const result = await build().updateMediaInJob({ batch_id: BATCH_ID, update: UPDATE });

    expect(result).toEqual({ status: 'failed' });
    expect(batches.finish).toHaveBeenCalledWith(BATCH_ID, {
      status: 'error',
      count: 0,
      errorCode: 'UPDATE_FAILED',
    });
    // The stored code never carries the error text or the edit values.
    expect(JSON.stringify(batches.finish.mock.calls[0][1])).not.toContain('SECRETTITLE');
    // The notification is sent at the start and again at the end.
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('a batch that is no longer loading is skipped: no write, no notification', async () => {
    batches.findById.mockResolvedValue({ ...loadingBatch, status: 'success' });

    const result = await build().updateMediaInJob({ batch_id: BATCH_ID, update: UPDATE });

    expect(result).toEqual({ status: 'already-ended' });
    expect(mediaService.updateManyInFolder).not.toHaveBeenCalled();
    expect(batches.finish).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('an empty folder ends the batch as error NO_MEDIA (no write, no rethrow)', async () => {
    folders.getLiveMediaIds.mockResolvedValue([]);

    const result = await build().updateMediaInJob({ batch_id: BATCH_ID, update: UPDATE });

    expect(result).toEqual({ status: 'no-media' });
    expect(mediaService.updateManyInFolder).not.toHaveBeenCalled();
    expect(batches.finish).toHaveBeenCalledWith(BATCH_ID, { status: 'error', count: 0, errorCode: 'NO_MEDIA' });
  });

  it('a success ends the batch with the count written and clears the error message', async () => {
    mediaService.updateManyInFolder.mockResolvedValue({ updated: 2, skipped_busy: 0, skipped_blocked: 0, categories_applied: 0 });

    const result = await build().updateMediaInJob({ batch_id: BATCH_ID, update: UPDATE });

    expect(result).toEqual({ status: 'updated', count: 2 });
    expect(batches.finish).toHaveBeenCalledWith(BATCH_ID, { status: 'success', count: 2, errorCode: null });
  });

  it('an enqueue failure ends the batch as error and still rethrows the API error', async () => {
    const enqueue = vi.spyOn(JobDispatcher, 'createUpdateFolderMediaJob').mockRejectedValue(new Error('redis down'));
    userReadAllowed = true;
    folders.getOwned.mockResolvedValue({ id: FOLDER_ID, is_root: false });
    mediaService.batchUpdateFields.mockReturnValue(['title']);
    batches.create.mockResolvedValue({ id: BATCH_ID });

    try {
      await expect(
        build().updateMedia(USER_ID, 'p', { include_children: false, update: UPDATE } as never),
      ).rejects.toThrow('redis down');
      expect(batches.finish).toHaveBeenCalledWith(BATCH_ID, { status: 'error', count: 0, errorCode: 'ENQUEUE_FAILED' });
    } finally {
      userReadAllowed = false;
      enqueue.mockRestore();
    }
  });
});
