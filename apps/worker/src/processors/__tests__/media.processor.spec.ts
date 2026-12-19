import { messageJob } from '../../__tests__/message-job';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import {
    compressionLevelToQuality,
    MediaInputError,
    THUMBNAIL_MAX_EDGE_PX,
    THUMBNAIL_QUALITY,
    THUMBNAIL_TARGET_BYTES,
    VIDEO_SAMPLE_FRAME_MAX_EDGE_PX,
    VIDEO_SAMPLE_FRAME_TARGET_BYTES,
} from '@repo/media-compute/services/compress-service';
import { FactoryCompressService } from '@repo/media-compute/services/compress-service';
import { EnumType } from '@repo/common-lib/constants/enums';
import { UserLimits } from '@repo/common-lib/utils/user-limits';
import { MediaProcessor } from '../media.processor';
import { fakeMediaCompute } from './fake-media-compute';

/**
 * Both cases here are the same production incident from opposite ends.
 *
 * BullMQ redelivered a media job whose lock had lapsed while the first attempt was still
 * transcoding. The second attempt re-ran the pipeline against storage the first attempt had
 * already rewritten: it read a source that had been deleted, failed with S3's "The specified
 * key does not exist.", and then - because the catch-all deletes `deletePaths` - deleted the
 * finished video and its thumbnail and reverted a COMPLETED row to FAILED. The upload itself
 * had succeeded; only the retry destroyed it.
 *
 * The redelivery is prevented elsewhere (worker `lockDuration`, Redis `noeviction`). These
 * assertions cover the processor holding the line if one happens anyway.
 */
describe('MediaProcessor.processMedia', () => {
    const media = {
        id: 21,
        public_id: 'd5cda095-c43f-4df5-bbea-e0d292188c26',
        user_id: 2,
        media_type: 'VIDEO' as const,
        status: 'UPLOADING' as const,
        compression_level: 'HIGH' as const,
        // `url` stays NULL until COMPLETED: the job names both keys instead.
        url: null,
    };
    const ORIGINAL = 'originals/u/m/upload-1';
    /** The payload's keys, for a media of this type. */
    const sourceFor = (mediaPath: string) => ({ original_key: ORIGINAL, media_path: mediaPath });
    const VIDEO_PATH = 'users/u/media/m/hero-drone-video.mp4';

    beforeEach(() => {
        // Same reason as the collection slug specs: the failure path notifies through
        // JobDispatcher, which opens a real BullMQ Redis connection and hangs the run.
        vi
            .spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob')
            .mockResolvedValue(undefined);
        vi.spyOn(JobDispatcher, 'createPurgeArtistEdgeCacheJob').mockResolvedValue(undefined);
    });

    const buildLogger = () => {
        const log = {
            info: vi.fn(),
            warn: vi.fn(),
            error: vi.fn(),
        };
        return { logger: (() => log) as any, log };
    };

    /** Only the collaborators these two paths actually reach need to behave. */
    const build = (
        currentRow: Record<string, unknown> | null,
        overrides: {
            storage?: Record<string, unknown>;
            /** Rejects the media download, the first thing the pipeline does. */
            computeError?: unknown;
            job?: { attempts?: number; attemptsMade?: number };
        } = {},
    ) => {
        const { logger, log } = buildLogger();
        const { compute: mediaCompute } = fakeMediaCompute({ error: overrides.computeError });
        const privateStorage = { delete: vi.fn().mockResolvedValue(true) };
        const storageService = {
            write: vi.fn().mockResolvedValue(true),
            delete: vi.fn().mockResolvedValue(true),
            getUrl: vi.fn().mockResolvedValue('https://cdn.test/x'),
            ...overrides.storage,
        };
        const mediaRepository = {
            findOneByColumn: vi.fn().mockResolvedValue(currentRow),
            // The storage lock and usage sum, run straight through: the real ones need a database.
            withStorageLock: vi.fn(async (_userId: number, fn: () => Promise<unknown>) => fn()),
            sumStorageBytes: vi.fn().mockResolvedValue(0),
            updateById: vi.fn().mockResolvedValue({ ...media, status: 'FAILED' }),
        };
        // `opts.attempts` / `attemptsMade` drive the catch-path retry gate: without them a
        // rethrown failure never engages BullMQ's backoff, and without them in the mock the
        // final-attempt FAILED path would crash reading `job.opts.attempts`.
        const job = messageJob({
            data: { media, generate_metadata: false, source: sourceFor(VIDEO_PATH) },
            opts: { attempts: overrides.job?.attempts ?? 1 },
            attemptsMade: overrides.job?.attemptsMade ?? 0,
        });

        const processor = new MediaProcessor(
            job,
            storageService as any,
            {} as any,
            {} as any,
            mediaRepository as any,
            {} as any,
            {} as any,
            logger,
            { record: vi.fn().mockResolvedValue(false) } as any,
            mediaCompute as any,
            () => privateStorage as any,
        );

        return { processor, storageService, privateStorage, mediaRepository, mediaCompute, log };
    };

    it('skips a job whose media an earlier attempt already completed', async () => {
        const { processor, storageService, mediaRepository, mediaCompute } = build({
            ...media,
            status: 'COMPLETED',
            completed_at: new Date('2026-09-05T10:47:46.692Z'),
            blocked_at: null,
        });

        await processor.processMedia();

        // The decisive one: never re-read the source, so the transcode is never redone.
        expect(mediaCompute.withVideo).not.toHaveBeenCalled();
        // ...and never touch the files the first attempt produced.
        expect(storageService.delete).not.toHaveBeenCalled();
        expect(storageService.write).not.toHaveBeenCalled();
        // ...and never revert the completed row.
        expect(mediaRepository.updateById).not.toHaveBeenCalled();
    });

    it('skips a job whose media row has since been deleted', async () => {
        const { processor, mediaRepository, mediaCompute } = build(null);

        await processor.processMedia();

        expect(mediaCompute.withVideo).not.toHaveBeenCalled();
        expect(mediaRepository.updateById).not.toHaveBeenCalled();
    });

    it('still marks a genuinely unfinished media FAILED and cleans its paths up', async () => {
        // The pre-completion failure path has to keep working: an upload that never finished
        // should not leave orphans in the bucket just because the guards were added.
        const notFound = Object.assign(new Error('The specified key does not exist.'), {
            name: 'NoSuchKey',
        });
        const { processor, storageService, mediaRepository } = build(
            { ...media, status: 'UPLOADING', completed_at: null, blocked_at: null },
            { computeError: notFound },
        );

        await processor.processMedia();

        expect(mediaRepository.updateById).toHaveBeenCalledWith(
            media.id,
            expect.objectContaining({
                status: 'FAILED',
                failed_reason: 'The specified key does not exist.',
                // FAILED and completed_at must never coexist. A retry failing after an earlier
                // attempt committed would otherwise leave the timestamp behind, and every reader
                // treating it as "this media is done" believes it - which is how a failed upload
                // reached the atelier grid. The media table has a CHECK constraint for the same
                // invariant, so leaving this out would now fail the write outright.
                completed_at: null,
            }),
        );
        expect(storageService.delete).toHaveBeenCalled();
    });

    it('rethrows on a non-final attempt so BullMQ can retry instead of marking FAILED', async () => {
        const notFound = Object.assign(new Error('The specified key does not exist.'), {
            name: 'NoSuchKey',
        });
        const { processor, storageService, mediaRepository, log } = build(
            { ...media, status: 'UPLOADING', completed_at: null, blocked_at: null },
            {
                computeError: notFound,
                // attempts: 3, attemptsMade: 0 → this is attempt 1 of 3, not the last one.
                job: { attempts: 3, attemptsMade: 0 },
            },
        );

        await expect(processor.processMedia()).rejects.toBe(notFound);

        // Leave the row and its files alone for the next attempt.
        expect(mediaRepository.updateById).not.toHaveBeenCalled();
        expect(storageService.delete).not.toHaveBeenCalled();
        // The worker job runner owns retry telemetry; this processor only rethrows.
        expect(log.warn).not.toHaveBeenCalledWith(
            'Media processing attempt failed; will retry',
            expect.anything(),
        );
    });

    /**
     * A media that could not be processed was retried the full three times. Each attempt
     * re-downloaded the source and paid OpenAI for another moderation verdict - billed to the
     * user's token usage - before reaching the identical error, so one unprocessable upload cost
     * three downloads and three vision calls to conclude what the first probe already knew.
     */
    describe('a failure the input itself decides', () => {
        const tooLong = new MediaInputError(
            'Video is too long: 903s, maximum is 600s',
        );

        const buildPermanent = () =>
            build(
                { ...media, status: 'UPLOADING', completed_at: null, blocked_at: null },
                {
                    computeError: tooLong,
                    // Attempt 1 of 3: the retry gate would normally rethrow here.
                    job: { attempts: 3, attemptsMade: 0 },
                },
            );

        it('fails the media immediately instead of spending the other two attempts', async () => {
            const { processor, mediaRepository, log } = buildPermanent();

            // Resolving rather than throwing is what tells BullMQ there is nothing to retry.
            await expect(processor.processMedia()).resolves.toBeUndefined();

            expect(mediaRepository.updateById).toHaveBeenCalledWith(
                media.id,
                expect.objectContaining({
                    status: 'FAILED',
                    // Verbatim: this is what the user reads, and it names the limit they hit.
                    failed_reason: tooLong.message,
                    completed_at: null,
                }),
            );
            expect(log.warn).not.toHaveBeenCalledWith(
                'Media processing attempt failed; will retry',
                expect.anything(),
            );
        });

        it('cleans the upload out of storage, since no later attempt needs it', async () => {
            const { processor, privateStorage } = buildPermanent();

            await processor.processMedia();

            expect(privateStorage.delete).toHaveBeenCalledWith(ORIGINAL);
        });

        it('never asks for an edge purge: a failed upload was never public', async () => {
            const { processor } = buildPermanent();

            await processor.processMedia();

            expect(JobDispatcher.createPurgeArtistEdgeCacheJob).not.toHaveBeenCalled();
        });

        it('still retries a transient failure carrying a permanent-looking message', async () => {
            // The guard keys on the error, not on the media: an S3 read that happens to fail
            // while the file is large is still worth another attempt.
            const transient = new Error('socket hang up');
            const { processor, storageService, mediaRepository } = build(
                { ...media, status: 'UPLOADING', completed_at: null, blocked_at: null },
                {
                    computeError: transient,
                    job: { attempts: 3, attemptsMade: 0 },
                },
            );

            await expect(processor.processMedia()).rejects.toBe(transient);

            expect(mediaRepository.updateById).not.toHaveBeenCalled();
            expect(storageService.delete).not.toHaveBeenCalled();
        });
    });

    /**
     * The compression level used to reach the image and GIF encoders as nothing at all: `optimize`
     * hardcoded a quality of 100 and let `targetSize` carry the level on its own. But the target
     * is a CEILING that a refine loop chases only on overshoot, and a GIF routinely lands far
     * under it - so the level changed nothing, and the same 18,488,331-byte upload came back as
     * 1,549,897 bytes at both VERY_LOW and HIGH.
     */
    describe('the compression level reaching the encoder', () => {
        const SOURCE_BYTES = 18_488_331;

        const buildGif = (level: EnumType<'COMPRESSION_LEVEL'>) => {
            const { logger } = buildLogger();
            const gifMedia = {
                ...media,
                media_type: 'GIF' as const,
                compression_level: level,
            };
            // The REAL `getSizeCompressed`, so this covers the target arithmetic and the quality
            // argument in one pass - the two halves of the bug were independent, and either one
            // alone was enough to make both levels produce the same file.
            const real = FactoryCompressService.create({ driver: 'sharp' });
            const compressService = {
                config: { driver: 'sharp' },
                getSizeCompressed: real.getSizeCompressed.bind(real),
            };
            const { compute: mediaCompute, gif } = fakeMediaCompute({
                sourceSize: SOURCE_BYTES,
                sampleFrames: [Buffer.from('frame-a'), Buffer.from('frame-b')],
            });
            const storageService = {
                write: vi.fn().mockResolvedValue(true),
                delete: vi.fn().mockResolvedValue(true),
                getUrl: vi.fn().mockResolvedValue('https://cdn.test/x'),
            };
            const aiService = {
                moderateContent: vi.fn().mockResolvedValue({
                    moderation: { is_allowed: true, severity: 0, reason: null },
                }),
            };
            const mediaRepository = {
                findOneByColumn: vi.fn().mockResolvedValue({
                    ...gifMedia,
                    completed_at: null,
                    blocked_at: null,
                }),
                // The storage lock and usage sum, run straight through: the real ones need a database.
                withStorageLock: vi.fn(async (_userId: number, fn: () => Promise<unknown>) => fn()),
                sumStorageBytes: vi.fn().mockResolvedValue(0),
                updateById: vi.fn().mockResolvedValue({
                    ...gifMedia,
                    status: 'COMPLETED',
                    completed_at: new Date(),
                    blocked_at: null,
                }),
            };
            const job = messageJob({
                data: {
                    media: gifMedia,
                    generate_metadata: false,
                    source: sourceFor('users/u/media/m/jigglypuff-ball.gif'),
                },
                opts: { attempts: 3 },
                attemptsMade: 0,
            });

            const processor = new MediaProcessor(
                job,
                storageService as any,
                compressService as any,
                aiService as any,
                mediaRepository as any,
                { findByUserId: vi.fn().mockResolvedValue({ storage_used_mb: 0 }) } as any,
                {
                    findUserActivePlan: vi.fn().mockResolvedValue(null),
                    findFreePlan: vi.fn().mockResolvedValue({ name: 'Free' }),
                } as any,
                logger,
                { record: vi.fn().mockResolvedValue(false) } as any,
                mediaCompute as any,
                () => ({ delete: vi.fn().mockResolvedValue(true) }) as any,
            );

            return { processor, gif, aiService };
        };

        beforeEach(() => {
            vi.spyOn(UserLimits, 'storageSize').mockReturnValue(true);
            vi
                .spyOn(JobDispatcher, 'createStorageRequestJob')
                .mockResolvedValue(undefined as never);
            vi
                .spyOn(JobDispatcher, 'createComputeUserMetricsJob')
                .mockResolvedValue(undefined as never);
            vi
                .spyOn(JobDispatcher, 'createUpdateProfileStatusJob')
                .mockResolvedValue(undefined as never);
            vi
                .spyOn(JobDispatcher, 'createPurgeArtistEdgeCacheJob')
                .mockResolvedValue(undefined as never);
        });

        afterEach(() => {
            vi.restoreAllMocks();
        });

        it('asks for an edge purge of the owner pages once the upload is COMPLETED', async () => {
            const { processor } = buildGif('HIGH');

            await processor.processMedia();

            expect(JobDispatcher.createPurgeArtistEdgeCacheJob).toHaveBeenCalledWith({ user_id: 2 }, expect.objectContaining({ service: 'worker' }));
        });

        it('moderates a GIF on frames sampled across the animation, not its first frame', async () => {
            const { processor, aiService } = buildGif('HIGH');

            await processor.processMedia();

            expect(aiService.moderateContent).toHaveBeenCalledWith(
                [
                    `data:image/jpeg;base64,${Buffer.from('frame-a').toString('base64')}`,
                    `data:image/jpeg;base64,${Buffer.from('frame-b').toString('base64')}`,
                ],
                expect.anything(),
                expect.objectContaining({ service: 'worker' }),
            );
        });

        it('passes the level as a real quality argument, not a hardcoded 100', async () => {
            const { processor, gif } = buildGif('HIGH');

            await processor.processMedia();

            expect(gif.optimizeForWeb).toHaveBeenCalledWith(expect.any(String), {
                targetSize: expect.any(Number),
                quality: compressionLevelToQuality('HIGH'),
            });
        });

        it('encodes the thumbnail at the media\'s own level, not a fixed quality', async () => {
            const { processor, gif } = buildGif('VERY_HIGH');

            await processor.processMedia();

            // The level is spent on the media itself; a tile at q40 is visibly blocky, and it is
            // the image on every grid card, OG share and sitemap entry.
            expect(gif.makeThumbnail).toHaveBeenCalledWith(expect.any(String), {
                targetSize: THUMBNAIL_TARGET_BYTES,
                quality: THUMBNAIL_QUALITY,
                maxEdgePx: THUMBNAIL_MAX_EDGE_PX,
            });
        });

        it('gives two levels two different targets and two different qualities', async () => {
            const loose = buildGif('VERY_LOW');
            const tight = buildGif('HIGH');

            await loose.processor.processMedia();
            await tight.processor.processMedia();

            const [, { targetSize: looseTarget, quality: looseQuality }] =
                loose.gif.optimizeForWeb.mock.calls[0]! as unknown as [string, { targetSize: number; quality: number }];
            const [, { targetSize: tightTarget, quality: tightQuality }] =
                tight.gif.optimizeForWeb.mock.calls[0]! as unknown as [string, { targetSize: number; quality: number }];

            // Both used to be equal: the target saturated a 5MB cap applied AFTER the ratio, and
            // the quality was the same literal either way.
            expect(tightTarget).toBeLessThan(looseTarget);
            expect(tightQuality).toBeLessThan(looseQuality);
        });
    });

    /**
     * A video stores `VIDEO_PREVIEW_FRAMES` stills and each is billed separately, so the frames
     * outweigh every other object the media owns put together. Only frame 0 is ever displayed -
     * it IS the thumbnail. The rest exist to be read by the moderation and SEO models, which is
     * why they must not be encoded as if a person were going to look at them.
     */
    describe('video frames', () => {
        /** Runs a video through the processor and returns what `extractVideoFrames` was asked for. */
        const captureFrameInput = async (level: EnumType<'COMPRESSION_LEVEL'>) => {
            const { logger } = buildLogger();
            const videoMedia = { ...media, compression_level: level };
            const compressService = {
                config: { driver: 'sharp' },
                getSizeCompressed: vi.fn().mockReturnValue(20_000_000),
            };
            // The fake's optimized video is under PREVIEW_TARGET_BYTES, so the video is its own
            // preview and this frame-focused test never reaches the preview encoder.
            const { compute: mediaCompute, video } = fakeMediaCompute();
            const processor = new MediaProcessor(
                messageJob({
                    data: { media: videoMedia, generate_metadata: false, source: sourceFor(VIDEO_PATH) },
                    opts: { attempts: 3 },
                    attemptsMade: 0,
                }),
                {
                    write: vi.fn().mockResolvedValue(true),
                    delete: vi.fn().mockResolvedValue(true),
                    getUrl: vi.fn().mockResolvedValue('https://cdn.test/x'),
                } as any,
                compressService as any,
                {
                    moderateContent: vi.fn().mockResolvedValue({
                        moderation: { is_allowed: true, severity: 0, reason: null },
                    }),
                } as any,
                {
                    findOneByColumn: vi
                        .fn()
                        .mockResolvedValue({ ...videoMedia, completed_at: null, blocked_at: null }),
                    // The storage lock and usage sum, run straight through: the real ones need a database.
                    withStorageLock: vi.fn(async (_userId: number, fn: () => Promise<unknown>) => fn()),
                    sumStorageBytes: vi.fn().mockResolvedValue(0),
                    updateById: vi.fn().mockResolvedValue({
                        ...videoMedia,
                        status: 'COMPLETED',
                        completed_at: new Date(),
                        blocked_at: null,
                    }),
                } as any,
                { findByUserId: vi.fn().mockResolvedValue({ storage_used_mb: 0 }) } as any,
                {
                    findUserActivePlan: vi.fn().mockResolvedValue(null),
                    findFreePlan: vi.fn().mockResolvedValue({ name: 'Free' }),
                } as any,
                logger,
                { record: vi.fn().mockResolvedValue(false) } as any,
                mediaCompute as any,
                () => ({ delete: vi.fn().mockResolvedValue(true) }) as any,
            );

            await processor.processMedia();

            const [input] = video.extractFrames.mock.calls[0]!;
            return input as {
                poster: { targetSize: number; quality: number; maxEdgePx: number };
                sample: { targetSize: number; quality: number; maxEdgePx: number };
            };
        };

        it('spends thumbnail bytes on the poster and a fraction of them on the samples', async () => {
            const input = await captureFrameInput('HIGH');

            // Frame 0 is the grid tile, the og:image and the sitemap image.
            expect(input.poster).toEqual({
                targetSize: THUMBNAIL_TARGET_BYTES,
                quality: THUMBNAIL_QUALITY,
                maxEdgePx: THUMBNAIL_MAX_EDGE_PX,
            });
            // Frames 1..N are never rendered anywhere.
            expect(input.sample.targetSize).toBe(VIDEO_SAMPLE_FRAME_TARGET_BYTES);
            expect(input.sample.maxEdgePx).toBe(VIDEO_SAMPLE_FRAME_MAX_EDGE_PX);
            // The decisive relation, whatever the numbers are tuned to later.
            expect(input.sample.targetSize).toBeLessThan(input.poster.targetSize);
            expect(input.sample.maxEdgePx).toBeLessThan(input.poster.maxEdgePx);
            expect(input.sample.quality).toBeLessThan(input.poster.quality);
        });

        it('never encodes a sample frame better than the poster it sits beside', async () => {
            // VERY_HIGH puts the media's own quality (40) UNDER the sample constant (45), so the
            // throwaway frames would otherwise come out sharper than the tile people see.
            const input = await captureFrameInput('VERY_HIGH');

            expect(input.sample.quality).toBeLessThanOrEqual(input.poster.quality);
        });
    });
});
