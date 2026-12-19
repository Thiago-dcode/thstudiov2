/**
 * PATCH /v1/media/:id/thumbnail-time, service level (plan AC-7, AC-8, AC-9, AC-36).
 * The database client and the queue are the boundaries: the real repository writes the claim SQL
 * against a fake Postgres that applies it to one in-memory row.
 */
import type { MockInstance } from 'vitest';
import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { ARTIST_PUBLIC_PAGES_CHANGED_EVENT } from '@repo/common-lib/constants/events';
import { RequestService } from 'src/common/services/request.service';
import { requestStorage } from 'src/common/services/request-storage';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { MediaRepository } from '../media.repository';
import { MediaService } from '../media.service';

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
const BUSY = ['UPLOADING', 'UPDATING', 'GENERATING_METADATA'];

type Row = {
  id: number;
  user_id: number;
  public_id: string;
  media_type: string;
  status: string;
  completed_at: Date | null;
  requested_to_delete_at: Date | null;
  thumbnail: string | null;
  cover_requested_seq: number;
};

const makeRow = (over: Partial<Row> = {}): Row => ({
  id: MEDIA_ID,
  user_id: USER_ID,
  public_id: 'pub-61',
  media_type: 'VIDEO',
  status: 'COMPLETED',
  completed_at: new Date('2026-01-01T00:00:00Z'),
  requested_to_delete_at: null,
  thumbnail: 'u/7/m/cover.webp',
  cover_requested_seq: 0,
  ...over,
});

/** What the service read (findById). */
let row: Row;
/** What the claim sees when it runs: by default the same row; a test can change it in between. */
let rowAtClaim: Row | null;
let statements: { sql: string; values: unknown[] }[] = [];

/** Applies the claim UPDATE like Postgres would, to `rowAtClaim`. */
const fakeDb = async (sql: string, values: unknown[] = []) => {
  const text = sql.replace(/\s+/g, ' ').trim();
  statements.push({ sql: text, values });
  if (/^UPDATE/i.test(text) && /cover_requested_seq = cover_requested_seq \+ 1/.test(text)) {
    const target = rowAtClaim;
    const excludedStatuses = values.filter((v) => typeof v === 'string');
    const matches =
      target &&
      target.id === values[0] &&
      target.user_id === values[1] &&
      target.requested_to_delete_at === null &&
      target.media_type === 'VIDEO' &&
      target.completed_at !== null &&
      !excludedStatuses.includes(target.status);
    if (!matches) return { rows: [], rowCount: 0 };
    target!.cover_requested_seq += 1;
    return { rows: [{ cover_requested_seq: target!.cover_requested_seq }], rowCount: 1 };
  }
  return { rows: [], rowCount: 0 };
};

const events = { emit: vi.fn() };
let repository: MediaRepository;
let enqueue: MockInstance;
let output: { method: string; text: string }[] = [];

const buildRepository = () => {
  const instance = new MediaRepository({ pagination: null } as unknown as RequestService);
  vi.spyOn(instance, 'findById').mockImplementation(async () => ({ ...row }) as never);
  return instance;
};

const requestService = consoleRequestService();
const build = () =>
  new MediaService(
    repository,
    {} as never,
    requestService,
    {} as never,
    {} as never,
    events as never,
    {} as never,
    {} as never,
  );

const asOwner = <T>(fn: () => Promise<T>, userId = USER_ID) =>
  requestStorage.run({ requestId: 'req-cover', user: { id: userId }, method: null } as never, fn);

const pick = (seconds = 2.5) => asOwner(() => build().updateThumbnailTime(MEDIA_ID, { thumbnail_time_seconds: seconds } as never));

const lines = () =>
  output
    .map((o) => {
      try {
        return { method: o.method, entry: JSON.parse(o.text) };
      } catch {
        return null;
      }
    })
    .filter((x): x is { method: string; entry: any } => x !== null);

const claims = () => statements.filter((s) => /cover_requested_seq = cover_requested_seq \+ 1/.test(s.sql));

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
  row = makeRow();
  rowAtClaim = row;
  mockDbQuery.mockImplementation(fakeDb);
  repository = buildRepository();
  enqueue = vi.spyOn(JobDispatcher, 'createSetVideoThumbnailJob').mockResolvedValue(undefined as never);
});

afterAll(() => vi.restoreAllMocks());

describe('updateThumbnailTime: guards', () => {
  it('AC-7: not the owner (or missing) is 401, with no claim and no enqueue', async () => {
    row = makeRow({ user_id: 99 });
    await expect(pick()).rejects.toBeInstanceOf(UnauthorizedException);
    expect(claims()).toHaveLength(0);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('AC-7: not a video is 400, with no claim', async () => {
    row = makeRow({ media_type: 'IMAGE' });
    await expect(pick()).rejects.toBeInstanceOf(BadRequestException);
    expect(claims()).toHaveLength(0);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('AC-7: still processing (no completed_at) is 400, with no claim', async () => {
    row = makeRow({ completed_at: null, status: 'COMPLETED' });
    await expect(pick()).rejects.toBeInstanceOf(BadRequestException);
    expect(claims()).toHaveLength(0);
  });

  it.each(BUSY)('AC-7: a %s video is 409, with no claim', async (status) => {
    row = makeRow({ status });
    await expect(pick()).rejects.toBeInstanceOf(ConflictException);
    expect(claims()).toHaveLength(0);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('AC-7: guard order: ownership is checked before the media type', async () => {
    row = makeRow({ user_id: 99, media_type: 'IMAGE', status: 'UPDATING' });
    await expect(pick()).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('updateThumbnailTime: claim', () => {
  it('AC-7: the claim is one UPDATE ... RETURNING cover_requested_seq conditional on id, owner, live, video, completed and not busy/failed', async () => {
    await pick();

    expect(claims()).toHaveLength(1);
    const { sql, values } = claims()[0];
    expect(sql).toMatch(/^UPDATE "?media"? SET cover_requested_seq = cover_requested_seq \+ 1 WHERE /i);
    const where = sql.slice(sql.indexOf('WHERE'));
    expect(where).toMatch(/\bid = \$1/);
    expect(where).toMatch(/user_id = \$2/);
    expect(where).toMatch(/requested_to_delete_at IS NULL/i);
    expect(where).toMatch(/media_type = 'VIDEO'/);
    expect(where).toMatch(/completed_at IS NOT NULL/i);
    expect(where).toMatch(/status NOT IN \(/i);
    expect(sql).toMatch(/RETURNING cover_requested_seq$/i);
    expect(values.slice(0, 2)).toEqual([MEDIA_ID, USER_ID]);
    expect(values).toEqual(expect.arrayContaining([...BUSY, 'FAILED']));
  });

  it.each([
    ['went busy', (r: Row) => (r.status = 'UPDATING')],
    ['failed', (r: Row) => (r.status = 'FAILED')],
    ['was deleted', (r: Row) => (r.requested_to_delete_at = new Date())],
    ['changed hands', (r: Row) => (r.user_id = 99)],
  ])('AC-7: claim lost because the row %s after the read is 409 "The video is being updated. Try again in a moment." with no enqueue', async (_label, mutate) => {
    rowAtClaim = { ...row };
    mutate(rowAtClaim);

    const failure = pick();
    await expect(failure).rejects.toBeInstanceOf(ConflictException);
    await expect(failure).rejects.toThrow('The video is being updated. Try again in a moment.');
    expect(enqueue).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('AC-8: the job payload carries seq = the claimed value; two picks in a row give N and N+1', async () => {
    row.cover_requested_seq = 4;

    await pick(1);
    await pick(3);

    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(enqueue.mock.calls[0][0]).toEqual({ media_id: MEDIA_ID, thumbnail_time_seconds: 1, seq: 5 });
    expect(enqueue.mock.calls[1][0]).toEqual({ media_id: MEDIA_ID, thumbnail_time_seconds: 3, seq: 6 });
  });

  it('AC-9: success returns the media as it stands and emits the artist-pages event after the enqueue', async () => {
    const result = await pick();
    expect(result).toMatchObject({ id: MEDIA_ID, thumbnail: 'u/7/m/cover.webp' });
    expect(result).not.toHaveProperty('cover_requested_seq', 1);
    expect(events.emit).toHaveBeenCalledWith(ARTIST_PUBLIC_PAGES_CHANGED_EVENT, expect.anything());
    expect(enqueue.mock.invocationCallOrder[0]).toBeLessThan(events.emit.mock.invocationCallOrder[0]);
  });

  it('AC-9: the trace carrier of the request is passed to the producer', async () => {
    await pick();
    const carrier = enqueue.mock.calls[0][1];
    expect(carrier).toBeDefined();
    expect(typeof carrier).toBe('object');
  });
});

describe('updateThumbnailTime: enqueue failure', () => {
  it('AC-9/AC-36: the enqueue error is rethrown, the bumped counter stays, nothing else is written and no event is emitted', async () => {
    const failure = Object.assign(new Error('Redis down SECRET-PAYLOAD-TEXT'), { name: 'ReplyError' });
    enqueue.mockRejectedValue(failure);

    await expect(pick()).rejects.toBe(failure);

    expect(row.cover_requested_seq).toBe(1);
    expect(statements).toHaveLength(1);
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('AC-36: one "Cover change enqueue failed" error line on media/set-video-thumbnail with step, ids, seq and error_name, no payload or error text', async () => {
    enqueue.mockRejectedValue(Object.assign(new Error('Redis down SECRET-PAYLOAD-TEXT'), { name: 'ReplyError' }));

    await pick(2.5).catch(() => undefined);

    const failed = lines().filter((l) => l.entry.message === 'Cover change enqueue failed');
    expect(failed).toHaveLength(1);
    const { entry, method } = failed[0];
    expect(method).toBe('error');
    expect(entry.level).toBe('ERROR');
    expect(entry.channel).toBe('media');
    expect(entry.operation).toBe('set-video-thumbnail');
    expect(entry.extraInfo).toMatchObject({
      step: 'enqueue',
      media_id: MEDIA_ID,
      user_id: USER_ID,
      seq: 1,
      error_name: 'ReplyError',
    });
    const text = JSON.stringify(entry);
    expect(text).not.toContain('SECRET-PAYLOAD-TEXT');
    expect(text).not.toContain('thumbnail_time_seconds');
    // No "queued" line on failure.
    expect(lines().some((l) => l.entry.message === 'Cover change queued')).toBe(false);
  });

  it('AC-36 (logging): a successful pick writes "Cover change queued" at info with media_id, user_id, seq, thumbnail_time_seconds and no id in the message', async () => {
    await pick(2.5);
    const queued = lines().filter((l) => l.entry.message === 'Cover change queued');
    expect(queued).toHaveLength(1);
    expect(queued[0].entry.level).toBe('INFO');
    expect(queued[0].entry.channel).toBe('media');
    expect(queued[0].entry.operation).toBe('set-video-thumbnail');
    expect(queued[0].entry.extraInfo).toMatchObject({ media_id: MEDIA_ID, user_id: USER_ID, seq: 1, thumbnail_time_seconds: 2.5 });
    expect(lines().some((l) => /Set video thumbnail job enqueued/.test(l.entry.message))).toBe(false);
  });
});
