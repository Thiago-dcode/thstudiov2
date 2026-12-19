import { messageJob } from '../../__tests__/message-job';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import {
    FactoryCompressService,
    MediaInputError,
    MODERATION_SAMPLE_MAX_EDGE_PX,
} from '@repo/media-compute/services/compress-service';
import { UserLimits } from '@repo/common-lib/utils/user-limits';
import { MediaHelper } from '@repo/common-lib/utils/media';
import { MediaProcessor } from '../media.processor';
import { fakeMediaCompute, type FakeMediaComputeOptions } from './fake-media-compute';

/**
 * Plan `private-originals-until-moderated`, worker side (AC-6 to AC-18, AC-24).
 *
 * The compute fake records every source fetch and every step that would write to the public store
 * (`publish:*`). The moderation and storage boundaries below push into the same log, so the order
 * of "verdict" vs "first public write" can be read straight off it.
 */

const U = '0b8d5d0e-3c0f-4a43-9b62-7f3f0a6a1c11';
const M = '5f0c1a7e-9d0b-4c58-8a3e-2b1f6d4e9a22';
const UPLOAD = '7a2e4c1d-6b3f-4e8a-9c5d-1f0e2d3c4b33';
const ORIGINAL_KEY = `originals/${U}/${M}/${UPLOAD}`;

const base = {
    id: 21,
    public_id: M,
    user_id: 2,
    status: 'UPLOADING' as const,
    compression_level: 'HIGH' as const,
    // New flow: the API leaves `url` NULL until the worker commits COMPLETED.
    url: null as string | null,
    thumbnail_time_seconds: null,
};
type MediaType = 'IMAGE' | 'GIF' | 'VIDEO';
const PATHS: Record<MediaType, string> = {
    IMAGE: `users/${U}/media/${M}/photo.webp`,
    GIF: `users/${U}/media/${M}/anim.gif`,
    VIDEO: `users/${U}/media/${M}/hero.mp4`,
};
const mediaOf = (media_type: MediaType, extra: Record<string, unknown> = {}) => ({ ...base, media_type, ...extra });
const newFlowSource = (media_type: MediaType) => ({ original_key: ORIGINAL_KEY, media_path: PATHS[media_type] });

type LogCall = { level: string; message: string; fields: Record<string, unknown> | undefined };

type BuildOptions = {
    media: ReturnType<typeof mediaOf>;
    /** `undefined` = no `source` in the payload (AC-15 guard). */
    source?: { original_key: string; media_path: string } | undefined;
    isAllowed?: boolean;
    withinQuota?: boolean;
    compute?: FakeMediaComputeOptions;
    /** Reuse one compute across attempts (AC-10). */
    fake?: ReturnType<typeof fakeMediaCompute>;
    attemptsMade?: number;
    attempts?: number;
    generateMetadata?: boolean;
    /** Successive `findOneByColumn` results; the last one repeats. Default: the live, unfinished row. */
    rows?: (Record<string, unknown> | null)[];
    privateDelete?: () => Promise<boolean>;
    findByUserId?: ReturnType<typeof vi.fn>;
};

const build = ({
    media,
    source,
    isAllowed = true,
    withinQuota = true,
    compute = {},
    fake: sharedFake,
    attemptsMade = 0,
    attempts = 3,
    generateMetadata = false,
    rows,
    privateDelete,
    findByUserId,
}: BuildOptions) => {
    vi.spyOn(UserLimits, 'storageSize').mockReturnValue(withinQuota);
    // Two computes, as the worker builds them: `uploads` reads the private bucket, `published` the
    // public one. Separate fakes, so a spec can tell which one a job used.
    const fake = sharedFake ?? fakeMediaCompute(compute);
    const publishedFake = fakeMediaCompute();
    const pick = (f: ReturnType<typeof fakeMediaCompute>) => ({
        withVideo: f.compute.withVideo,
        withImage: f.compute.withImage,
        withGif: f.compute.withGif,
    });
    const computes = { uploads: vi.fn(() => pick(fake)), published: pick(publishedFake) };
    const { calls } = fake;
    const real = FactoryCompressService.create({ driver: 'sharp' });

    const storageService = {
        write: vi.fn(async () => {
            calls.push('public:write');
            return true;
        }),
        uploadFile: vi.fn(async () => {
            calls.push('public:upload-file');
            return true;
        }),
        delete: vi.fn(async (_key: string) => true),
        deleteDirectory: vi.fn(async () => true),
        getUrl: vi.fn(async (path: string) => `https://cdn.test/${path}?X-Amz-Signature=abc`),
        getBuffer: vi.fn(),
        exists: vi.fn(async () => true),
    };
    const privateStore = {
        delete: vi.fn(privateDelete ?? (async (_key: string) => true)),
        deleteDirectory: vi.fn(async () => true),
        getUrl: vi.fn(async (path: string) => `https://private.test/${path}?X-Amz-Signature=abc`),
        getBuffer: vi.fn(),
    };
    const privateStorage = vi.fn(() => privateStore);

    const aiService = {
        moderateContent: vi.fn(async (_input: string | string[]) => {
            calls.push('moderate');
            return {
                moderation: { is_allowed: isAllowed, severity: isAllowed ? 0 : 9, reason: 'Nudity is not allowed' },
            };
        }),
    };

    const liveRow = { ...media, completed_at: null, blocked_at: null };
    const sequence = rows ?? [liveRow];
    let read = 0;
    const mediaRepository = {
        findOneByColumn: vi.fn(async () => sequence[Math.min(read++, sequence.length - 1)]),
        // The storage lock and usage sum, run straight through: the real ones need a database.
        withStorageLock: vi.fn(async (_userId: number, fn: () => Promise<unknown>) => fn()),
        sumStorageBytes: vi.fn().mockResolvedValue(0),
        updateById: vi.fn(async (_id: number, data: Record<string, unknown>) => ({ ...media, blocked_at: null, ...data })),
        countCompletedByUser: vi.fn().mockResolvedValue(1),
    };

    const logs: LogCall[] = [];
    const logFor = vi.fn((operation: string) => {
        const at = (level: string) => (message: string, fields?: Record<string, unknown>) => {
            logs.push({ level, message, fields: { ...fields, operation } });
        };
        return {
            info: at('info'),
            warn: at('warn'),
            error: at('error'),
            critical: at('critical'),
            success: at('success'),
            debug: at('debug'),
        };
    });

    const extraData = { findByUserId: findByUserId ?? vi.fn().mockResolvedValue({ storage_used_mb: 0 }) };

    const processor = new MediaProcessor(
        messageJob({
            name: 'process-media',
            data: { media, generate_metadata: generateMetadata, ...(source ? { source } : {}) },
            opts: { attempts },
            attemptsMade,
        }),
        storageService as any,
        { config: { driver: 'sharp' }, getSizeCompressed: real.getSizeCompressed.bind(real) } as any,
        aiService as any,
        mediaRepository as any,
        extraData as any,
        {
            findUserActivePlan: vi.fn().mockResolvedValue(null),
            findFreePlan: vi.fn().mockResolvedValue({ name: 'Free', storage_limit_mb: 1 }),
        } as any,
        logFor as any,
        { record: vi.fn().mockResolvedValue(false) } as any,
        computes as any,
        privateStorage as any,
    );

    const update = (status: string) =>
        mediaRepository.updateById.mock.calls.find(([, data]) => data.status === status)?.[1];
    const updateCallIndex = (status: string) =>
        mediaRepository.updateById.mock.calls.findIndex(([, data]) => data.status === status);
    const moderationInputs = () =>
        aiService.moderateContent.mock.calls.flatMap(([input]) => (Array.isArray(input) ? input : [input]));
    const linesFor = (message: string) => logs.filter((line) => line.message === message);

    return {
        processor,
        ...fake,
        computes,
        publishedFake,
        calls,
        storageService,
        privateStore,
        privateStorage,
        aiService,
        mediaRepository,
        extraData,
        logs,
        logFor,
        update,
        updateCallIndex,
        moderationInputs,
        linesFor,
    };
};

const PUBLISH = /^publish:|^public:/;
const firstPublicWrite = (calls: string[]) => calls.findIndex((call) => PUBLISH.test(call));

beforeEach(() => {
    for (const name of [
        'createOrUpdateUserNotificationJob',
        'createStorageRequestJob',
        'createComputeUserMetricsJob',
        'createUpdateProfileStatusJob',
        'createPurgeArtistEdgeCacheJob',
        'createGenerateMediaMetadataAndNotifyJob',
    ] as const) {
        vi.spyOn(JobDispatcher, name).mockResolvedValue(undefined as never);
    }
});
afterEach(() => vi.restoreAllMocks());

const TYPES: MediaType[] = ['IMAGE', 'GIF', 'VIDEO'];
const withFn = { IMAGE: 'withImage', GIF: 'withGif', VIDEO: 'withVideo' } as const;

describe('MediaProcessor.processMedia: private originals (new-flow jobs)', () => {
    describe('AC-6: the source is read only from the private store', () => {
        it.each(TYPES)('AC-6: %s is fetched through the uploads (private) compute at original_key, with no getUrl or getBuffer', async (type) => {
            const t = build({ media: mediaOf(type), source: newFlowSource(type) });

            await t.processor.processMedia();

            expect(t.computes.uploads).toHaveBeenCalled();
            const fn = t.compute[withFn[type]];
            expect(fn).toHaveBeenCalledTimes(1);
            expect(fn).toHaveBeenCalledWith(ORIGINAL_KEY, expect.any(Function));
            for (const other of TYPES.filter((x) => x !== type)) {
                expect(t.compute[withFn[other]]).not.toHaveBeenCalled();
            }
            // Never the public-bucket compute.
            for (const any of TYPES) expect(t.publishedFake.compute[withFn[any]]).not.toHaveBeenCalled();
            expect(t.storageService.getUrl).not.toHaveBeenCalled();
            expect(t.privateStore.getUrl).not.toHaveBeenCalled();
            expect(t.storageService.getBuffer).not.toHaveBeenCalled();
            expect(t.privateStore.getBuffer).not.toHaveBeenCalled();
            expect(t.calls[0]).toBe(`fetch:${type.toLowerCase()}`);
        });
    });

    describe('AC-7: moderation sees only data: URLs, and nothing public is written before the verdict', () => {
        it('AC-7: an image is judged on one JPEG moderation sample at the 2048 px cap, before any publish', async () => {
            const t = build({ media: mediaOf('IMAGE'), source: newFlowSource('IMAGE') });

            await t.processor.processMedia();

            expect(t.image.moderationSample).toHaveBeenCalledWith(MODERATION_SAMPLE_MAX_EDGE_PX);
            expect(MODERATION_SAMPLE_MAX_EDGE_PX).toBe(2048);
            expect(t.aiService.moderateContent).toHaveBeenCalledTimes(1);
            const [input] = t.aiService.moderateContent.mock.calls[0]!;
            expect(input).toBe(`data:image/jpeg;base64,${Buffer.from('still-sample').toString('base64')}`);
            const moderateAt = t.calls.indexOf('moderate');
            expect(moderateAt).toBeGreaterThan(-1);
            expect(firstPublicWrite(t.calls)).toBeGreaterThan(moderateAt);
            expect(t.calls.slice(0, moderateAt)).toEqual(['fetch:image', 'sample:still']);
        });

        it('AC-7: a video is judged on its frames as WebP data URLs in one call, and frames are published only after it', async () => {
            const t = build({ media: mediaOf('VIDEO'), source: newFlowSource('VIDEO') });

            await t.processor.processMedia();

            expect(t.aiService.moderateContent).toHaveBeenCalledTimes(1);
            const [input] = t.aiService.moderateContent.mock.calls[0]!;
            expect(input).toEqual([0, 1, 2].map(
                (i) => `data:image/webp;base64,${Buffer.from(`frame-${i}`).toString('base64')}`,
            ));
            const moderateAt = t.calls.indexOf('moderate');
            expect(t.calls.slice(0, moderateAt)).toEqual(['fetch:video', 'sample:frames']);
            expect(firstPublicWrite(t.calls)).toBe(moderateAt + 1);
            expect(t.calls[moderateAt + 1]).toBe('publish:frames');
        });

        it('AC-7: a multi-frame GIF is judged on its sampled frames as JPEG data URLs', async () => {
            const frames = [Buffer.from('gif-a'), Buffer.from('gif-b'), Buffer.from('gif-c')];
            const t = build({ media: mediaOf('GIF'), source: newFlowSource('GIF'), compute: { sampleFrames: frames } });

            await t.processor.processMedia();

            const [input] = t.aiService.moderateContent.mock.calls[0]!;
            expect(input).toEqual(frames.map((f) => `data:image/jpeg;base64,${f.toString('base64')}`));
            expect(t.gif.moderationSample).not.toHaveBeenCalled();
            expect(firstPublicWrite(t.calls)).toBeGreaterThan(t.calls.indexOf('moderate'));
        });

        it('AC-7: a single-frame GIF is judged on one JPEG moderation sample', async () => {
            const t = build({ media: mediaOf('GIF'), source: newFlowSource('GIF'), compute: { sampleFrames: [] } });

            await t.processor.processMedia();

            expect(t.gif.moderationSample).toHaveBeenCalledWith(MODERATION_SAMPLE_MAX_EDGE_PX);
            const [input] = t.aiService.moderateContent.mock.calls[0]!;
            expect(input).toBe(`data:image/jpeg;base64,${Buffer.from('still-sample').toString('base64')}`);
            expect(firstPublicWrite(t.calls)).toBeGreaterThan(t.calls.indexOf('moderate'));
        });

        it.each(TYPES)('AC-7: every moderation input of a %s starts with data:, and no storage write precedes the verdict', async (type) => {
            const t = build({ media: mediaOf(type), source: newFlowSource(type) });

            await t.processor.processMedia();

            const inputs = t.moderationInputs();
            expect(inputs.length).toBeGreaterThan(0);
            for (const input of inputs) expect(input.startsWith('data:image/')).toBe(true);
            // The processor never writes to either bucket directly on this path.
            expect(t.storageService.write).not.toHaveBeenCalled();
            expect(t.storageService.uploadFile).not.toHaveBeenCalled();
            expect(t.storageService.getUrl).not.toHaveBeenCalled();
        });
    });

    describe('AC-8: a rejected upload writes nothing public', () => {
        it.each(TYPES)('AC-8: a rejected %s publishes nothing, fails with the model reason, deletes the original once and notifies', async (type) => {
            const t = build({ media: mediaOf(type), source: newFlowSource(type), isAllowed: false });

            await t.processor.processMedia();

            expect(t.calls.filter((call) => PUBLISH.test(call))).toEqual([]);
            expect(t.storageService.write).not.toHaveBeenCalled();
            expect(t.storageService.uploadFile).not.toHaveBeenCalled();
            if (type === 'VIDEO') {
                expect(t.video.publishFrames).not.toHaveBeenCalled();
                expect(t.video.optimizeForWeb).not.toHaveBeenCalled();
                expect(t.video.generatePreview).not.toHaveBeenCalled();
            }
            expect(t.update('FAILED')).toMatchObject({ failed_reason: 'Nudity is not allowed' });
            expect(t.update('COMPLETED')).toBeUndefined();
            expect(t.privateStore.delete).toHaveBeenCalledTimes(1);
            expect(t.privateStore.delete).toHaveBeenCalledWith(ORIGINAL_KEY);
            expect(t.privateStore.deleteDirectory).not.toHaveBeenCalled();
            // The original is never deleted from the PUBLIC store (it was never there).
            expect(t.storageService.delete).not.toHaveBeenCalledWith(ORIGINAL_KEY);
            expect(JobDispatcher.createOrUpdateUserNotificationJob).toHaveBeenCalledWith(
                { type: 'CREATE_UPDATE_MEDIA', user_id: 2, entity_id: 21, read_at: null },
                expect.anything(),
            );
        });
    });

    describe('AC-9: approved outputs go to the keys derived from media_path, then the original goes', () => {
        it('AC-9: an approved image writes the media and its thumbnail, completes with url = media_path, then deletes the original once', async () => {
            const mediaPath = PATHS.IMAGE;
            const t = build({ media: mediaOf('IMAGE'), source: newFlowSource('IMAGE'), generateMetadata: true });

            await t.processor.processMedia();

            expect(t.image.makeThumbnail).toHaveBeenCalledWith(`users/${U}/media/${M}/photo-thumbnail.webp`, expect.anything());
            expect(t.image.optimizeForWeb).toHaveBeenCalledWith(mediaPath, expect.anything());
            expect(t.update('COMPLETED')).toMatchObject({
                url: mediaPath,
                thumbnail: `users/${U}/media/${M}/photo-thumbnail.webp`,
                extension: 'webp',
                bytes: 1_549_897,
                thumbnail_bytes: 5_584,
                previews: null,
                video_preview: null,
                failed_reason: null,
                completed_at: expect.any(Date),
            });
            const billed = (JobDispatcher.createStorageRequestJob as any).mock.calls.map(([job]: any) => job.path);
            expect(billed).toEqual([mediaPath, `users/${U}/media/${M}/photo-thumbnail.webp`]);
            expect(JobDispatcher.createComputeUserMetricsJob).toHaveBeenCalledWith(2, expect.anything());
            expect(JobDispatcher.createUpdateProfileStatusJob).toHaveBeenCalledWith(
                { user_id: 2, fields: { has_media: true } },
                expect.anything(),
            );
            expect(JobDispatcher.createPurgeArtistEdgeCacheJob).toHaveBeenCalled();
            expect(JobDispatcher.createGenerateMediaMetadataAndNotifyJob).toHaveBeenCalledWith(
                { media_id: 21, user_id: 2 },
                expect.anything(),
            );
            expect(t.privateStore.delete).toHaveBeenCalledTimes(1);
            expect(t.privateStore.delete).toHaveBeenCalledWith(ORIGINAL_KEY);
            // After the COMPLETED commit, not before it.
            const completedAt = t.mediaRepository.updateById.mock.invocationCallOrder[t.updateCallIndex('COMPLETED')]!;
            expect(t.privateStore.delete.mock.invocationCallOrder[0]).toBeGreaterThan(completedAt);
            // Nothing is deleted from the public store on success.
            expect(t.storageService.delete).not.toHaveBeenCalled();
        });

        it('AC-9: an approved video writes frames at previewScreenshotPath(media_path, i), and thumbnail === previews[0]', async () => {
            const mediaPath = PATHS.VIDEO;
            const t = build({ media: mediaOf('VIDEO'), source: newFlowSource('VIDEO') });

            await t.processor.processMedia();

            const frameKeys = [0, 1, 2].map((i) => MediaHelper.previewScreenshotPath(mediaPath, i));
            expect(frameKeys[0]).toBe(`users/${U}/media/${M}/hero-preview-0.webp`);
            expect(t.video.optimizeForWeb).toHaveBeenCalledWith(mediaPath, expect.anything());
            const completed = t.update('COMPLETED')!;
            expect(completed).toMatchObject({
                url: mediaPath,
                extension: 'mp4',
                thumbnail: frameKeys[0],
                previews: frameKeys,
                previews_bytes: 108_000,
                // Short video: its own preview.
                video_preview: mediaPath,
                video_preview_bytes: null,
                duration_seconds: 4,
            });
            expect(completed.thumbnail).toBe((completed.previews as string[])[0]);
            const billed = (JobDispatcher.createStorageRequestJob as any).mock.calls.map(([job]: any) => job.path);
            expect(billed).toEqual([mediaPath, ...frameKeys]);
            expect(t.privateStore.delete).toHaveBeenCalledTimes(1);
            expect(t.privateStore.delete).toHaveBeenCalledWith(ORIGINAL_KEY);
        });

        it('AC-9: a long approved video encodes its preview clip at videoPreviewPath(media_path) and bills it', async () => {
            const mediaPath = PATHS.VIDEO;
            const t = build({
                media: mediaOf('VIDEO'),
                source: newFlowSource('VIDEO'),
                compute: { optimizedVideo: { durationSeconds: 120, size: 40_000_000 } },
            });

            await t.processor.processMedia();

            const clip = MediaHelper.videoPreviewPath(mediaPath);
            expect(t.video.generatePreview).toHaveBeenCalledWith(clip, expect.anything());
            expect(t.update('COMPLETED')).toMatchObject({ video_preview: clip, video_preview_bytes: 3_000_000 });
            expect(JobDispatcher.createStorageRequestJob).toHaveBeenCalledWith(
                { path: clip, bytes: 3_000_000, user_id: 2 },
                expect.anything(),
            );
            expect(t.privateStore.delete).toHaveBeenCalledTimes(1);
        });

        it('AC-9: an approved GIF is written to media_path (.gif) with a WebP thumbnail', async () => {
            const t = build({ media: mediaOf('GIF'), source: newFlowSource('GIF') });

            await t.processor.processMedia();

            expect(t.gif.optimizeForWeb).toHaveBeenCalledWith(PATHS.GIF, expect.anything());
            expect(t.gif.makeThumbnail).toHaveBeenCalledWith(`users/${U}/media/${M}/anim-thumbnail.webp`, expect.anything());
            expect(t.update('COMPLETED')).toMatchObject({ url: PATHS.GIF, extension: 'gif' });
            expect(t.privateStore.delete).toHaveBeenCalledTimes(1);
        });
    });

    describe('AC-10: a retry recompresses the private original, never the compressed output', () => {
        it.each(['IMAGE', 'GIF'] as const)('AC-10: %s: checkUserLimits throws on attempt 1, attempt 2 re-reads original_key through the uploads compute', async (type) => {
            const fake = fakeMediaCompute();
            const findByUserId = vi.fn()
                .mockRejectedValueOnce(new Error('connection reset'))
                .mockResolvedValue({ storage_used_mb: 0 });

            const first = build({ media: mediaOf(type), source: newFlowSource(type), fake, findByUserId, attemptsMade: 0 });
            await expect(first.processor.processMedia()).rejects.toThrow('connection reset');

            // The output was uploaded before the quota read failed.
            expect(fake.calls).toContain('publish:media');
            expect(first.update('FAILED')).toBeUndefined();
            expect(first.update('COMPLETED')).toBeUndefined();
            expect(first.privateStore.delete).not.toHaveBeenCalled();

            const second = build({ media: mediaOf(type), source: newFlowSource(type), fake, findByUserId, attemptsMade: 1 });
            await second.processor.processMedia();

            const fn = fake.compute[withFn[type]];
            expect(fn).toHaveBeenCalledTimes(2);
            for (const [key] of fn.mock.calls) {
                expect(key).toBe(ORIGINAL_KEY);
                expect(key).not.toBe(PATHS[type]);
            }
            expect(first.computes.uploads).toHaveBeenCalled();
            expect(second.computes.uploads).toHaveBeenCalled();
            for (const t of [first, second]) {
                expect(t.publishedFake.compute[withFn[type]]).not.toHaveBeenCalled();
            }
            expect(second.update('COMPLETED')).toMatchObject({ url: PATHS[type] });
            expect(second.privateStore.delete).toHaveBeenCalledTimes(1);
            expect(second.privateStore.delete).toHaveBeenCalledWith(ORIGINAL_KEY);
        });
    });

    describe('AC-12: final attempt or permanent error', () => {
        it('AC-12: a final-attempt failure marks FAILED, deletes every registered public key, and deletes the original', async () => {
            const t = build({
                media: mediaOf('IMAGE'),
                source: newFlowSource('IMAGE'),
                compute: { error: new Error('download timed out') },
                attemptsMade: 2,
                attempts: 3,
            });

            await t.processor.processMedia();

            expect(t.update('FAILED')).toMatchObject({ failed_reason: 'download timed out' });
            const deleted = t.storageService.delete.mock.calls.map(([key]) => key);
            expect(deleted.sort()).toEqual([PATHS.IMAGE, `users/${U}/media/${M}/photo-thumbnail.webp`].sort());
            expect(t.privateStore.delete).toHaveBeenCalledTimes(1);
            expect(t.privateStore.delete).toHaveBeenCalledWith(ORIGINAL_KEY);
        });

        it('AC-12: a non-final failure rethrows and keeps the original and the row as they are', async () => {
            const t = build({
                media: mediaOf('IMAGE'),
                source: newFlowSource('IMAGE'),
                compute: { error: new Error('download timed out') },
                attemptsMade: 0,
                attempts: 3,
            });

            await expect(t.processor.processMedia()).rejects.toThrow('download timed out');
            expect(t.update('FAILED')).toBeUndefined();
            expect(t.privateStore.delete).not.toHaveBeenCalled();
            expect(t.storageService.delete).not.toHaveBeenCalled();
        });

        it('AC-12: a permanent input error on attempt 1 settles FAILED and deletes the original', async () => {
            const t = build({
                media: mediaOf('GIF'),
                source: newFlowSource('GIF'),
                compute: { error: new MediaInputError('Animation exceeds 400 megapixels') },
                attemptsMade: 0,
            });

            await t.processor.processMedia();

            expect(t.update('FAILED')).toMatchObject({ failed_reason: 'Animation exceeds 400 megapixels' });
            expect(t.storageService.delete).toHaveBeenCalledWith(PATHS.GIF);
            expect(t.storageService.delete).toHaveBeenCalledWith(`users/${U}/media/${M}/anim-thumbnail.webp`);
            expect(t.privateStore.delete).toHaveBeenCalledTimes(1);
            expect(t.privateStore.delete).toHaveBeenCalledWith(ORIGINAL_KEY);
        });

        it('AC-12: a video that fails on its final attempt after publishing frames deletes every frame key too', async () => {
            const t = build({
                media: mediaOf('VIDEO'),
                source: newFlowSource('VIDEO'),
                attemptsMade: 2,
                attempts: 3,
            });
            t.video.optimizeForWeb.mockRejectedValueOnce(new Error('ffmpeg timed out'));

            await t.processor.processMedia();

            const deleted = t.storageService.delete.mock.calls.map(([key]) => key);
            expect(deleted).toEqual(expect.arrayContaining([
                PATHS.VIDEO,
                ...[0, 1, 2].map((i) => MediaHelper.previewScreenshotPath(PATHS.VIDEO, i)),
            ]));
            // Only public keys go to the public store.
            expect(deleted.every((key) => key.startsWith('users/'))).toBe(true);
            expect(t.privateStore.delete).toHaveBeenCalledWith(ORIGINAL_KEY);
        });
    });

    describe('AC-13: skip paths delete only the job\'s own original', () => {
        it.each([
            ['the row is gone (tombstoned or deleted)', null],
            ['the row is already COMPLETED (redelivery)', { status: 'COMPLETED', completed_at: new Date('2026-12-10T00:00:00Z'), blocked_at: null }],
        ])('AC-13: when %s nothing is processed and original_key is deleted (never a prefix)', async (_label, row) => {
            const media = mediaOf('IMAGE');
            const t = build({
                media,
                source: newFlowSource('IMAGE'),
                rows: [row === null ? null : { ...media, ...row }],
            });

            await t.processor.processMedia();

            for (const type of TYPES) expect(t.compute[withFn[type]]).not.toHaveBeenCalled();
            expect(t.aiService.moderateContent).not.toHaveBeenCalled();
            expect(t.mediaRepository.updateById).not.toHaveBeenCalled();
            expect(t.privateStore.delete).toHaveBeenCalledTimes(1);
            expect(t.privateStore.delete).toHaveBeenCalledWith(ORIGINAL_KEY);
            expect(t.privateStore.deleteDirectory).not.toHaveBeenCalled();
            expect(t.storageService.delete).not.toHaveBeenCalled();
            expect(t.storageService.deleteDirectory).not.toHaveBeenCalled();
            expect(t.linesFor('Original deleted from private storage')[0]?.fields).toMatchObject({ reason: 'skipped' });
        });
    });

    describe('AC-14: a failed private delete after COMPLETED does not throw', () => {
        it.each([
            ['returns false', async () => false],
            ['throws', async () => { throw Object.assign(new Error('AccessDenied originals/secret'), { name: 'AccessDenied' }); }],
        ])('AC-14: when the delete %s the row stays COMPLETED and every follow-up still runs', async (_label, privateDelete) => {
            const t = build({
                media: mediaOf('IMAGE'),
                source: newFlowSource('IMAGE'),
                generateMetadata: true,
                privateDelete,
            });

            await expect(t.processor.processMedia()).resolves.toBeUndefined();

            expect(t.update('COMPLETED')).toBeDefined();
            expect(t.update('FAILED')).toBeUndefined();
            expect(t.storageService.delete).not.toHaveBeenCalled();
            expect(JobDispatcher.createStorageRequestJob).toHaveBeenCalledTimes(2);
            expect(JobDispatcher.createOrUpdateUserNotificationJob).toHaveBeenCalled();
            expect(JobDispatcher.createPurgeArtistEdgeCacheJob).toHaveBeenCalled();
            expect(JobDispatcher.createGenerateMediaMetadataAndNotifyJob).toHaveBeenCalled();

            const failures = t.linesFor('Could not delete original from private storage');
            expect(failures).toHaveLength(1);
            expect(failures[0]!.level).toBe('error');
            expect(failures[0]!.fields).toMatchObject({
                media_id: 21,
                step: 'delete-original',
                reason: 'completed',
                operation: 'create',
            });
            const text = JSON.stringify(failures);
            expect(text).not.toContain('originals/');
            expect(t.linesFor('Media processing follow-up failed after completion')).toHaveLength(0);
        });
    });

    describe('AC-15: payload keys outside the expected prefixes', () => {
        it.each([
            ['no source at all', undefined],
            ['original_key under uploads/', { original_key: `uploads/${U}/${UPLOAD}`, media_path: PATHS.IMAGE }],
            ['original_key without a prefix', { original_key: `${U}/${M}/${UPLOAD}`, media_path: PATHS.IMAGE }],
            ['original_key "originals" with no slash', { original_key: `originalsX/${U}/${M}/${UPLOAD}`, media_path: PATHS.IMAGE }],
            ['media_path outside users/', { original_key: ORIGINAL_KEY, media_path: `internal/backups/${M}.webp` }],
            ['media_path missing', { original_key: ORIGINAL_KEY, media_path: '' }],
        ])('AC-15: %s fails the media, deletes nothing in either bucket, and logs one critical line', async (_label, source) => {
            const t = build({ media: mediaOf('IMAGE'), source: source as any });

            await t.processor.processMedia();

            expect(t.update('FAILED')).toMatchObject({ failed_reason: 'Media has no storage path' });
            for (const type of TYPES) expect(t.compute[withFn[type]]).not.toHaveBeenCalled();
            // Nothing is read: neither the uploads compute nor the private store is even built.
            expect(t.computes.uploads).not.toHaveBeenCalled();
            expect(t.privateStorage).not.toHaveBeenCalled();
            expect(t.storageService.delete).not.toHaveBeenCalled();
            expect(t.storageService.deleteDirectory).not.toHaveBeenCalled();
            expect(t.privateStore.delete).not.toHaveBeenCalled();
            expect(t.privateStore.deleteDirectory).not.toHaveBeenCalled();

            const critical = t.logs.filter((line) => line.level === 'critical');
            expect(critical).toHaveLength(1);
            expect(critical[0]!.message).toBe('Media job source keys are invalid');
            expect(critical[0]!.fields).toMatchObject({ media_id: 21, step: 'validate-source', operation: 'create' });
            // The keys themselves are never logged.
            const text = JSON.stringify(t.logs);
            expect(text).not.toContain(UPLOAD);
            expect(text).not.toContain('internal/backups');
        });
    });

    describe('AC-16: the user deletes the media while it is processing', () => {
        it('AC-16: the original is deleted right after the commit, before the "no longer live" return; public outputs are left', async () => {
            const media = mediaOf('IMAGE');
            const t = build({
                media,
                source: newFlowSource('IMAGE'),
                // Pre-check: live. After the commit: gone.
                rows: [{ ...media, completed_at: null, blocked_at: null }, null],
            });

            await t.processor.processMedia();

            expect(t.update('COMPLETED')).toBeDefined();
            expect(t.privateStore.delete).toHaveBeenCalledTimes(1);
            expect(t.privateStore.delete).toHaveBeenCalledWith(ORIGINAL_KEY);
            const commit = t.mediaRepository.updateById.mock.invocationCallOrder[t.updateCallIndex('COMPLETED')]!;
            const del = t.privateStore.delete.mock.invocationCallOrder[0]!;
            const liveness = t.mediaRepository.findOneByColumn.mock.invocationCallOrder[1]!;
            expect(del).toBeGreaterThan(commit);
            expect(del).toBeLessThan(liveness);
            expect(t.linesFor('Skipping post-processing effects: media is no longer live')).toHaveLength(1);
            // Public outputs are left for hardDeleteTombstone.
            expect(t.storageService.delete).not.toHaveBeenCalled();
            expect(JobDispatcher.createStorageRequestJob).not.toHaveBeenCalled();
        });
    });

    describe('Storage lock: the quota check and the completing write are one step per user', () => {
        it('reads the usage from the media rows (leaving this media out), not from the lagging storage_used_mb', async () => {
            const storageSize = vi.spyOn(UserLimits, 'storageSize');
            const t = build({
                media: mediaOf('IMAGE'),
                source: newFlowSource('IMAGE'),
                // What the lagging metric still says: far below what the rows add up to.
                findByUserId: vi.fn().mockResolvedValue({ storage_used_mb: 0 }),
            });
            t.mediaRepository.sumStorageBytes.mockResolvedValue(5 * 1024 * 1024);

            await t.processor.processMedia();

            expect(t.mediaRepository.sumStorageBytes).toHaveBeenCalledWith(expect.any(Number), 21);
            expect(storageSize).toHaveBeenCalledWith(
                expect.objectContaining({ userExtraData: expect.objectContaining({ storage_used_mb: 5 }) }),
            );
        });

        it('runs the check and the COMPLETED write while the lock is held, and nothing else under it', async () => {
            const t = build({ media: mediaOf('IMAGE'), source: newFlowSource('IMAGE') });
            const events: string[] = [];
            t.mediaRepository.withStorageLock.mockImplementation(async (_userId: number, fn: () => Promise<unknown>) => {
                events.push('lock:enter');
                try {
                    return await fn();
                } finally {
                    events.push('lock:exit');
                }
            });
            t.mediaRepository.sumStorageBytes.mockImplementation(async () => {
                events.push('check');
                return 0;
            });
            t.mediaRepository.updateById.mockImplementation(async (_id: number, data: Record<string, unknown>) => {
                if (data.status === 'COMPLETED') events.push('write-completed');
                return { ...mediaOf('IMAGE'), ...data };
            });

            await t.processor.processMedia();

            expect(events).toEqual(['lock:enter', 'check', 'write-completed', 'lock:exit']);
        });

        it('a rejection leaves the lock before the media is marked FAILED and the outputs are removed', async () => {
            const t = build({ media: mediaOf('IMAGE'), source: newFlowSource('IMAGE'), withinQuota: false });
            let insideLock = false;
            let failedInsideLock: boolean | null = null;
            t.mediaRepository.withStorageLock.mockImplementation(async (_userId: number, fn: () => Promise<unknown>) => {
                insideLock = true;
                try {
                    return await fn();
                } finally {
                    insideLock = false;
                }
            });
            t.mediaRepository.updateById.mockImplementation(async (_id: number, data: Record<string, unknown>) => {
                if (data.status === 'FAILED') failedInsideLock = insideLock;
                return { ...mediaOf('IMAGE'), ...data };
            });

            await t.processor.processMedia();

            expect(t.update('FAILED')?.failed_reason).toMatch(/Media size limit exceeded/);
            expect(failedInsideLock).toBe(false);
        });
    });

    describe('Deviation: quota failure', () => {
        it('deviation: a quota rejection removes the outputs and deletes the original with reason "failed"', async () => {
            const t = build({ media: mediaOf('IMAGE'), source: newFlowSource('IMAGE'), withinQuota: false });

            await t.processor.processMedia();

            expect(t.update('FAILED')?.failed_reason).toMatch(/Media size limit exceeded/);
            expect(t.storageService.delete).toHaveBeenCalledWith(PATHS.IMAGE);
            expect(t.storageService.delete).toHaveBeenCalledWith(`users/${U}/media/${M}/photo-thumbnail.webp`);
            expect(t.privateStore.delete).toHaveBeenCalledTimes(1);
            expect(t.privateStore.delete).toHaveBeenCalledWith(ORIGINAL_KEY);
            expect(t.linesFor('Original deleted from private storage')[0]?.fields).toMatchObject({ reason: 'failed' });
        });
    });

    describe('AC-24: logging of a rejected new-flow upload', () => {
        it.each(['IMAGE', 'VIDEO'] as const)('AC-24: a rejected %s writes one Moderation result line and one deletion line, with no data or URLs', async (type) => {
            const t = build({ media: mediaOf(type), source: newFlowSource(type), isAllowed: false });

            await t.processor.processMedia();

            expect(t.logFor).toHaveBeenCalledWith('create');
            const moderation = t.linesFor('Moderation result');
            expect(moderation).toHaveLength(1);
            expect(moderation[0]!.level).toBe('info');
            expect(moderation[0]!.fields).toMatchObject({
                media_id: 21,
                public_id: M,
                is_allowed: false,
                severity: 9,
                moderation_input: type === 'VIDEO' ? 'frames' : 'sample',
                moderated_count: type === 'VIDEO' ? 3 : 1,
            });
            expect(moderation[0]!.fields).not.toHaveProperty('moderated_paths');

            const deleted = t.linesFor('Original deleted from private storage');
            expect(deleted).toHaveLength(1);
            expect(deleted[0]!.level).toBe('info');
            expect(deleted[0]!.fields).toMatchObject({ media_id: 21, step: 'delete-original', reason: 'rejected' });

            const text = JSON.stringify(t.logs);
            expect(text).not.toContain('data:');
            expect(text).not.toContain('base64');
            expect(text).not.toContain(Buffer.from('still-sample').toString('base64'));
            expect(text).not.toContain(Buffer.from('frame-0').toString('base64'));
            expect(text).not.toMatch(/https?:\/\//);
            expect(text).not.toContain('X-Amz-Signature');
            expect(text).not.toContain(ORIGINAL_KEY);
            expect(JSON.stringify(moderation)).not.toContain('users/');
        });

        it('AC-24: Process media job carries source_store: private', async () => {
            const t = build({ media: mediaOf('IMAGE'), source: newFlowSource('IMAGE') });

            await t.processor.processMedia();

            expect(t.linesFor('Process media job')[0]?.fields).toMatchObject({ source_store: 'private' });
        });
    });
});

describe('MediaProcessor: thumbnail, cover and replaced-object jobs never need the private store (AC-18)', () => {
    const throwingPrivate = vi.fn(() => {
        throw new Error('PRIVATE_BUCKET is not set');
    });
    const quietLog = (() => ({ info: vi.fn(), success: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn() })) as any;

    /** `published` reads the public bucket; `uploads` would need the private one, so it throws. */
    const publishedOnly = () => {
        const fake = fakeMediaCompute();
        const computes = {
            uploads: vi.fn(() => {
                throw new Error('PRIVATE_BUCKET is not set');
            }),
            published: {
                withVideo: fake.compute.withVideo,
                withImage: fake.compute.withImage,
                withGif: fake.compute.withGif,
            },
        };
        return { fake, computes };
    };

    beforeEach(() => {
        throwingPrivate.mockClear();
        for (const name of ['createInvalidateMediaSeoCacheJob', 'createDeleteReplacedMediaObjectJob'] as const) {
            vi.spyOn(JobDispatcher, name).mockResolvedValue(undefined as never);
        }
    });

    it.each(['IMAGE', 'GIF'] as const)('AC-18: regenerateThumbnail (%s) reads media.url through the published compute, without PRIVATE_BUCKET', async (media_type) => {
        const row = {
            ...base,
            media_type,
            status: 'COMPLETED' as const,
            completed_at: new Date('2026-12-01T00:00:00Z'),
            blocked_at: null,
            url: `users/${U}/media/${M}/photo.webp`,
            thumbnail: `users/${U}/media/${M}/photo-thumbnail.webp`,
            thumbnail_bytes: 9_000,
            previews: null,
        };
        const { fake, computes } = publishedOnly();
        const processor = new MediaProcessor(
            messageJob({ name: 'regenerate-media-thumbnail', data: { media_id: 21 } }),
            { exists: vi.fn().mockResolvedValue(true), delete: vi.fn().mockResolvedValue(true) } as any,
            {} as any,
            {} as any,
            { findOneByColumn: vi.fn().mockResolvedValue(row), updateById: vi.fn().mockResolvedValue(row) } as any,
            {} as any,
            {} as any,
            quietLog,
            { record: vi.fn() } as any,
            computes as any,
            throwingPrivate as any,
        );

        await processor.regenerateThumbnail();

        const fn = media_type === 'GIF' ? computes.published.withGif : computes.published.withImage;
        expect(fn).toHaveBeenCalledWith(row.url, expect.any(Function));
        expect(fake.calls[0]).toBe(`fetch:${media_type.toLowerCase()}`);
        expect(computes.uploads).not.toHaveBeenCalled();
        expect(throwingPrivate).not.toHaveBeenCalled();
    });

    it('AC-18: setVideoThumbnail reads media.url through the published compute, without PRIVATE_BUCKET', async () => {
        const thumb = `users/${U}/media/${M}/hero-preview-0.webp`;
        const row = {
            ...base,
            media_type: 'VIDEO' as const,
            status: 'COMPLETED' as const,
            completed_at: new Date('2026-12-01T00:00:00Z'),
            blocked_at: null,
            url: `users/${U}/media/${M}/hero.mp4`,
            thumbnail: thumb,
            thumbnail_bytes: 9_000,
            previews: [thumb, `users/${U}/media/${M}/hero-preview-1.webp`],
            previews_bytes: 18_000,
        };
        const { fake, computes } = publishedOnly();
        const storage = {
            exists: vi.fn().mockResolvedValue(true),
            delete: vi.fn().mockResolvedValue(true),
            getUrl: vi.fn(async (key: string) => `https://cdn.test/${key}`),
        };
        const processor = new MediaProcessor(
            messageJob({ name: 'set-video-thumbnail', data: { media_id: 21, thumbnail_time_seconds: 3 }, opts: { attempts: 3 }, attemptsMade: 0 }),
            storage as any,
            {} as any,
            { moderateContent: vi.fn().mockResolvedValue({ moderation: { is_allowed: true, severity: 0, reason: '' } }) } as any,
            { findOneByColumn: vi.fn().mockResolvedValue(row), updateById: vi.fn().mockResolvedValue(row), applyVideoCover: vi.fn().mockResolvedValue(row) } as any,
            {} as any,
            {} as any,
            quietLog,
            { record: vi.fn() } as any,
            computes as any,
            throwingPrivate as any,
        );

        await processor.setVideoThumbnail();

        expect(computes.published.withVideo).toHaveBeenCalledWith(row.url, expect.any(Function));
        expect(fake.video.extractFrameAt).toHaveBeenCalled();
        expect(computes.uploads).not.toHaveBeenCalled();
        expect(throwingPrivate).not.toHaveBeenCalled();
    });

    it('AC-18: deleteReplacedObject deletes in the public store without PRIVATE_BUCKET', async () => {
        const storage = { delete: vi.fn().mockResolvedValue(true) };
        const path = `users/${U}/media/${M}/hero-preview-0-abcd1234.webp`;
        const { computes } = publishedOnly();
        const processor = new MediaProcessor(
            messageJob({ name: 'delete-replaced-media-object', data: { media_id: 21, path } }),
            storage as any,
            {} as any,
            {} as any,
            { findOneByColumn: vi.fn().mockResolvedValue(null) } as any,
            {} as any,
            {} as any,
            quietLog,
            { record: vi.fn() } as any,
            computes as any,
            throwingPrivate as any,
        );

        await processor.deleteReplacedObject();

        expect(storage.delete).toHaveBeenCalledWith(path);
        expect(computes.uploads).not.toHaveBeenCalled();
        expect(throwingPrivate).not.toHaveBeenCalled();
    });
});
