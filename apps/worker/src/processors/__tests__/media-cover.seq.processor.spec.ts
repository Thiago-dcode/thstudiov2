import { messageJob } from '../../__tests__/message-job';
import type { Mock } from 'vitest';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { MediaHelper } from '@repo/common-lib/utils/media';
import { workerLogger } from '../../core/logging/worker-logger';
import { MediaProcessor } from '../media.processor';

/**
 * Plan AC-14 ... AC-21 and AC-34: the cover sequence. The repository is the boundary, replaced by
 * a fake that keeps ONE media row with its `cover_requested_seq` / `cover_applied_seq` and applies
 * `applyVideoCover` with the conditional semantics of AC-6 (live, thumbnail, not busy, and
 * `cover_requested_seq = seq` when guarded). The api's claim is simulated by bumping `requested`.
 * Logs are read from the real worker logger (channel `media`), as production writes them.
 */

const PREVIOUS_COVER = 'users/u/media/m/hero-preview-0.webp';
const SAMPLES = ['users/u/media/m/hero-preview-1.webp', 'users/u/media/m/hero-preview-2.webp'];
const MEDIA_ID = 21;
const USER_ID = 2;

const finishedVideo = () => ({
    id: MEDIA_ID,
    public_id: 'd5cda095-c43f-4df5-bbea-e0d292188c26',
    user_id: USER_ID,
    media_type: 'VIDEO' as const,
    status: 'COMPLETED' as string,
    completed_at: new Date('2026-10-01T10:00:00.000Z'),
    blocked_at: null,
    url: 'users/u/media/m/hero.mp4',
    thumbnail: PREVIOUS_COVER as string | null,
    thumbnail_bytes: 90_000,
    previews: [PREVIOUS_COVER, ...SAMPLES] as string[],
    previews_bytes: 108_000 as number | null,
    thumbnail_time_seconds: null as number | null,
    shape: 'LANDSCAPE',
    aspect_ratio: 1.7778,
});
type Row = ReturnType<typeof finishedVideo>;

/** The one row, as Postgres holds it. */
type Db = { row: Row | null; requested: number; applied: number };

type Hooks = {
    /** Runs while the frame is being extracted (before moderation). */
    duringExtract?: () => void | Promise<void>;
    /** Runs while moderation is judging the frame (after extraction, before the re-read). */
    duringModeration?: () => void | Promise<void>;
    /** Runs inside applyVideoCover, before its WHERE is evaluated (a write between re-read and commit). */
    beforeCommit?: () => void | Promise<void>;
};

const makeRepository = (db: Db, hooks: Hooks) => ({
    findOneByColumn: vi.fn(async (_column: string, id: number) => (db.row && db.row.id === id ? structuredClone(db.row) : null)),
    findCoverSeq: vi.fn(async (id: number) =>
        db.row && db.row.id === id ? { requested: db.requested, applied: db.applied } : null,
    ),
    applyVideoCover: vi.fn(
        async (id: number, guard: { expectedThumbnail: string; seq: number | null }, data: Partial<Row>) => {
            await hooks.beforeCommit?.();
            const row = db.row;
            if (!row || row.id !== id) return null;
            if (row.thumbnail !== guard.expectedThumbnail) return null;
            if (MediaHelper.isLoading(row as never)) return null;
            if (guard.seq !== null && db.requested !== guard.seq) return null;
            Object.assign(row, data);
            if (guard.seq !== null) db.applied = guard.seq;
            return structuredClone(row);
        },
    ),
    updateById: vi.fn(async () => {
        throw new Error('the cover flow must only write through applyVideoCover');
    }),
    withStorageLock: vi.fn(async (_u: number, fn: () => Promise<unknown>) => fn()),
    sumStorageBytes: vi.fn().mockResolvedValue(0),
});

const makeCompute = (hooks: Hooks) => {
    const extractFrameAt = vi.fn(async (destination: string, options: { seconds: number }) => {
        await hooks.duringExtract?.();
        return { path: destination, size: 70_000, seekSeconds: options.seconds, width: 1920, height: 1080 };
    });
    const withVideo = vi.fn(async (_key: string, work: (video: unknown) => Promise<unknown>) => work({ extractFrameAt }));
    return { computes: { uploads: vi.fn(), published: { withVideo, withImage: vi.fn(), withGif: vi.fn() } }, extractFrameAt, withVideo };
};

type RunOptions = {
    seq?: number | undefined;
    seconds?: number;
    isAllowed?: boolean;
    attempts?: number;
    attemptsMade?: number;
    hooks?: Hooks;
};

let entries: LogEntry[];
const mediaLines = () => entries.filter((e) => e.channel === 'media');
const linesNamed = (message: string) => mediaLines().filter((e) => e.message === message);
const level = (e: LogEntry) => String(e.level).toLowerCase();

const notifications = () => (JobDispatcher.createOrUpdateUserNotificationJob as Mock).mock.calls;

const buildJob = (db: Db, { seq, seconds = 4.5, isAllowed = true, attempts = 6, attemptsMade = 0, hooks = {} }: RunOptions) => {
    const storage = {
        exists: vi.fn().mockResolvedValue(true),
        delete: vi.fn().mockResolvedValue(true),
        write: vi.fn().mockResolvedValue(true),
        getUrl: vi.fn().mockResolvedValue('https://cdn.test/cover'),
    };
    const { computes, extractFrameAt, withVideo } = makeCompute(hooks);
    const ai = {
        moderateContent: vi.fn(async () => {
            await hooks.duringModeration?.();
            return { moderation: { is_allowed: isAllowed, severity: isAllowed ? 0 : 9, reason: isAllowed ? null : 'nudity' } };
        }),
    };
    const repository = makeRepository(db, hooks);
    const data: Record<string, unknown> = { media_id: MEDIA_ID, thumbnail_time_seconds: seconds };
    if (seq !== undefined) data.seq = seq;
    const job = messageJob({
        id: `cover-${String(seq)}-${attemptsMade}`,
        name: 'set-video-thumbnail',
        queueName: 'media-thumbnail',
        data,
        opts: { attempts, telemetry: { metadata: JSON.stringify({ v: 1, id: 'REQ-COVER' }) } },
        attemptsMade,
    });
    const processor = new MediaProcessor(
        job as never,
        storage as never,
        {} as never,
        ai as never,
        repository as never,
        {} as never,
        {} as never,
        (operation: string) => workerLogger('media', job as never, { operation }),
        { record: vi.fn().mockResolvedValue(false) } as never,
        computes as never,
        (() => ({ delete: vi.fn() })) as never,
    );
    return { processor, storage, extractFrameAt, withVideo, repository, ai, job };
};

const runJob = async (db: Db, options: RunOptions) => {
    const built = buildJob(db, options);
    const outcome = await built.processor.setVideoThumbnail().then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, error: error as Error }),
    );
    const writtenKey: string | undefined = built.extractFrameAt.mock.calls[0]?.[0];
    return { ...built, outcome, writtenKey };
};

const freshDb = (requested: number, applied = 0): Db => ({ row: finishedVideo(), requested, applied });

const SIDE_EFFECTS = [
    'createDeleteReplacedMediaObjectJob',
    'createInvalidateMediaSeoCacheJob',
    'createStorageRequestJob',
    'createComputeUserMetricsJob',
    'createOrUpdateUserNotificationJob',
    'createPurgeArtistEdgeCacheJob',
] as const;
const called = (name: (typeof SIDE_EFFECTS)[number]) => (JobDispatcher[name] as unknown as Mock).mock.calls.length;
const noSideEffects = () => SIDE_EFFECTS.forEach((name) => expect(called(name), name).toBe(0));

beforeEach(() => {
    for (const name of SIDE_EFFECTS) vi.spyOn(JobDispatcher, name).mockResolvedValue(undefined as never);
    vi.spyOn(JobDispatcher, 'createUpdateProfileStatusJob').mockResolvedValue(undefined as never);
    entries = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void entries.push(entry));
});
afterEach(() => vi.restoreAllMocks());

describe('AC-14 / AC-34: superseded early', () => {
    it('AC-14: seq !== cover_requested_seq extracts nothing, writes nothing, enqueues nothing', async () => {
        const db = freshDb(2);
        const { outcome, withVideo, storage, repository } = await runJob(db, { seq: 1 });

        expect(outcome.ok).toBe(true);
        expect(withVideo).not.toHaveBeenCalled();
        expect(storage.delete).not.toHaveBeenCalled();
        expect(repository.applyVideoCover).not.toHaveBeenCalled();
        noSideEffects();
        expect(db.row!.thumbnail).toBe(PREVIOUS_COVER);
        expect(db.applied).toBe(0);
    });

    it('AC-34: exactly one "Cover change superseded" info line on media/set-video-thumbnail with media_id, seq, requested_seq, step before-extract; no ids in the message', async () => {
        await runJob(freshDb(2), { seq: 1 });

        const lines = linesNamed('Cover change superseded');
        expect(lines).toHaveLength(1);
        const [line] = lines;
        expect(level(line)).toBe('info');
        expect(line.operation).toBe('set-video-thumbnail');
        expect(line.extraInfo).toMatchObject({ media_id: MEDIA_ID, seq: 1, requested_seq: 2, step: 'before-extract' });
        expect(line.message).not.toMatch(/\d/);
        expect(line.id).toBe('REQ-COVER');
        expect(mediaLines().some((e) => ['warn', 'error', 'critical'].includes(level(e)))).toBe(false);
    });
});

describe('AC-15: already applied', () => {
    it('AC-15: seq === requested === applied re-sends notification, SEO purge, metrics and edge purge only', async () => {
        const db = freshDb(3, 3);
        const { outcome, withVideo, repository } = await runJob(db, { seq: 3 });

        expect(outcome.ok).toBe(true);
        expect(withVideo).not.toHaveBeenCalled();
        expect(repository.applyVideoCover).not.toHaveBeenCalled();
        expect(called('createOrUpdateUserNotificationJob')).toBe(1);
        expect(notifications()[0][0]).toMatchObject({ type: 'CREATE_UPDATE_MEDIA', user_id: USER_ID, entity_id: MEDIA_ID });
        expect(called('createInvalidateMediaSeoCacheJob')).toBe(1);
        expect(called('createComputeUserMetricsJob')).toBe(1);
        expect(called('createPurgeArtistEdgeCacheJob')).toBe(1);
        // Not idempotent / unknown key: never re-sent.
        expect(called('createStorageRequestJob')).toBe(0);
        expect(called('createDeleteReplacedMediaObjectJob')).toBe(0);

        const lines = linesNamed('Cover change already applied');
        expect(lines).toHaveLength(1);
        expect(level(lines[0])).toBe('info');
        expect(lines[0].extraInfo).toMatchObject({ media_id: MEDIA_ID, seq: 3, step: 'resend-side-effects' });
    });
});

describe('AC-16: moderation rejected', () => {
    it('AC-16: still the latest -> newKey deleted, unchanged cover notified, existing warn with seq', async () => {
        const db = freshDb(1);
        const { outcome, storage, writtenKey, repository } = await runJob(db, { seq: 1, isAllowed: false });

        expect(outcome.ok).toBe(true);
        expect(storage.delete).toHaveBeenCalledWith(writtenKey);
        expect(storage.delete).not.toHaveBeenCalledWith(PREVIOUS_COVER);
        expect(repository.applyVideoCover).not.toHaveBeenCalled();
        expect(called('createOrUpdateUserNotificationJob')).toBe(1);
        expect(db.row!.thumbnail).toBe(PREVIOUS_COVER);
        const warn = linesNamed('Cover change rejected by moderation; keeping the previous cover');
        expect(warn).toHaveLength(1);
        expect(level(warn[0])).toBe('warn');
        expect(warn[0].extraInfo).toMatchObject({ media_id: MEDIA_ID, seq: 1 });
    });

    it('AC-16: superseded during moderation -> newKey deleted, no notification, "Cover change rejected but superseded" info', async () => {
        const db = freshDb(1);
        const { storage, writtenKey } = await runJob(db, {
            seq: 1,
            isAllowed: false,
            hooks: { duringModeration: () => void (db.requested = 2) },
        });

        expect(storage.delete).toHaveBeenCalledWith(writtenKey);
        expect(called('createOrUpdateUserNotificationJob')).toBe(0);
        expect(linesNamed('Cover change rejected by moderation; keeping the previous cover')).toHaveLength(0);
        const lines = linesNamed('Cover change rejected but superseded');
        expect(lines).toHaveLength(1);
        expect(level(lines[0])).toBe('info');
        expect(lines[0].extraInfo).toMatchObject({ media_id: MEDIA_ID, seq: 1, requested_seq: 2, severity: 9 });
    });
});

describe('AC-16 (fix round 1): moderation rejected and the row was deleted meanwhile', () => {
    it('AC-16: newKey deleted, "Skipping cover change: media no longer exists" with step after-moderation, no notification, not labelled superseded', async () => {
        const db = freshDb(1);
        const { outcome, storage, writtenKey, repository } = await runJob(db, {
            seq: 1,
            isAllowed: false,
            hooks: { duringModeration: () => void (db.row = null) },
        });

        expect(outcome.ok).toBe(true);
        expect(storage.delete).toHaveBeenCalledWith(writtenKey);
        expect(storage.delete).not.toHaveBeenCalledWith(PREVIOUS_COVER);
        expect(repository.applyVideoCover).not.toHaveBeenCalled();
        noSideEffects();

        const gone = linesNamed('Skipping cover change: media no longer exists');
        expect(gone).toHaveLength(1);
        expect(level(gone[0])).toBe('info');
        expect(gone[0].operation).toBe('set-video-thumbnail');
        expect(gone[0].extraInfo).toMatchObject({ media_id: MEDIA_ID, step: 'after-moderation' });
        expect(linesNamed('Cover change rejected but superseded')).toHaveLength(0);
        expect(linesNamed('Cover change rejected by moderation; keeping the previous cover')).toHaveLength(0);
    });

    it('AC-16: the "rejected but superseded" line always carries a real requested_seq', async () => {
        const db = freshDb(1);
        await runJob(db, { seq: 1, isAllowed: false, hooks: { duringModeration: () => void (db.requested = 3) } });
        const [line] = linesNamed('Cover change rejected but superseded');
        expect(line.extraInfo).toMatchObject({ requested_seq: 3, step: 'after-moderation' });
    });
});

describe('AC-17: re-read before commit', () => {
    it('AC-17: row gone -> newKey deleted, info line, returns without notifying', async () => {
        const db = freshDb(1);
        const { outcome, storage, writtenKey, repository } = await runJob(db, {
            seq: 1,
            hooks: { duringModeration: () => void (db.row = null) },
        });

        expect(outcome.ok).toBe(true);
        expect(storage.delete).toHaveBeenCalledWith(writtenKey);
        expect(repository.applyVideoCover).not.toHaveBeenCalled();
        expect(called('createOrUpdateUserNotificationJob')).toBe(0);
        expect(mediaLines().some((e) => level(e) === 'info' && /no longer exists/.test(e.message))).toBe(true);
    });

    it('AC-17/AC-34: superseded before commit -> newKey deleted, no notification, "Cover change superseded" step before-commit', async () => {
        const db = freshDb(1);
        const { outcome, storage, writtenKey, repository } = await runJob(db, {
            seq: 1,
            hooks: { duringModeration: () => void (db.requested = 2) },
        });

        expect(outcome.ok).toBe(true);
        expect(storage.delete).toHaveBeenCalledWith(writtenKey);
        expect(repository.applyVideoCover).not.toHaveBeenCalled();
        noSideEffects();
        const lines = linesNamed('Cover change superseded');
        expect(lines).toHaveLength(1);
        expect(lines[0].extraInfo).toMatchObject({ media_id: MEDIA_ID, seq: 1, requested_seq: 2, step: 'before-commit' });
    });

    it('AC-17: row busy at the re-read -> newKey deleted and the job throws (BullMQ retries)', async () => {
        const db = freshDb(1);
        const { outcome, storage, writtenKey, repository } = await runJob(db, {
            seq: 1,
            hooks: { duringModeration: () => void (db.row!.status = 'UPDATING') },
        });

        expect(outcome.ok).toBe(false);
        expect(storage.delete).toHaveBeenCalledWith(writtenKey);
        expect(repository.applyVideoCover).not.toHaveBeenCalled();
        expect(called('createOrUpdateUserNotificationJob')).toBe(0);
    });

    it('AC-17: aliased layout lost -> newKey deleted, notified, "Skipping cover change: media not eligible" with step before-commit', async () => {
        const db = freshDb(1);
        const { outcome, storage, writtenKey, repository } = await runJob(db, {
            seq: 1,
            hooks: { duringModeration: () => void (db.row!.previews = ['users/u/media/m/other.webp', ...SAMPLES]) },
        });

        expect(outcome.ok).toBe(true);
        expect(storage.delete).toHaveBeenCalledWith(writtenKey);
        expect(repository.applyVideoCover).not.toHaveBeenCalled();
        expect(called('createOrUpdateUserNotificationJob')).toBe(1);
        const lines = linesNamed('Skipping cover change: media not eligible');
        expect(lines).toHaveLength(1);
        expect(level(lines[0])).toBe('info');
        expect(lines[0].extraInfo).toMatchObject({ media_id: MEDIA_ID, step: 'before-commit' });
    });

    it('AC-17: thumbnail moved while encoding -> applied on top of latest (previousKey, previews, previews_bytes from latest), "applied on moved keys" line', async () => {
        const RENAMED = 'users/u/media/renamed-preview-0.webp';
        const RENAMED_SAMPLES = ['users/u/media/renamed-preview-1.webp'];
        const db = freshDb(1);
        const { outcome, writtenKey, repository, storage } = await runJob(db, {
            seq: 1,
            hooks: {
                duringModeration: () => {
                    Object.assign(db.row!, {
                        thumbnail: RENAMED,
                        previews: [RENAMED, ...RENAMED_SAMPLES],
                        thumbnail_bytes: 80_000,
                        previews_bytes: 95_000,
                    });
                },
            },
        });

        expect(outcome.ok).toBe(true);
        const [, guard, data] = repository.applyVideoCover.mock.calls[0]!;
        expect(guard).toEqual({ expectedThumbnail: RENAMED, seq: 1 });
        expect(data.thumbnail).toBe(writtenKey);
        expect(data.previews).toEqual([writtenKey, ...RENAMED_SAMPLES]);
        expect(data.previews_bytes).toBe(95_000 - 80_000 + 70_000);
        expect(db.row!.thumbnail).toBe(writtenKey);
        expect(db.applied).toBe(1);
        const [scheduled] = (JobDispatcher.createDeleteReplacedMediaObjectJob as Mock).mock.calls[0]!;
        expect(scheduled).toEqual({ media_id: MEDIA_ID, path: RENAMED });
        expect(storage.delete).not.toHaveBeenCalledWith(PREVIOUS_COVER);
        const lines = linesNamed('Cover change applied on moved keys');
        expect(lines).toHaveLength(1);
        expect(level(lines[0])).toBe('info');
        expect(lines[0].extraInfo).toMatchObject({ media_id: MEDIA_ID, seq: 1, previous_path: RENAMED, step: 'rebase' });
    });
});

describe('AC-18: commit', () => {
    it('AC-18: a guarded success writes only through applyVideoCover with { expectedThumbnail: latest.thumbnail, seq } and stamps cover_applied_seq', async () => {
        const db = freshDb(1);
        const { outcome, repository, writtenKey } = await runJob(db, { seq: 1, seconds: 3.5 });

        expect(outcome.ok).toBe(true);
        expect(repository.applyVideoCover).toHaveBeenCalledTimes(1);
        expect(repository.updateById).not.toHaveBeenCalled();
        const [id, guard, data] = repository.applyVideoCover.mock.calls[0]!;
        expect(id).toBe(MEDIA_ID);
        expect(guard).toEqual({ expectedThumbnail: PREVIOUS_COVER, seq: 1 });
        expect(Object.keys(data).sort()).toEqual(
            ['aspect_ratio', 'previews', 'previews_bytes', 'shape', 'thumbnail', 'thumbnail_bytes', 'thumbnail_time_seconds'].sort(),
        );
        expect(data.thumbnail_time_seconds).toBe(3.5);
        expect(db.applied).toBe(1);
        expect(db.row!.thumbnail).toBe(writtenKey);
        expect(db.row!.previews[0]).toBe(writtenKey);
    });

    it('AC-18: side effects only after the commit, in order: delete-replaced, then SEO/storage/metrics/notify, then edge purge, then the success line', async () => {
        const order: string[] = [];
        for (const name of SIDE_EFFECTS) {
            (JobDispatcher[name] as unknown as Mock).mockImplementation(async () => void order.push(name));
        }
        const db = freshDb(1);
        const built = buildJob(db, { seq: 1 });
        built.repository.applyVideoCover.mockImplementationOnce(async (...args: [number, any, any]) => {
            order.push('commit');
            const fake = makeRepository(db, {});
            return fake.applyVideoCover(...args);
        });
        await built.processor.setVideoThumbnail();

        expect(order[0]).toBe('commit');
        expect(order[1]).toBe('createDeleteReplacedMediaObjectJob');
        expect(order.slice(2, 6).sort()).toEqual(
            ['createComputeUserMetricsJob', 'createInvalidateMediaSeoCacheJob', 'createOrUpdateUserNotificationJob', 'createStorageRequestJob'].sort(),
        );
        expect(order[6]).toBe('createPurgeArtistEdgeCacheJob');
        expect(order).toHaveLength(7);
        const success = linesNamed('Video cover changed');
        expect(success).toHaveLength(1);
        expect(level(success[0])).toBe('success');
        expect(success[0].extraInfo).toMatchObject({ media_id: MEDIA_ID, seq: 1 });
    });

    it('AC-18: applyVideoCover returning null -> newKey deleted and Error("Cover commit lost a race; retrying"), no side effects', async () => {
        const db = freshDb(1);
        const { outcome, storage, writtenKey } = await runJob(db, {
            seq: 1,
            hooks: { beforeCommit: () => void (db.row!.status = 'UPDATING') },
        });

        expect(outcome.ok).toBe(false);
        expect(!outcome.ok && outcome.error.message).toBe('Cover commit lost a race; retrying');
        expect(storage.delete).toHaveBeenCalledWith(writtenKey);
        noSideEffects();
        expect(db.applied).toBe(0);
    });

    it('AC-18: the retry after a lost race is classified by the early seq check (superseded -> silent)', async () => {
        const db = freshDb(1);
        await runJob(db, { seq: 1, hooks: { beforeCommit: () => void (db.requested = 2) } });
        entries = [];

        const retry = await runJob(db, { seq: 1, attemptsMade: 1 });

        expect(retry.outcome.ok).toBe(true);
        expect(retry.withVideo).not.toHaveBeenCalled();
        expect(linesNamed('Cover change superseded')[0].extraInfo).toMatchObject({ step: 'before-extract' });
        expect(called('createOrUpdateUserNotificationJob')).toBe(0);
    });
});

describe('AC-19: legacy payload without seq', () => {
    it('AC-19: applied unguarded (seq null), cover_applied_seq untouched, one legacy info line', async () => {
        const db = freshDb(5, 4);
        const { outcome, repository, writtenKey } = await runJob(db, { seq: undefined });

        expect(outcome.ok).toBe(true);
        expect(repository.findCoverSeq).not.toHaveBeenCalled();
        expect(repository.applyVideoCover.mock.calls[0]![1]).toEqual({ expectedThumbnail: PREVIOUS_COVER, seq: null });
        expect(db.row!.thumbnail).toBe(writtenKey);
        expect(db.applied).toBe(4);
        const legacy = linesNamed('Cover change without a sequence; applying unguarded');
        expect(legacy).toHaveLength(1);
        expect(level(legacy[0])).toBe('info');
        expect(legacy[0].extraInfo).toMatchObject({ media_id: MEDIA_ID, step: 'legacy-payload' });
    });

    it('AC-19: moderation-rejected always notifies, even if a newer pick exists', async () => {
        const db = freshDb(1);
        await runJob(db, { seq: undefined, isAllowed: false, hooks: { duringModeration: () => void (db.requested = 7) } });
        expect(called('createOrUpdateUserNotificationJob')).toBe(1);
    });

    it.each([0, -1, 1.5, '2'])('AC-19: a non-positive-integer seq (%s) is treated as legacy', async (seq) => {
        const db = freshDb(9);
        const { repository } = await runJob(db, { seq: seq as never });
        expect(repository.applyVideoCover.mock.calls[0]![1].seq).toBeNull();
    });
});

describe('AC-20: final failure', () => {
    const failingExtract = (db: Db, bumpTo?: number) => ({
        duringExtract: () => {
            if (bumpTo !== undefined) db.requested = bumpTo;
            throw new Error('ffmpeg exploded');
        },
    });

    it('AC-20: guarded and still the latest -> notifies; error line has seq and notified true', async () => {
        const db = freshDb(1);
        const { outcome } = await runJob(db, { seq: 1, attempts: 6, attemptsMade: 5, hooks: failingExtract(db) });

        expect(outcome.ok).toBe(true);
        expect(called('createOrUpdateUserNotificationJob')).toBe(1);
        const lines = linesNamed('Cover change failed; keeping the previous cover');
        expect(lines).toHaveLength(1);
        expect(level(lines[0])).toBe('error');
        expect(lines[0].extraInfo).toMatchObject({ media_id: MEDIA_ID, seq: 1, notified: true });
    });

    it('AC-20: guarded and superseded meanwhile -> no notification; notified false', async () => {
        const db = freshDb(1);
        const { outcome } = await runJob(db, { seq: 1, attempts: 6, attemptsMade: 5, hooks: failingExtract(db, 2) });

        expect(outcome.ok).toBe(true);
        expect(called('createOrUpdateUserNotificationJob')).toBe(0);
        expect(linesNamed('Cover change failed; keeping the previous cover')[0].extraInfo).toMatchObject({ seq: 1, notified: false });
    });

    it('AC-20: legacy job on its final attempt always notifies', async () => {
        const db = freshDb(1);
        await runJob(db, { seq: undefined, attempts: 6, attemptsMade: 5, hooks: failingExtract(db, 4) });
        expect(called('createOrUpdateUserNotificationJob')).toBe(1);
        expect(linesNamed('Cover change failed; keeping the previous cover')[0].extraInfo).toMatchObject({ notified: true });
    });

    it('AC-20: a non-final failure rethrows and does not notify', async () => {
        const db = freshDb(1);
        const { outcome } = await runJob(db, { seq: 1, attempts: 6, attemptsMade: 1, hooks: failingExtract(db) });
        expect(outcome.ok).toBe(false);
        expect(called('createOrUpdateUserNotificationJob')).toBe(0);
    });
});

describe('AC-21: two picks, seq 1 and seq 2, in any order', () => {
    /** The api claimed both picks: seq 1 at second 1, seq 2 at second 2. */
    const PICK = { 1: 1, 2: 2 } as const;

    const expectSeq2Won = (db: Db, seq2Key: string | undefined) => {
        expect(seq2Key).toBeDefined();
        expect(db.row!.thumbnail).toBe(seq2Key);
        expect(db.row!.previews[0]).toBe(seq2Key);
        expect(db.row!.thumbnail_time_seconds).toBe(PICK[2]);
        expect(db.applied).toBe(2);
        expect(db.requested).toBe(2);
        expect(called('createOrUpdateUserNotificationJob')).toBe(1);
    };

    it('AC-21: seq 1 runs first, then seq 2', async () => {
        const db = freshDb(2);
        const first = await runJob(db, { seq: 1, seconds: PICK[1] });
        const second = await runJob(db, { seq: 2, seconds: PICK[2] });
        expect(first.withVideo).not.toHaveBeenCalled();
        expectSeq2Won(db, second.writtenKey);
    });

    it('AC-21: seq 2 runs first, then seq 1', async () => {
        const db = freshDb(2);
        const second = await runJob(db, { seq: 2, seconds: PICK[2] });
        const first = await runJob(db, { seq: 1, seconds: PICK[1] });
        expect(first.repository.applyVideoCover).not.toHaveBeenCalled();
        expectSeq2Won(db, second.writtenKey);
    });

    it('AC-21: seq 2 is claimed while seq 1 is being moderated; seq 1 drops before commit, then seq 2 applies', async () => {
        const db = freshDb(1);
        const first = await runJob(db, { seq: 1, seconds: PICK[1], hooks: { duringModeration: () => void (db.requested = 2) } });
        const second = await runJob(db, { seq: 2, seconds: PICK[2] });
        expect(first.storage.delete).toHaveBeenCalledWith(first.writtenKey);
        expectSeq2Won(db, second.writtenKey);
    });

    it('AC-21: seq 1 loses the commit race, seq 2 applies, then seq 1 is retried and stays silent', async () => {
        const db = freshDb(1);
        const first = await runJob(db, { seq: 1, seconds: PICK[1], hooks: { beforeCommit: () => void (db.requested = 2) } });
        expect(first.outcome.ok).toBe(false);
        const second = await runJob(db, { seq: 2, seconds: PICK[2] });
        const retry = await runJob(db, { seq: 1, seconds: PICK[1], attemptsMade: 1 });
        expect(retry.outcome.ok).toBe(true);
        expect(retry.withVideo).not.toHaveBeenCalled();
        expectSeq2Won(db, second.writtenKey);
    });

    it('AC-21: seq 1 attempt (already superseded), seq 2 applies, seq 1 retry stays silent', async () => {
        const db = freshDb(2);
        const firstAttempt = await runJob(db, {
            seq: 1,
            seconds: PICK[1],
            hooks: { duringExtract: () => { throw new Error('transient'); } },
        });
        // seq 1 was already superseded when it first ran, so it never got to extract.
        expect(firstAttempt.outcome.ok).toBe(true);
        const second = await runJob(db, { seq: 2, seconds: PICK[2] });
        const retry = await runJob(db, { seq: 1, seconds: PICK[1], attemptsMade: 1 });
        expect(retry.withVideo).not.toHaveBeenCalled();
        expectSeq2Won(db, second.writtenKey);
    });

    it('AC-21: seq 2 then seq 1 writes exactly one superseded line and one notification', async () => {
        const db = freshDb(2);
        const second = await runJob(db, { seq: 2, seconds: PICK[2] });
        const first = await runJob(db, { seq: 1, seconds: PICK[1] });
        expect(first.withVideo).not.toHaveBeenCalled();
        expectSeq2Won(db, second.writtenKey);
        // Every superseded run stayed silent.
        expect(linesNamed('Cover change superseded')).toHaveLength(1);
    });
});
