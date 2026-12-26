import type { MockInstance } from 'vitest';
import { JOB_CREATE_OR_UPDATE_USER_NOTIFICATION } from '@repo/common-lib/constants/queues';
import { CACHE_KEY_USER_NOTIFICATION_PAYLOAD } from '@repo/common-lib/constants/cache';
import { CreateUserNotificationInput, UserNotificationRow } from '@repo/common-lib/types/user-notification';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { MediaService } from '../../media/media.service';
import { UserNotificationsGateway } from '../user-notifications.gateway';
import { UserNotificationsProcessor } from '../user-notifications.processor';
import { UserNotificationsRepository } from '../user-notifications.repository';
import { UserNotificationsService } from '../user-notifications.service';
import { runHandler } from 'src/common/testing/message-job';

const USER_ID = 7;
const MEDIA_ID = 61;
const OWNER = { id: USER_ID, public_id: 'owner-public-id', role: { name: 'USER' } };

const deferred = <T = void>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};

const makeRow = (input: CreateUserNotificationInput): UserNotificationRow => ({
  id: 501,
  ...input,
  created_at: new Date('2026-12-03T00:00:00.000Z'),
  updated_at: new Date('2026-12-03T00:00:00.000Z'),
});

describe('late media notification jobs and tombstones', () => {
  const notificationRepository = {
    findByTypeAndEntityId: vi.fn(),
    create: vi.fn(),
    updateById: vi.fn(),
  };
  const mediaRepository = {
    findDeletionRecordById: vi.fn(),
    findManyByIds: vi.fn(),
    markForDeletion: vi.fn(),
    hasLiveMedia: vi.fn(),
  };
  const contactsRepository = { findManyByIds: vi.fn() };
  const helpers = {
    cacheRemember: vi.fn(),
    getAsset: vi.fn(),
    deleteCached: vi.fn(),
  };
  const gateway = { notifyUser: vi.fn() };
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    critical: vi.fn(),
    success: vi.fn(),
  };
  const logFactory = vi.fn(() => logger);
  const requestService = {
    get user() { return OWNER; },
    log: logFactory,
    traceCarrier: vi.fn(() => ({ id: () => 'notification-lock-trace' })),
  };
  let tombstoned = true;
  let flow: string[] = [];
  let queueDeleteMedia: MockInstance;
  let queueMetrics: MockInstance;

  const buildProcessor = () => {
    const service = new UserNotificationsService(
      notificationRepository as never,
      contactsRepository as never,
      mediaRepository as never,
      helpers as never,
    );
    return new UserNotificationsProcessor(
      notificationRepository as unknown as UserNotificationsRepository,
      service,
      gateway as unknown as UserNotificationsGateway,
      requestService as never,
    );
  };

  const buildService = () => new UserNotificationsService(
    notificationRepository as never,
    contactsRepository as never,
    mediaRepository as never,
    helpers as never,
  );

  const buildMediaService = () => new MediaService(
    mediaRepository as never,
    {} as never,
    requestService as never,
    { deleteDirectory: vi.fn().mockResolvedValue(true) } as never,
    helpers as never,
    { emit: vi.fn() } as never,
    {} as never,
    {} as never,
  );

  const updateJob = (overrides: Partial<CreateUserNotificationInput> = {}) => ({
    name: JOB_CREATE_OR_UPDATE_USER_NOTIFICATION,
    data: {
      type: 'CREATE_UPDATE_MEDIA',
      user_id: USER_ID,
      entity_id: MEDIA_ID,
      read_at: null,
      ...overrides,
    },
  });

  beforeEach(() => {
    vi.clearAllMocks();
    tombstoned = true;
    flow = [];
    notificationRepository.findByTypeAndEntityId.mockResolvedValue(null);
    notificationRepository.create.mockImplementation(async (input: CreateUserNotificationInput) => makeRow(input));
    notificationRepository.updateById.mockImplementation(async (id: number, fields: object) => ({ id, ...fields }));
    mediaRepository.findDeletionRecordById.mockImplementation(async () => ({
      id: MEDIA_ID,
      user_id: USER_ID,
      public_id: 'media-public-61',
      requested_to_delete_at: tombstoned ? new Date('2026-12-02T00:00:00.000Z') : null,
    }));
    mediaRepository.findManyByIds.mockResolvedValue([]);
    mediaRepository.markForDeletion.mockImplementation(async () => {
      flow.push('mark-commit');
      const newly_marked = !tombstoned;
      tombstoned = true;
      return {
        newly_marked,
        media: {
          id: MEDIA_ID,
          user_id: USER_ID,
          public_id: 'media-public-61',
          requested_to_delete_at: new Date('2026-12-03T00:00:00.000Z'),
        },
      };
    });
    mediaRepository.hasLiveMedia.mockResolvedValue(false);
    contactsRepository.findManyByIds.mockResolvedValue([]);
    helpers.cacheRemember.mockImplementation(async (_key: string, build: () => Promise<unknown>) => build());
    helpers.getAsset.mockImplementation(async (path: string) => `signed:${path}`);
    helpers.deleteCached.mockResolvedValue(undefined);
    queueDeleteMedia = vi.spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob').mockResolvedValue(undefined as never);
    queueMetrics = vi.spyOn(JobDispatcher, 'createComputeUserMetricsJob').mockResolvedValue(undefined as never);
  });

  afterAll(() => vi.restoreAllMocks());

  it('AC-10: a late CREATE_UPDATE_MEDIA job for an existing tombstone is neither persisted nor pushed', async () => {
    const processor = buildProcessor();

    await expect(runHandler(processor, updateJob() as never)).resolves.toBeNull();

    expect(mediaRepository.findDeletionRecordById).toHaveBeenCalledWith(MEDIA_ID);
    expect(notificationRepository.findByTypeAndEntityId).not.toHaveBeenCalled();
    expect(notificationRepository.create).not.toHaveBeenCalled();
    expect(notificationRepository.updateById).not.toHaveBeenCalled();
    expect(gateway.notifyUser).not.toHaveBeenCalled();
    expect(helpers.getAsset).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      'Media update notification skipped for a tombstone',
      { step: 'before-persist', user_id: USER_ID, media_id: MEDIA_ID },
    );
  });

  it('AC-10: a tombstone committed while the queued job is in flight wins before notification persistence', async () => {
    let tombstoned = false;
    mediaRepository.findDeletionRecordById.mockImplementation(async () => ({
      id: MEDIA_ID,
      user_id: USER_ID,
      public_id: 'media-public-61',
      requested_to_delete_at: tombstoned ? new Date('2026-12-02T00:00:00.000Z') : null,
    }));
    notificationRepository.findByTypeAndEntityId.mockImplementation(async () => {
      tombstoned = true;
      return null;
    });
    const processor = buildProcessor();

    await expect(runHandler(processor, updateJob() as never)).resolves.toBeNull();

    expect(mediaRepository.findDeletionRecordById).toHaveBeenCalledTimes(2);
    expect(notificationRepository.findByTypeAndEntityId).toHaveBeenCalledWith('CREATE_UPDATE_MEDIA', MEDIA_ID);
    expect(notificationRepository.create).not.toHaveBeenCalled();
    expect(gateway.notifyUser).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      'Media update notification skipped for a tombstone',
      { step: 'before-persist', user_id: USER_ID, media_id: MEDIA_ID },
    );
  });

  it('AC-10: a mark after persistence but before socket delivery still prevents the late update push', async () => {
    let tombstoned = false;
    mediaRepository.findDeletionRecordById.mockImplementation(async () => ({
      id: MEDIA_ID,
      user_id: USER_ID,
      public_id: 'media-public-61',
      requested_to_delete_at: tombstoned ? new Date('2026-12-02T00:00:00.000Z') : null,
    }));
    notificationRepository.create.mockImplementation(async (input: CreateUserNotificationInput) => {
      tombstoned = true;
      return makeRow(input);
    });
    const processor = buildProcessor();

    await expect(runHandler(processor, updateJob() as never)).resolves.toMatchObject({ type: 'CREATE_UPDATE_MEDIA' });

    expect(notificationRepository.create).toHaveBeenCalledTimes(1);
    expect(mediaRepository.findDeletionRecordById).toHaveBeenCalledTimes(3);
    expect(gateway.notifyUser).not.toHaveBeenCalled();
    expect(helpers.getAsset).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      'Media update notification delivery skipped for a tombstone',
      { step: 'before-delivery', user_id: USER_ID, media_id: MEDIA_ID },
    );
  });

  it('AC-10: when the mark holds the shared media lock first, a queued update cannot persist or push', async () => {
    tombstoned = false;
    const markEntered = deferred();
    const allowMarkCommit = deferred();
    mediaRepository.markForDeletion.mockImplementationOnce(async () => {
      flow.push('mark-start');
      markEntered.resolve();
      await allowMarkCommit.promise;
      tombstoned = true;
      flow.push('mark-commit');
      return {
        newly_marked: true,
        media: {
          id: MEDIA_ID,
          user_id: USER_ID,
          public_id: 'media-public-61',
          requested_to_delete_at: new Date('2026-12-03T00:00:00.000Z'),
        },
      };
    });
    queueDeleteMedia.mockImplementation(async (payload: { type: string }) => {
      flow.push(`queue:${payload.type}`);
      return undefined;
    });

    const deletion = buildMediaService().delete(MEDIA_ID);
    await markEntered.promise;
    let updateFinished = false;
    const update = runHandler(buildProcessor(), updateJob() as never).then((result) => {
      updateFinished = true;
      return result;
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(updateFinished).toBe(false);
    expect(notificationRepository.create).not.toHaveBeenCalled();
    expect(notificationRepository.updateById).not.toHaveBeenCalled();
    expect(gateway.notifyUser).not.toHaveBeenCalled();

    allowMarkCommit.resolve();
    await deletion;
    await expect(update).resolves.toBeNull();

    expect(flow.indexOf('mark-commit')).toBeLessThan(flow.indexOf('queue:DELETE_MEDIA'));
    expect(notificationRepository.create).not.toHaveBeenCalled();
    expect(gateway.notifyUser).not.toHaveBeenCalled();
    expect(queueDeleteMedia.mock.calls.map(([payload]) => payload.type)).toEqual(['DELETE_MEDIA']);
    expect(queueMetrics).toHaveBeenCalledWith(USER_ID, expect.anything());
  });

  it('AC-10: when the update holds the shared lock first, mark waits until persistence and socket push complete', async () => {
    tombstoned = false;
    const pushEntered = deferred();
    const allowPushFinish = deferred();
    const markLookup = deferred();
    let watchMarkRead = false;
    mediaRepository.findDeletionRecordById.mockImplementation(async () => {
      if (watchMarkRead) markLookup.resolve();
      return {
        id: MEDIA_ID,
        user_id: USER_ID,
        public_id: 'media-public-61',
        requested_to_delete_at: tombstoned ? new Date('2026-12-03T00:00:00.000Z') : null,
      };
    });
    mediaRepository.findManyByIds.mockResolvedValue([{
      id: MEDIA_ID,
      user_id: USER_ID,
      public_id: 'media-public-61',
      status: 'COMPLETED',
      completed_at: new Date('2026-12-01T00:00:00.000Z'),
      blocked_at: null,
      thumbnail: 'private/thumb.webp',
      url: 'private/media.webp',
    }]);
    notificationRepository.create.mockImplementation(async (input: CreateUserNotificationInput) => {
      flow.push('notification-persist');
      return makeRow(input);
    });
    helpers.getAsset.mockImplementation(async (path: string) => {
      flow.push(`sign:${path}`);
      return `signed:${path}`;
    });
    gateway.notifyUser.mockImplementation(async () => {
      flow.push('socket-push-start');
      pushEntered.resolve();
      await allowPushFinish.promise;
      flow.push('socket-push-finish');
    });
    mediaRepository.markForDeletion.mockImplementationOnce(async () => {
      tombstoned = true;
      flow.push('mark-commit');
      return {
        newly_marked: true,
        media: {
          id: MEDIA_ID,
          user_id: USER_ID,
          public_id: 'media-public-61',
          requested_to_delete_at: new Date('2026-12-03T00:00:00.000Z'),
        },
      };
    });
    queueDeleteMedia.mockImplementation(async (payload: { type: string }) => {
      flow.push(`queue:${payload.type}`);
      return undefined;
    });

    const update = runHandler(buildProcessor(), updateJob() as never);
    await pushEntered.promise;
    watchMarkRead = true;
    const deletion = buildMediaService().delete(MEDIA_ID);
    await markLookup.promise;

    // The delete request has read the still-live row, but it cannot enter its mark statement while
    // the notification's signed payload is being pushed under the same serialization lock.
    expect(mediaRepository.markForDeletion).not.toHaveBeenCalled();
    expect(flow).toContain('notification-persist');
    expect(flow).toContain('socket-push-start');
    expect(flow).not.toContain('mark-commit');

    allowPushFinish.resolve();
    await update;
    await deletion;

    const persisted = flow.indexOf('notification-persist');
    const signed = flow.findIndex((entry) => entry.startsWith('sign:'));
    const pushStart = flow.indexOf('socket-push-start');
    const pushFinish = flow.indexOf('socket-push-finish');
    const mark = flow.indexOf('mark-commit');
    expect(persisted).toBeGreaterThanOrEqual(0);
    expect(signed).toBeGreaterThan(persisted);
    expect(pushStart).toBeGreaterThan(signed);
    expect(pushFinish).toBeGreaterThan(pushStart);
    expect(mark).toBeGreaterThan(pushFinish);
    expect(queueDeleteMedia.mock.calls.map(([payload]) => payload.type)).toEqual(['DELETE_MEDIA']);
    expect(queueMetrics).toHaveBeenCalledWith(USER_ID, expect.anything());
  }, 10_000);

  it('AC-10: a cache hit for an old CREATE_UPDATE_MEDIA payload is nulled and invalidated without signing cached URLs', async () => {
    const stalePayload = {
      id: MEDIA_ID,
      status: 'COMPLETED',
      thumbnail: 'cached/private-thumb.webp',
      url: 'cached/private-media.webp',
    };
    helpers.cacheRemember.mockResolvedValue({
      id: 501,
      type: 'CREATE_UPDATE_MEDIA',
      user_id: USER_ID,
      entity_id: MEDIA_ID,
      read_at: null,
      payload: stalePayload,
    });
    const service = buildService();
    const row = makeRow({ type: 'CREATE_UPDATE_MEDIA', user_id: USER_ID, entity_id: MEDIA_ID, read_at: null });

    const [result] = await service.getPayload([row]);

    expect(result.payload).toBeNull();
    expect(helpers.cacheRemember).toHaveBeenCalledWith(
      CACHE_KEY_USER_NOTIFICATION_PAYLOAD(row.id),
      expect.any(Function),
      expect.any(Object),
    );
    expect(helpers.deleteCached).toHaveBeenCalledWith(CACHE_KEY_USER_NOTIFICATION_PAYLOAD(row.id));
    expect(helpers.getAsset).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toMatch(/cached\/private-(?:thumb|media)\.webp|signed:/);
  });

  it('AC-10: DELETE_MEDIA remains persistable and deliverable for a tombstoned row', async () => {
    const processor = buildProcessor();
    const deletion = {
      name: JOB_CREATE_OR_UPDATE_USER_NOTIFICATION,
      data: {
        type: 'DELETE_MEDIA',
        user_id: USER_ID,
        entity_id: MEDIA_ID,
        read_at: null,
      },
    };

    await runHandler(processor, deletion as never);

    expect(mediaRepository.findDeletionRecordById).not.toHaveBeenCalled();
    expect(notificationRepository.create).toHaveBeenCalledWith(deletion.data);
    expect(gateway.notifyUser).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'DELETE_MEDIA', payload: { id: MEDIA_ID } }),
    );
    expect(helpers.getAsset).not.toHaveBeenCalled();
  });
});
