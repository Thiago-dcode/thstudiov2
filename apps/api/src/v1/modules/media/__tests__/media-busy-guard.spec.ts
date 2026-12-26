import type { MockInstance } from 'vitest';
import { ConflictException, INestApplication, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { ARTIST_PUBLIC_PAGES_CHANGED_EVENT } from '@repo/common-lib/constants/events';
import { JOB_UPDATE_MEDIA } from '@repo/common-lib/constants/queues';
import request from 'supertest';
import { PublicArtistGuard } from 'src/common/guards/public-artist.guard';
import { RequestService } from 'src/common/services/request.service';
import { requestStorage } from 'src/common/services/request-storage';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { MediaController } from '../media.controller';
import { MediaProcessor } from '../media.processor';
import { MediaRepository } from '../media.repository';
import { MediaService } from '../media.service';
import { runHandler } from 'src/common/testing/message-job';

/** The database client is the boundary: the real query builder writes the SQL it receives. */
const mockDbQuery = vi.fn();
vi.mock('../../../../../../../packages/database/src/lib/client', async () => ({
  ...(await vi.importActual<any>('../../../../../../../packages/database/src/lib/client')),
  getClient: () => ({
    config: { client: 'postgres', settings: {} },
    query: (...args: unknown[]) => mockDbQuery(...args),
  }),
}));

const USER_ID = 7;
const MEDIA_ID = 61;
const TITLE = 'SECRETTITLE Dusk over the bay';
const DESCRIPTION = 'SECRETBODY a long description';
const BUSY = ['UPLOADING', 'UPDATING', 'GENERATING_METADATA'] as const;
const IDLE = ['COMPLETED', 'FAILED'] as const;
const PLACE = { place_id: 'p-1', formatted: 'Lisbon', name: 'Lisbon' };

type Row = {
  id: number;
  user_id: number;
  public_id: string;
  status: string;
  completed_at: Date | null;
  failed_reason: string | null;
  blocked_at: Date | null;
  url: string | null;
  thumbnail: string | null;
  title?: string;
};

const makeRow = (status: string, over: Partial<Row> = {}): Row => ({
  id: MEDIA_ID,
  user_id: USER_ID,
  public_id: 'pub-61',
  status,
  completed_at: status === 'FAILED' ? null : new Date('2026-01-01T00:00:00Z'),
  failed_reason: status === 'FAILED' ? 'broken file' : null,
  blocked_at: null,
  url: null,
  thumbnail: null,
  ...over,
});

let row: Row;
let statements: { sql: string; values: unknown[] }[] = [];

/** Behaves like Postgres for the one conditional UPDATE: a row excluded by `NOT IN` is not touched. */
const fakeDb = async (sql: string, values: unknown[] = []) => {
  const text = sql.replace(/\s+/g, ' ').trim();
  statements.push({ sql: text, values });
  if (/^UPDATE/i.test(text)) {
    const excluded = /status"? NOT IN/i.test(text) ? values.filter((v) => (BUSY as readonly unknown[]).includes(v)) : [];
    // The SET value is UPDATING too, so drop one occurrence of it before reading the excluded list.
    excluded.splice(excluded.indexOf('UPDATING'), 1);
    if (excluded.includes(row.status)) return { rows: [], rowCount: 0 };
    row.status = 'UPDATING';
    return { rows: [], rowCount: 1 };
  }
  // IsResourceBlockedPipe's existence check: the media is live and not blocked.
  return { rows: [{ exists: true }], rowCount: 1 };
};

const helpers = { getAsset: vi.fn(), deleteCached: vi.fn(), moveAsset: vi.fn() };
const events = { emit: vi.fn() };
const locations = { resolve: vi.fn() };

let repository: MediaRepository;
let notify: MockInstance;
let enqueue: MockInstance;
let updateById: MockInstance;
let attach: MockInstance;
let updateFields: MockInstance;
let output: { method: string; text: string }[] = [];

const buildRepository = () => {
  const instance = new MediaRepository({ pagination: null } as unknown as RequestService);
  vi.spyOn(instance, 'findById').mockImplementation(async () => ({ ...row }) as never);
  vi.spyOn(instance, 'findOneByColumn').mockImplementation(async () => ({ ...row }) as never);
  updateById = vi.spyOn(instance, 'updateById').mockImplementation(async (_id: unknown, data: unknown) => {
    Object.assign(row, data);
    return { ...row } as never;
  });
  vi.spyOn(instance, 'findManyByIds').mockImplementation(async () => [{ ...row }] as never);
  vi.spyOn(instance, 'findManyByIdsWithCategories').mockImplementation(async () => [{ ...row, categories: [] }] as never);
  vi.spyOn(instance, 'selectableCategoryIds').mockImplementation(async (ids: number[]) => ids);
  attach = vi.spyOn(instance, 'attach').mockResolvedValue(undefined as never);
  updateFields = vi.spyOn(instance, 'updateFieldsByIds').mockResolvedValue(undefined as never);
  return instance;
};

const requestService = consoleRequestService();

const build = () =>
  new MediaService(
    repository,
    {} as never,
    requestService,
    {} as never,
    helpers as never,
    events as never,
    locations as never,
    {} as never,
  );

const asOwner = <T>(fn: () => Promise<T>) =>
  requestStorage.run({ requestId: 'req-busy', user: { id: USER_ID }, method: null } as never, fn);

const body = () => ({ title: TITLE, description: DESCRIPTION }) as never;
const updateAsync = () => asOwner(() => build().updateAsync(MEDIA_ID, body()));
const update = () => asOwner(() => build().update(MEDIA_ID, { title: 'New' } as never));
const updateMany = (ids: number[], changes: Record<string, unknown>) =>
  asOwner(() => build().updateMany({ media: ids, update: changes } as never));

beforeEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  output = [];
  statements = [];
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      output.push({ method, text: args.map(String).join(' ') });
    });
  }
  row = makeRow('COMPLETED');
  mockDbQuery.mockImplementation(fakeDb);
  helpers.getAsset.mockImplementation(async (path: string) => path);
  helpers.deleteCached.mockResolvedValue(undefined);
  locations.resolve.mockResolvedValue({ id: 55 });
  repository = buildRepository();
  notify = vi.spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob').mockResolvedValue(undefined as never);
  enqueue = vi.spyOn(JobDispatcher, 'createUpdateMediaJob').mockResolvedValue(undefined as never);
});

afterAll(() => vi.restoreAllMocks());

const expectNothingHappened = () => {
  expect(updateById).not.toHaveBeenCalled();
  expect(updateFields).not.toHaveBeenCalled();
  expect(attach).not.toHaveBeenCalled();
  expect(locations.resolve).not.toHaveBeenCalled();
  expect(helpers.deleteCached).not.toHaveBeenCalled();
  expect(events.emit).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();
  expect(enqueue).not.toHaveBeenCalled();
};

describe('updateAsync: busy media', () => {
  it.each(BUSY)('AC-1: %s media is a 409, writes nothing, queues no job and sends no notification', async (status) => {
    row = makeRow(status);

    const failure = updateAsync();

    await expect(failure).rejects.toBeInstanceOf(ConflictException);
    await expect(failure).rejects.toMatchObject({ status: 409 });
    expect(row.status).toBe(status);
    expectNothingHappened();
  });

  it.each(IDLE)('AC-1: %s media is claimed, notified and queued once', async (status) => {
    row = makeRow(status);

    await expect(updateAsync()).resolves.toMatchObject({ id: MEDIA_ID, status: 'UPDATING' });

    expect(row.status).toBe('UPDATING');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('AC-1: the claim is one UPDATE conditional on id, owner, no tombstone and not busy', async () => {
    await updateAsync();

    expect(statements).toHaveLength(1);
    const { sql, values } = statements[0];
    expect(sql).toMatch(/^UPDATE "?media"? SET "?status"? = \$\d+ WHERE /i);
    const where = sql.slice(sql.indexOf('WHERE'));
    expect(where).toMatch(/\bid"? = \$\d+/);
    expect(where).toMatch(/user_id"? = \$\d+/);
    expect(where).toMatch(/requested_to_delete_at"? IS NULL/i);
    expect(where).toMatch(/status"? NOT IN \(\$\d+, ?\$\d+, ?\$\d+\)/i);
    expect(where).not.toMatch(/\bOR\b/i);
    expect(values).toEqual(expect.arrayContaining([MEDIA_ID, USER_ID, ...BUSY]));
  });

  it('AC-1: of two simultaneous requests on an idle media exactly one succeeds and one gets 409', async () => {
    const results = await Promise.allSettled([updateAsync(), updateAsync()]);

    // Both read the row while it was still idle: only the conditional write can separate them.
    expect(repository.findById).toHaveBeenCalledTimes(2);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((result) => result.status === 'rejected') as PromiseRejectedResult[];
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it.each(BUSY)("AC-3: another user's %s media answers 401, never 409", async (status) => {
    row = makeRow(status, { user_id: 8 });

    await expect(updateAsync()).rejects.toBeInstanceOf(UnauthorizedException);

    expect(statements).toHaveLength(0);
    expectNothingHappened();
  });
});

describe('updateAsync: failure after the claim', () => {
  const resting = [
    ['a finished media', 'COMPLETED', {}, 'COMPLETED'],
    ['a failed media', 'FAILED', {}, 'FAILED'],
    ['a finished media marked FAILED', 'FAILED', { completed_at: new Date('2026-01-01T00:00:00Z') }, 'COMPLETED'],
  ] as const;
  const steps = ['notify', 'enqueue'] as const;
  const cases = steps.flatMap((step) => resting.map((entry) => [step, ...entry] as const));

  const failAt = (step: 'notify' | 'enqueue', error: Error) =>
    (step === 'notify' ? notify : enqueue).mockRejectedValueOnce(error);

  it.each(cases)('AC-2: a %s failure on %s releases the row, rethrows and accepts a retry', async (step, _label, status, over, expected) => {
    row = makeRow(status, over);
    const restore = vi.spyOn(repository, 'restoreStatus');
    const boom = new Error('redis down');
    failAt(step, boom);

    await expect(updateAsync()).rejects.toBe(boom);

    expect(restore).toHaveBeenCalledWith(MEDIA_ID);
    expect(row.status).toBe(expected);
    if (step === 'notify') expect(enqueue).not.toHaveBeenCalled();

    enqueue.mockClear();
    await expect(updateAsync()).resolves.toMatchObject({ status: 'UPDATING' });
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it.each(steps)('AC-2: a %s failure writes one media/update-async error line with ids and no title or body', async (step) => {
    const boom = new TypeError('connection reset');
    failAt(step, boom);

    await expect(updateAsync()).rejects.toBe(boom);

    const failed = output.filter((line) => line.text.includes('Media update enqueue failed'));
    expect(failed).toHaveLength(1);
    expect(failed[0].method).toBe('error');
    const entry = JSON.parse(failed[0].text) as Record<string, unknown>;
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
    expect(String(find(entry, 'level')).toUpperCase()).toBe('ERROR');
    expect(find(entry, 'channel')).toBe('media');
    expect(find(entry, 'operation')).toBe('update-async');
    expect(find(entry, 'step')).toBe(step);
    expect(find(entry, 'user_id')).toBe(USER_ID);
    expect(find(entry, 'media_id')).toBe(MEDIA_ID);
    expect(find(entry, 'error_name')).toBe('TypeError');
    expect(output.map((line) => line.text).join('\n')).not.toMatch(/SECRET/);
  });

  it('AC-2: the "job already queued" branch still succeeds without releasing the row', async () => {
    const restore = vi.spyOn(repository, 'restoreStatus');
    enqueue.mockRejectedValueOnce(new Error('Job already exists'));

    await expect(updateAsync()).resolves.toMatchObject({ status: 'UPDATING' });

    expect(restore).not.toHaveBeenCalled();
    expect(row.status).toBe('UPDATING');
  });
});

describe('update (PATCH :id)', () => {
  it.each(BUSY)('AC-3: %s media is a 409 and nothing is written or purged', async (status) => {
    row = makeRow(status);

    await expect(update()).rejects.toBeInstanceOf(ConflictException);

    expectNothingHappened();
  });

  it.each(BUSY)("AC-3: another user's %s media answers 401", async (status) => {
    row = makeRow(status, { user_id: 8 });

    await expect(update()).rejects.toBeInstanceOf(UnauthorizedException);

    expectNothingHappened();
  });

  it.each(IDLE)('AC-3: %s media is saved and purged as before', async (status) => {
    row = makeRow(status);

    await expect(update()).resolves.toMatchObject({ title: 'New', status });

    expect(updateById).toHaveBeenCalledWith(MEDIA_ID, { title: 'New' });
    expect(helpers.deleteCached).toHaveBeenCalledTimes(1);
    expect(events.emit).toHaveBeenCalledWith(ARTIST_PUBLIC_PAGES_CHANGED_EVENT, expect.objectContaining({ userId: USER_ID }));
  });
});

describe('updateMany (PATCH batch)', () => {
  const everything = { title: 'x', category_ids: [10], location: PLACE, is_active: false };
  const batch = (busy: Partial<Row>) => {
    const rows = [makeRow('COMPLETED', { id: 1 }), makeRow('FAILED', { id: 2 }), makeRow('COMPLETED', { id: 3, ...busy })];
    vi.spyOn(repository, 'findManyByIds').mockResolvedValue(rows as never);
  };

  it.each(BUSY)('AC-3: one %s media in the list is a 409 and nothing is written to any item', async (status) => {
    batch({ status });

    await expect(updateMany([1, 2, 3], everything)).rejects.toBeInstanceOf(ConflictException);

    expectNothingHappened();
  });

  it.each(BUSY)("AC-3: another user's %s media in the list answers 401", async (status) => {
    batch({ status, user_id: 8 });

    await expect(updateMany([1, 2, 3], everything)).rejects.toBeInstanceOf(UnauthorizedException);

    expectNothingHappened();
  });

  it('AC-3: a list of COMPLETED and FAILED media is written as before', async () => {
    batch({});
    vi.spyOn(repository, 'findManyByIdsWithCategories').mockResolvedValue([1, 2, 3].map((id) => makeRow('COMPLETED', { id })) as never);

    await expect(updateMany([1, 2, 3], everything)).resolves.toHaveLength(3);

    expect(updateFields).toHaveBeenCalledWith([1, 2, 3], USER_ID, { title: 'x', location_id: 55, is_active: false });
    expect(attach).toHaveBeenCalledTimes(3);
    expect(helpers.deleteCached).toHaveBeenCalledTimes(3);
    expect(events.emit).toHaveBeenCalledTimes(1);
  });
});

describe('jobs persist while the row is busy', () => {
  it.each(BUSY)('AC-3: updateForUser still saves a %s row', async (status) => {
    row = makeRow(status);

    await expect(build().updateForUser(MEDIA_ID, USER_ID, { title: 'From job' } as never)).resolves.toMatchObject({
      title: 'From job',
    });

    expect(updateById).toHaveBeenCalledWith(MEDIA_ID, { title: 'From job' });
  });

  it('AC-3: the update job saves a row parked in UPDATING and releases it', async () => {
    row = makeRow('UPDATING');
    const processor = new MediaProcessor(build(), repository, requestService, events as never);

    await runHandler(processor, {
      name: JOB_UPDATE_MEDIA,
      data: { media_id: MEDIA_ID, user_id: USER_ID, data: { title: 'From job' } },
    } as never);

    expect(row.title).toBe('From job');
    expect(row.status).toBe('COMPLETED');
  });
});

describe('HTTP routes', () => {
  let app: INestApplication;

  beforeAll(async () => {
    // The real service, built per call as the signed-in owner (it reads the user from the request store).
    const asService = {
      update: (id: number, data: never) => asOwner(() => build().update(id, data)),
      updateAsync: (id: number, data: never) => asOwner(() => build().updateAsync(id, data)),
      updateMany: (data: never) => asOwner(() => build().updateMany(data)),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [MediaController],
      providers: [{ provide: MediaService, useValue: asService }],
    })
      .overrideGuard(PublicArtistGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each([
    ['AC-1', `/media/${MEDIA_ID}/async`, { title: 'x' }],
    ['AC-3', `/media/${MEDIA_ID}`, { title: 'x' }],
    ['AC-3', '/media/batch', { media: [MEDIA_ID], update: { title: 'x' } }],
  ])('%s: PATCH %s on a busy media responds 409 with a plain message', async (_ac, path, payload) => {
    row = makeRow('GENERATING_METADATA');

    const response = await request(app.getHttpServer()).patch(path).send(payload).expect(409);

    expect(response.body.message).toBe('The media is being processed. Try again in a moment.');
    expect(enqueue).not.toHaveBeenCalled();
    expect(updateFields).not.toHaveBeenCalled();
    expect(updateById).not.toHaveBeenCalled();
  });
});
