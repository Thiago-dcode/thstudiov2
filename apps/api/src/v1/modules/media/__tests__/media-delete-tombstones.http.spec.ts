import type { MockInstance } from 'vitest';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { StorageService } from '@repo/backend-lib/services/storage-service';
import { CACHE_KEY_MEDIA_SEO } from '@repo/common-lib/constants/cache';
import { ARTIST_PUBLIC_PAGES_CHANGED_EVENT, UPDATE_PROFILE_STATUS_EVENT } from '@repo/common-lib/constants/events';
import request from 'supertest';
import { Helpers } from 'src/common/services/helpers.service';
import { PublicArtistGuard } from 'src/common/guards/public-artist.guard';
import { RequestService } from 'src/common/services/request.service';
import { ModelExistPipe } from 'src/pipes/model-exist.pipe';
import { ResponseInterceptor } from 'src/common/intecerceptors/response.interceptor';
import { LocationService } from '../../locations/location.service';
import { UserService } from '../../users/users.service';
import { MediaController } from '../media.controller';
import { MediaRepository } from '../media.repository';
import { MediaService } from '../media.service';
import { TempUploadService } from 'src/common/services/temp-upload.service';

const OWNER = { id: 7, public_id: 'owner-public-id', role: { name: 'USER' } };
const FIXED_MARK = new Date('2026-12-03T12:00:00.000Z');

type Row = {
  id: number;
  user_id: number;
  public_id: string;
  requested_to_delete_at: Date | null;
  delete_tries: number;
};

const rows = new Map<number, Row>();
const inbox = new Map<string, unknown>();

const repository = {
  findDeletionRecordById: vi.fn(),
  findDeletionRecordsByIds: vi.fn(),
  markForDeletion: vi.fn(),
  hasLiveMedia: vi.fn(),
  deleteById: vi.fn(),
  deleteTombstoneById: vi.fn(),
  findOneByColumn: vi.fn(),
  getTagsByMediaId: vi.fn(),
  getSeoTranslation: vi.fn(),
};
const storage = { deleteDirectory: vi.fn() };
const helpers = {
  getAsset: vi.fn(),
  deleteCached: vi.fn(),
  cacheRemember: vi.fn(),
};
const events = { emit: vi.fn() };
const logger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  success: vi.fn(),
  critical: vi.fn(),
};
const requestLog = vi.fn(() => logger);
const requestService = {
  get user() { return OWNER; },
  get pagination() { return null; },
  get user_agent() { return 'jest'; },
  get ip_address() { return '127.0.0.1'; },
  log: requestLog,
  traceCarrier: vi.fn(() => ({ id: () => 'trace-media-delete' })),
};

let app: INestApplication;
let markSpy: MockInstance;
let deleteNotification: MockInstance;
let computeMetrics: MockInstance;

const seed = (...ids: number[]) => {
  rows.clear();
  for (const id of ids) {
    rows.set(id, {
      id,
      user_id: OWNER.id,
      public_id: `media-public-${id}`,
      requested_to_delete_at: null,
      delete_tries: 0,
    });
  }
};

const noHardDelete = () => {
  expect(storage.deleteDirectory).not.toHaveBeenCalled();
  expect(repository.deleteById).not.toHaveBeenCalled();
  expect(repository.deleteTombstoneById).not.toHaveBeenCalled();
};

describe('media deletion HTTP contract', () => {
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [MediaController],
      providers: [
        MediaService,
        { provide: MediaRepository, useValue: repository },
        { provide: RequestService, useValue: requestService },
        { provide: StorageService, useValue: storage },
        { provide: Helpers, useValue: helpers },
        { provide: EventEmitter2, useValue: events },
        { provide: UserService, useValue: {} },
        { provide: LocationService, useValue: {} },
        { provide: TempUploadService, useValue: {} },
      ],
    })
      .overrideGuard(PublicArtistGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true }));
    app.useGlobalInterceptors(new ResponseInterceptor(requestService as never, new Reflector()));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    rows.clear();
    inbox.clear();
    for (const fn of Object.values(repository)) fn.mockReset();
    storage.deleteDirectory.mockReset().mockResolvedValue(true);
    helpers.getAsset.mockReset().mockImplementation(async (path: string) => `signed:${path}`);
    helpers.deleteCached.mockReset().mockResolvedValue(undefined);
    helpers.cacheRemember.mockReset();
    events.emit.mockReset();
    for (const fn of Object.values(logger)) fn.mockReset();
    requestLog.mockClear();
    requestService.traceCarrier.mockClear();

    repository.findDeletionRecordById.mockImplementation(async (id: number) => {
      const row = rows.get(id);
      return row ? { id: row.id, user_id: row.user_id, public_id: row.public_id, requested_to_delete_at: row.requested_to_delete_at } : null;
    });
    repository.findDeletionRecordsByIds.mockImplementation(async (ids: number[]) => ids.flatMap((id) => {
      const row = rows.get(id);
      return row ? [{ id: row.id, user_id: row.user_id, public_id: row.public_id, requested_to_delete_at: row.requested_to_delete_at }] : [];
    }));
    repository.markForDeletion.mockImplementation(async (id: number) => {
      const row = rows.get(id);
      if (!row) return null;
      const newly_marked = row.requested_to_delete_at === null;
      row.requested_to_delete_at ??= new Date(FIXED_MARK);
      row.delete_tries = newly_marked ? 0 : row.delete_tries;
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
    repository.hasLiveMedia.mockImplementation(async (userId: number) =>
      [...rows.values()].some((row) => row.user_id === userId && row.requested_to_delete_at === null),
    );
    repository.getTagsByMediaId.mockResolvedValue([]);
    repository.getSeoTranslation.mockResolvedValue(null);
    repository.findOneByColumn.mockImplementation(async (_column: string, value: string | number) => {
      const row = typeof value === 'number'
        ? rows.get(value)
        : [...rows.values()].find((item) => item.public_id === value);
      if (!row) return null;
      return {
        ...row,
        blocked_at: null,
        is_active: true,
        completed_at: new Date('2026-01-01T00:00:00.000Z'),
        thumbnail: 'private/thumb.webp',
        url: 'private/media.webp',
        previews: null,
        video_preview: null,
        media_type: 'IMAGE',
        title: 'Private title',
        description: 'Private description',
        location_id: null,
      };
    });

    markSpy = vi.spyOn(ModelExistPipe.prototype, 'transform').mockImplementation(async (value: unknown) => value);
    deleteNotification = vi.spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob').mockImplementation(async (payload: any) => {
      inbox.set(`${payload.type}:${payload.entity_id}`, payload);
    });
    computeMetrics = vi.spyOn(JobDispatcher, 'createComputeUserMetricsJob').mockResolvedValue(undefined as never);
  });

  const del = (id: number) => request(app.getHttpServer()).delete(`/media/${id}`);

  it('AC-1/AC-6: DELETE /media/:id preserves its response while only marking the owned row', async () => {
    seed(1);

    const response = await del(1).expect(200);

    expect(response.body).toMatchObject({
      error: null,
      data: { message: 'Media deleted successfully' },
    });
    expect(rows.get(1)).toMatchObject({ requested_to_delete_at: FIXED_MARK, delete_tries: 0 });
    expect(rows.has(1)).toBe(true);
    expect(deleteNotification).toHaveBeenCalledWith({ type: 'DELETE_MEDIA', user_id: OWNER.id, entity_id: 1, read_at: null }, expect.anything());
    expect(inbox.size).toBe(1);
    expect(computeMetrics).toHaveBeenCalledTimes(1);
    expect(helpers.deleteCached).toHaveBeenCalledWith(CACHE_KEY_MEDIA_SEO('media-public-1'), { appended_language: true });
    expect(events.emit.mock.calls.filter(([event]) => event === ARTIST_PUBLIC_PAGES_CHANGED_EVENT)).toHaveLength(1);
    expect(events.emit.mock.calls.filter(([event]) => event === UPDATE_PROFILE_STATUS_EVENT)).toHaveLength(1);
    expect(JSON.stringify(response.body)).not.toContain('signed:');
    noHardDelete();
  });

  it('AC-1/AC-6: repeating a single delete preserves the mark and upserts, rather than duplicating, its notification', async () => {
    seed(1);

    await del(1).expect(200);
    const originalMark = rows.get(1)!.requested_to_delete_at;
    await del(1).expect(200);

    expect(rows.get(1)!.requested_to_delete_at).toBe(originalMark);
    expect(rows.get(1)!.delete_tries).toBe(0);
    expect(deleteNotification).toHaveBeenCalledTimes(2);
    expect(inbox.size).toBe(1);
    expect([...inbox.values()]).toEqual([
      { type: 'DELETE_MEDIA', user_id: OWNER.id, entity_id: 1, read_at: null },
    ]);
    noHardDelete();
  });

  it('AC-2/AC-6: POST /media/delete-many deduplicates ids and returns only request-time marks', async () => {
    seed(1, 2);

    const response = await request(app.getHttpServer())
      .post('/media/delete-many')
      .send({ media: [1, 2, 2, 1] })
      .expect(201);

    expect(response.body).toMatchObject({ error: null, data: { deleted: [1, 2], errors: [] } });
    expect(repository.findDeletionRecordsByIds).toHaveBeenCalledWith([1, 2]);
    expect(repository.markForDeletion.mock.calls.map(([id]) => id)).toEqual([1, 2]);
    expect([...rows.values()].every((row) => row.requested_to_delete_at?.getTime() === FIXED_MARK.getTime())).toBe(true);
    expect(deleteNotification.mock.calls.map(([payload]) => payload)).toEqual([
      { type: 'DELETE_MEDIA', user_id: OWNER.id, entity_id: 1, read_at: null },
      { type: 'DELETE_MEDIA', user_id: OWNER.id, entity_id: 2, read_at: null },
    ]);
    expect(inbox.size).toBe(2);
    expect(computeMetrics).toHaveBeenCalledTimes(1);
    expect(helpers.deleteCached.mock.calls).toEqual([
      [CACHE_KEY_MEDIA_SEO('media-public-1'), { appended_language: true }],
      [CACHE_KEY_MEDIA_SEO('media-public-2'), { appended_language: true }],
    ]);
    expect(events.emit.mock.calls.filter(([event]) => event === ARTIST_PUBLIC_PAGES_CHANGED_EVENT)).toHaveLength(1);
    expect(events.emit.mock.calls.filter(([event]) => event === UPDATE_PROFILE_STATUS_EVENT)).toHaveLength(1);
    expect(JSON.stringify(response.body)).not.toContain('signed:');
    noHardDelete();
  });

  it.each([
    ['missing', [1, 99], 404],
    ['foreign', [1, 8], 401],
  ])('AC-2: batch %s-id prevalidation rejects the whole request before any mark', async (_label, ids, status) => {
    seed(1);
    if ((ids as number[]).includes(8)) {
      rows.set(8, { id: 8, user_id: 8, public_id: 'foreign-media', requested_to_delete_at: null, delete_tries: 0 });
    }

    await request(app.getHttpServer()).post('/media/delete-many').send({ media: ids }).expect(status as number);

    expect(repository.markForDeletion).not.toHaveBeenCalled();
    expect([...rows.values()].every((row) => row.requested_to_delete_at === null)).toBe(true);
    expect(deleteNotification).not.toHaveBeenCalled();
    noHardDelete();
  });

  it('AC-7/AC-8: a tombstoned public detail read returns the hidden-media null response without serializing or signing tombstone data', async () => {
    seed(1);
    rows.get(1)!.requested_to_delete_at = new Date(FIXED_MARK);

    const response = await request(app.getHttpServer()).get('/media/media-public-1').expect(200);

    expect(response.body).toMatchObject({ error: null, data: null });
    expect(helpers.getAsset).not.toHaveBeenCalled();
    expect(JSON.stringify(response.body)).not.toContain('Private title');
    expect(JSON.stringify(response.body)).not.toContain('requested_to_delete_at');
    expect(markSpy).toHaveBeenCalled();
  });
});
