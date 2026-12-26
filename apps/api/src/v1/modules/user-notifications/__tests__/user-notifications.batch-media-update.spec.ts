import { CACHE_KEY_USER_NOTIFICATION_PAYLOAD } from '@repo/common-lib/constants/cache';
import { BATCH_MEDIA_UPDATE_STALE_AFTER_MS } from '@repo/common-lib/constants/limits';
import { JOB_CREATE_OR_UPDATE_USER_NOTIFICATION } from '@repo/common-lib/constants/queues';
import type { CreateUserNotificationInput, UserNotificationRow } from '@repo/common-lib/types/user-notification';
import { BatchMediaUpdatesRepository } from '../../batch-media-updates/batch-media-updates.repository';
import { BatchMediaUpdatesService } from '../../batch-media-updates/batch-media-updates.service';
import { UserNotificationsGateway } from '../user-notifications.gateway';
import { UserNotificationsProcessor } from '../user-notifications.processor';
import { UserNotificationsRepository } from '../user-notifications.repository';
import { UserNotificationsService } from '../user-notifications.service';
import { runHandler } from 'src/common/testing/message-job';

const mockRaw = vi.fn();
vi.mock('@repo/database/facades', () => ({ Query: { raw: (...args: unknown[]) => mockRaw(...args) } }));

/**
 * The BATCH_MEDIA_UPDATE notification payload, built from the `batch_media_updates` row
 * (`entity_id` = batch id): `{ action, folderName, quantity, status, error_message }`, with
 * `folderName` from the row's own `folder_name` column (no join), `error_message` a code and only
 * for `error`, and a batch still `loading` past the stale cut-off read as `error` / `STALE`.
 * The DB facade is the only mock under the real BatchMediaUpdatesService and repository.
 */

const USER_ID = 7;
const BATCH_ID = 900;
const NOTIFICATION_ID = 501;
/** A batch created just now: well inside the stale cut-off. */
const FRESH = new Date();
const agedBy = (ms: number) => new Date(Date.now() - ms);

const notificationRow = (over: Partial<UserNotificationRow> = {}): UserNotificationRow =>
  ({
    id: NOTIFICATION_ID,
    type: 'BATCH_MEDIA_UPDATE',
    user_id: USER_ID,
    entity_id: BATCH_ID,
    read_at: null,
    created_at: new Date('2026-12-08T00:00:00.000Z'),
    updated_at: new Date('2026-12-08T00:00:00.000Z'),
    ...over,
  }) as UserNotificationRow;

const batch = (over: Record<string, unknown> = {}) => ({
  id: BATCH_ID,
  user_id: USER_ID,
  folder_id: 42,
  folder_name: 'Trips',
  action: 'EDIT',
  include_children: false,
  status: 'success',
  count: 12,
  error_message: null,
  processed_at: FRESH,
  created_at: FRESH,
  updated_at: FRESH,
  ...over,
});

/** The rows the DB facade returns for the payload query. */
let stored: ReturnType<typeof batch>[] = [];

const notificationRepository = { findByTypeAndEntityId: vi.fn(), create: vi.fn(), updateById: vi.fn() };
const contactsRepository = { findManyByIds: vi.fn() };
const mediaRepository = { findManyByIds: vi.fn(), findDeletionRecordById: vi.fn() };
const helpers = { cacheRemember: vi.fn(), deleteCached: vi.fn(), getAsset: vi.fn() };
const gateway = { notifyUser: vi.fn() };
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn(), critical: vi.fn() };
const logFactory = vi.fn(() => logger);
const requestService = { log: logFactory, traceCarrier: vi.fn(() => ({})) };

const buildService = () =>
  new UserNotificationsService(
    notificationRepository as never,
    contactsRepository as never,
    mediaRepository as never,
    helpers as never,
    new BatchMediaUpdatesService(new BatchMediaUpdatesRepository()),
  );

const buildProcessor = () =>
  new UserNotificationsProcessor(
    notificationRepository as unknown as UserNotificationsRepository,
    buildService(),
    gateway as unknown as UserNotificationsGateway,
    requestService as never,
  );

const payloadOf = async (row = notificationRow()) => (await buildService().getPayload([row]))[0].payload;

beforeEach(() => {
  vi.resetAllMocks();
  stored = [batch()];
  mockRaw.mockImplementation(async (_sql: string, [ids]: [number[]]) => ({ rows: stored.filter((row) => ids.includes(row.id)) }));
  logFactory.mockReturnValue(logger);
  contactsRepository.findManyByIds.mockResolvedValue([]);
  mediaRepository.findManyByIds.mockResolvedValue([]);
  helpers.cacheRemember.mockImplementation(async (_key: string, build: () => Promise<unknown>) => build());
  helpers.deleteCached.mockResolvedValue(undefined);
  notificationRepository.findByTypeAndEntityId.mockResolvedValue(null);
  notificationRepository.create.mockImplementation(async (input: CreateUserNotificationInput) => notificationRow(input as never));
  notificationRepository.updateById.mockImplementation(async (id: number, fields: object) => notificationRow({ id, ...fields }));
  gateway.notifyUser.mockResolvedValue(undefined);
});

describe('BATCH_MEDIA_UPDATE payload shape', () => {
  it('payload: { action, folderName, quantity, status, error_message } from the batch row found by entity_id', async () => {
    expect(await payloadOf()).toEqual({ action: 'EDIT', folderName: 'Trips', quantity: 12, status: 'success', error_message: null });
  });

  it('payload: exactly those five keys, nothing internal (ids, include_children, created_at, loading flag)', async () => {
    expect(Object.keys((await payloadOf()) ?? {}).sort()).toEqual(['action', 'error_message', 'folderName', 'quantity', 'status']);
  });

  it('payload: a DELETE batch whose folder is gone (folder_id null) still names its folder from the stored folder_name', async () => {
    stored = [batch({ action: 'DELETE', folder_id: null, folder_name: 'Old trips', count: 40 })];

    expect(await payloadOf()).toEqual({ action: 'DELETE', folderName: 'Old trips', quantity: 40, status: 'success', error_message: null });
  });

  it.each(['FOLDER_NOT_FOUND', 'NO_MEDIA', 'TOO_MANY_MEDIA', 'ENQUEUE_FAILED', 'UPDATE_FAILED', 'DELETE_FAILED', 'DELETE_INCOMPLETE'])(
    'payload: an error batch carries its code %s as error_message',
    async (code) => {
      stored = [batch({ status: 'error', count: 0, error_message: code })];

      expect(await payloadOf()).toMatchObject({ status: 'error', error_message: code });
    },
  );

  it('payload: error_message is null whenever status is not error, even if the row holds one', async () => {
    stored = [batch({ status: 'success', error_message: 'UPDATE_FAILED' })];
    expect(await payloadOf()).toMatchObject({ status: 'success', error_message: null });

    stored = [batch({ status: 'loading', count: 0, error_message: 'UPDATE_FAILED' })];
    expect(await payloadOf()).toMatchObject({ status: 'loading', error_message: null });
  });

  it('payload: null when the batch row is gone (user deleted)', async () => {
    stored = [];

    expect(await payloadOf()).toBeNull();
  });

  it('payload query reads the row only (no join), filtered by the batch ids', async () => {
    await payloadOf();

    expect(mockRaw).toHaveBeenCalledTimes(1);
    const [statement, params] = mockRaw.mock.calls[0] as [string, unknown[]];
    const sql = statement.replace(/\s+/g, ' ');
    expect(params).toEqual([[BATCH_ID]]);
    expect(sql).toMatch(/FROM batch_media_updates WHERE id = ANY\(\$1::int\[\]\)/);
    expect(sql).toMatch(/batch_media_updates\.folder_name/);
    expect(sql).not.toMatch(/JOIN/i);
  });
});

describe('BATCH_MEDIA_UPDATE payload caching and the stale cut-off', () => {
  const cacheDropped = () =>
    helpers.deleteCached.mock.calls.some(([key]) => key === CACHE_KEY_USER_NOTIFICATION_PAYLOAD(NOTIFICATION_ID));

  it('a loading payload is not cached; success and error are', async () => {
    stored = [batch({ status: 'loading', count: 0 })];
    expect(await payloadOf()).toMatchObject({ status: 'loading' });
    expect(cacheDropped()).toBe(true);

    for (const status of ['success', 'error']) {
      helpers.deleteCached.mockClear();
      stored = [batch({ status, error_message: status === 'error' ? 'NO_MEDIA' : null })];
      await payloadOf();
      expect(cacheDropped()).toBe(false);
    }
  });

  it('STALE: a batch still loading past BATCH_MEDIA_UPDATE_STALE_AFTER_MS reads as error / STALE and is not cached', async () => {
    stored = [batch({ status: 'loading', count: 0, created_at: agedBy(BATCH_MEDIA_UPDATE_STALE_AFTER_MS + 60_000) })];

    expect(await payloadOf()).toEqual({ action: 'EDIT', folderName: 'Trips', quantity: 0, status: 'error', error_message: 'STALE' });
    // Not cached: the row may still end, and the next read must show it.
    expect(cacheDropped()).toBe(true);
  });

  it('STALE: just inside the cut-off still reads as loading (not cached)', async () => {
    stored = [batch({ status: 'loading', count: 0, created_at: agedBy(BATCH_MEDIA_UPDATE_STALE_AFTER_MS - 60_000) })];

    expect(await payloadOf()).toMatchObject({ status: 'loading', error_message: null });
    expect(cacheDropped()).toBe(true);
  });

  it('STALE: an old batch that ended keeps its own status and code, and is cached', async () => {
    stored = [batch({ status: 'error', error_message: 'TOO_MANY_MEDIA', created_at: agedBy(BATCH_MEDIA_UPDATE_STALE_AFTER_MS * 24) })];

    expect(await payloadOf()).toMatchObject({ status: 'error', error_message: 'TOO_MANY_MEDIA' });
    expect(cacheDropped()).toBe(false);
  });

  it('STALE is a read-time view: nothing is written to the batch row', async () => {
    stored = [batch({ status: 'loading', created_at: agedBy(BATCH_MEDIA_UPDATE_STALE_AFTER_MS * 2) })];

    await payloadOf();

    expect(mockRaw).toHaveBeenCalledTimes(1);
    expect(stored[0].status).toBe('loading');
  });
});

describe('BATCH_MEDIA_UPDATE payload loading', () => {
  it('a page with no batch notification never queries the batch table', async () => {
    await buildService().getPayload([
      notificationRow({ type: 'DELETE_MEDIA', entity_id: 61 } as never),
      notificationRow({ id: 502, type: 'NEW_CONTACT', entity_id: 3 } as never),
    ]);

    expect(mockRaw).not.toHaveBeenCalled();
  });

  it('several batch notifications on one page are loaded in one query', async () => {
    stored = [batch(), batch({ id: 901, folder_name: 'Other', action: 'DELETE', count: 3 })];

    const results = await buildService().getPayload([notificationRow(), notificationRow({ id: 502, entity_id: 901 })]);

    expect(mockRaw).toHaveBeenCalledTimes(1);
    expect(results.map((item) => item.payload)).toEqual([
      { action: 'EDIT', folderName: 'Trips', quantity: 12, status: 'success', error_message: null },
      { action: 'DELETE', folderName: 'Other', quantity: 3, status: 'success', error_message: null },
    ]);
  });

  it('no media tombstone lookup or asset signing for a batch notification', async () => {
    await payloadOf();

    expect(mediaRepository.findDeletionRecordById).not.toHaveBeenCalled();
    expect(helpers.getAsset).not.toHaveBeenCalled();
  });
});

describe('UserNotificationsProcessor: BATCH_MEDIA_UPDATE through the unchanged upsert', () => {
  const job = (over: Partial<CreateUserNotificationInput> = {}) => ({
    name: JOB_CREATE_OR_UPDATE_USER_NOTIFICATION,
    data: { type: 'BATCH_MEDIA_UPDATE', user_id: USER_ID, entity_id: BATCH_ID, read_at: null, ...over },
  });

  it('AC-11 (amended): the start job inserts the row exactly as sent and pushes the live loading payload', async () => {
    stored = [batch({ status: 'loading', count: 0, action: 'DELETE' })];

    await runHandler(buildProcessor(), job() as never);

    expect(notificationRepository.findByTypeAndEntityId).toHaveBeenCalledWith('BATCH_MEDIA_UPDATE', BATCH_ID);
    expect(notificationRepository.create).toHaveBeenCalledWith({
      type: 'BATCH_MEDIA_UPDATE',
      user_id: USER_ID,
      entity_id: BATCH_ID,
      read_at: null,
    });
    expect(gateway.notifyUser).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'BATCH_MEDIA_UPDATE',
        entity_id: BATCH_ID,
        payload: { action: 'DELETE', folderName: 'Trips', quantity: 0, status: 'loading', error_message: null },
      }),
    );
    expect(mediaRepository.findDeletionRecordById).not.toHaveBeenCalled();
  });

  it('AC-11 (amended): the end job updates the same row (user_id, read_at only), drops its cache and pushes the final state', async () => {
    notificationRepository.findByTypeAndEntityId.mockResolvedValue(notificationRow({ read_at: new Date() }));
    stored = [batch({ status: 'error', count: 0, error_message: 'TOO_MANY_MEDIA' })];

    await runHandler(buildProcessor(), job() as never);

    expect(notificationRepository.create).not.toHaveBeenCalled();
    expect(notificationRepository.updateById).toHaveBeenCalledWith(NOTIFICATION_ID, { user_id: USER_ID, read_at: null });
    expect(helpers.deleteCached).toHaveBeenCalledWith(CACHE_KEY_USER_NOTIFICATION_PAYLOAD(NOTIFICATION_ID));
    expect(gateway.notifyUser).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: { action: 'EDIT', folderName: 'Trips', quantity: 0, status: 'error', error_message: 'TOO_MANY_MEDIA' },
      }),
    );
  });
});

describe('BatchMediaUpdatesService: writes', () => {
  const repository = { create: vi.fn(), setEndState: vi.fn(), findById: vi.fn(), findManyForPayload: vi.fn() };

  it('request: a new batch row is loading with count 0 and keeps the action and the folder name', async () => {
    repository.create.mockResolvedValue({ id: BATCH_ID });

    await new BatchMediaUpdatesService(repository as never).create({
      user_id: USER_ID,
      folder_id: 42,
      folder_name: 'Trips',
      action: 'DELETE',
      include_children: true,
    });

    expect(repository.create).toHaveBeenCalledWith({
      user_id: USER_ID,
      folder_id: 42,
      folder_name: 'Trips',
      action: 'DELETE',
      include_children: true,
      status: 'loading',
      count: 0,
    });
  });

  it('job: finish stores the code as error_message and sets processed_at; success stores null', async () => {
    const service = new BatchMediaUpdatesService(repository as never);

    await service.finish(BATCH_ID, { status: 'error', count: 0, errorCode: 'DELETE_FAILED' });
    await service.finish(BATCH_ID, { status: 'success', count: 5, errorCode: null });

    expect(repository.setEndState.mock.calls).toEqual([
      [BATCH_ID, { status: 'error', count: 0, error_message: 'DELETE_FAILED', processed_at: expect.any(Date) }],
      [BATCH_ID, { status: 'success', count: 5, error_message: null, processed_at: expect.any(Date) }],
    ]);
  });

  it('findManyForPayload sends no query for an empty id list', async () => {
    await expect(new BatchMediaUpdatesRepository().findManyForPayload([])).resolves.toEqual([]);
    expect(mockRaw).not.toHaveBeenCalled();
  });
});
