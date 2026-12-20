import { messageJob } from '../../__tests__/message-job';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import {
    FactoryCompressService,
    THUMBNAIL_MAX_EDGE_PX,
    THUMBNAIL_QUALITY,
    THUMBNAIL_TARGET_BYTES,
} from '@repo/media-compute/services/compress-service';
import { UserLimits } from '@repo/common-lib/utils/user-limits';
import { MediaProcessor } from '../media.processor';
import { fakeMediaCompute, type FakeMediaComputeOptions } from './fake-media-compute';

/**
 * One flow per media type. Each one works on a single downloaded copy of the upload, uploads what
 * it produces as it goes, and has to leave nothing behind when the media ends up FAILED.
 */
describe('MediaProcessor.processMedia per-type flows', () => {
    const base = {
        id: 21,
        public_id: 'd5cda095-c43f-4df5-bbea-e0d292188c26',
        user_id: 2,
        status: 'UPLOADING' as const,
        compression_level: 'HIGH' as const,
    };
    // `url` stays NULL until COMPLETED: the job names both keys instead.
    const VIDEO = { ...base, media_type: 'VIDEO' as const, url: null };
    const IMAGE = { ...base, media_type: 'IMAGE' as const, url: null };
    const ORIGINAL = 'originals/u/m/upload-1';
    const MEDIA_PATH = { VIDEO: 'users/u/media/m/hero.mp4', IMAGE: 'users/u/media/m/photo.webp' };

    beforeEach(() => {
        for (const name of [
            'createOrUpdateUserNotificationJob',
            'createStorageRequestJob',
            'createComputeUserMetricsJob',
            'createUpdateProfileStatusJob',
            'createPurgeArtistEdgeCacheJob',
        ] as const) {
            vi.spyOn(JobDispatcher, name).mockResolvedValue(undefined as never);
        }
    });
    afterEach(() => vi.restoreAllMocks());

    const build = (
        media: typeof VIDEO | typeof IMAGE,
        {
            isAllowed = true,
            withinQuota = true,
            compute = {},
        }: { isAllowed?: boolean; withinQuota?: boolean; compute?: FakeMediaComputeOptions } = {},
    ) => {
        vi.spyOn(UserLimits, 'storageSize').mockReturnValue(withinQuota);
        const fake = fakeMediaCompute(compute);
        const real = FactoryCompressService.create({ driver: 'sharp' });
        const storageService = {
            write: vi.fn().mockResolvedValue(true),
            delete: vi.fn().mockResolvedValue(true),
            getUrl: vi.fn(async (path: string) => `https://cdn.test/${path}`),
        };
        const aiService = {
            moderateContent: vi.fn().mockResolvedValue({
                moderation: { is_allowed: isAllowed, severity: isAllowed ? 0 : 9, reason: 'Not allowed' },
            }),
        };
        const mediaRepository = {
            findOneByColumn: vi.fn().mockResolvedValue({ ...media, completed_at: null, blocked_at: null }),
            // The storage lock and usage sum, run straight through: the real ones need a database.
            withStorageLock: vi.fn(async (_userId: number, fn: () => Promise<unknown>) => fn()),
            sumStorageBytes: vi.fn().mockResolvedValue(0),
            updateById: vi.fn(async (_id: number, data: Record<string, unknown>) => ({ ...media, blocked_at: null, ...data })),
            countCompletedByUser: vi.fn().mockResolvedValue(1),
        };
        const privateStorage = { delete: vi.fn().mockResolvedValue(true) };
        const processor = new MediaProcessor(
            messageJob({
                data: {
                    media,
                    generate_metadata: false,
                    source: { original_key: ORIGINAL, media_path: MEDIA_PATH[media.media_type] },
                },
                opts: { attempts: 3 },
                attemptsMade: 0,
            }),
            storageService as any,
            { config: { driver: 'sharp' }, getSizeCompressed: real.getSizeCompressed.bind(real) } as any,
            aiService as any,
            mediaRepository as any,
            { findByUserId: vi.fn().mockResolvedValue({ storage_used_mb: 0 }) } as any,
            {
                findUserActivePlan: vi.fn().mockResolvedValue(null),
                findFreePlan: vi.fn().mockResolvedValue({ name: 'Free', storage_limit_mb: 1 }),
            } as any,
            (() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() })) as any,
            { record: vi.fn().mockResolvedValue(false) } as any,
            fake.compute as any,
            () => privateStorage as any,
        );
        const update = (status: string) =>
            mediaRepository.updateById.mock.calls.find(([, data]) => data.status === status)?.[1];
        return { processor, ...fake, storageService, privateStorage, aiService, update };
    };

    it('AC-5: judges an image on an inline sample with moderated_for "user_media_<id>", so a rejected one is never published', async () => {
        const { processor, image, aiService, storageService, privateStorage, update } = build(IMAGE, { isAllowed: false });

        await processor.processMedia();

        expect(aiService.moderateContent).toHaveBeenCalledWith(
            `data:image/jpeg;base64,${Buffer.from('still-sample').toString('base64')}`,
            { user_id: IMAGE.user_id, moderated_for: `user_media_${IMAGE.id}` },
            expect.anything(),
        );
        expect(storageService.getUrl).not.toHaveBeenCalled();
        expect(image.makeThumbnail).not.toHaveBeenCalled();
        expect(image.optimizeForWeb).not.toHaveBeenCalled();
        expect(update('FAILED')).toMatchObject({ failed_reason: 'Not allowed' });
        expect(privateStorage.delete).toHaveBeenCalledWith(ORIGINAL);
    });

    it('AC-5: passes moderated_for "user_media_<id>" when moderating a video upload', async () => {
        const { processor, aiService } = build(VIDEO, { isAllowed: true });

        await processor.processMedia();

        expect(aiService.moderateContent).toHaveBeenCalledWith(
            expect.any(Array),
            { user_id: VIDEO.user_id, moderated_for: `user_media_${VIDEO.id}` },
            expect.anything(),
        );
    });

    it('never transcodes a rejected video, and never publishes the frames it was judged on', async () => {
        const { processor, video, storageService, privateStorage, update } = build(VIDEO, { isAllowed: false });

        await processor.processMedia();

        expect(video.optimizeForWeb).not.toHaveBeenCalled();
        expect(video.publishFrames).not.toHaveBeenCalled();
        expect(update('FAILED')).toBeDefined();
        const deleted = storageService.delete.mock.calls.map(([path]) => path);
        expect(privateStorage.delete).toHaveBeenCalledWith(ORIGINAL);
        expect(deleted.some((path) => path.includes('-preview-'))).toBe(false);
    });

    it('removes everything already uploaded when the quota check fails', async () => {
        const { processor, storageService, privateStorage, update } = build(IMAGE, { withinQuota: false });

        await processor.processMedia();

        expect(update('FAILED')?.failed_reason).toMatch(/Media size limit exceeded/);
        expect(update('COMPLETED')).toBeUndefined();
        const deleted = storageService.delete.mock.calls.map(([path]) => path);
        expect(deleted).toEqual(expect.arrayContaining([
            'users/u/media/m/photo.webp',
            'users/u/media/m/photo-thumbnail.webp',
        ]));
        expect(privateStorage.delete).toHaveBeenCalledWith(ORIGINAL);
    });

    it('stores an image with its thumbnail, shape and aspect ratio from the thumbnail', async () => {
        const { processor, image, update } = build(IMAGE, {
            compute: { thumbnail: { width: 800, height: 1200 } },
        });

        await processor.processMedia();

        expect(image.makeThumbnail).toHaveBeenCalledWith('users/u/media/m/photo-thumbnail.webp', expect.anything());
        expect(image.optimizeForWeb).toHaveBeenCalledWith('users/u/media/m/photo.webp', expect.anything());
        expect(update('COMPLETED')).toMatchObject({
            url: 'users/u/media/m/photo.webp',
            thumbnail: 'users/u/media/m/photo-thumbnail.webp',
            thumbnail_bytes: 5_584,
            bytes: 1_549_897,
            previews: null,
            video_preview: null,
            shape: 'PORTRAIT',
            aspect_ratio: '2:3',
        });
    });

    it('lets a short video be its own preview: nothing encoded, nothing billed twice', async () => {
        const { processor, video, update } = build(VIDEO);

        await processor.processMedia();

        expect(video.generatePreview).not.toHaveBeenCalled();
        expect(update('COMPLETED')).toMatchObject({
            url: 'users/u/media/m/hero.mp4',
            thumbnail: 'users/u/media/m/hero-preview-0.webp',
            video_preview: 'users/u/media/m/hero.mp4',
            video_preview_bytes: null,
            previews_bytes: 108_000,
            duration_seconds: 4,
        });
        const billed = (JobDispatcher.createStorageRequestJob as any).mock.calls.map(([job]: any) => job.path);
        expect(billed).toEqual([
            'users/u/media/m/hero.mp4',
            'users/u/media/m/hero-preview-0.webp',
            'users/u/media/m/hero-preview-1.webp',
            'users/u/media/m/hero-preview-2.webp',
        ]);
    });

    it('encodes a preview clip for a long video, from the same download, and bills it', async () => {
        const { processor, compute, video, update } = build(VIDEO, {
            compute: { optimizedVideo: { durationSeconds: 120, size: 40_000_000 } },
        });

        await processor.processMedia();

        expect(compute.withVideo).toHaveBeenCalledTimes(1);
        expect(video.generatePreview).toHaveBeenCalledWith('users/u/media/m/hero-preview.mp4', expect.anything());
        expect(update('COMPLETED')).toMatchObject({
            video_preview: 'users/u/media/m/hero-preview.mp4',
            video_preview_bytes: 3_000_000,
        });
        expect(JobDispatcher.createStorageRequestJob).toHaveBeenCalledWith(
            { path: 'users/u/media/m/hero-preview.mp4', bytes: 3_000_000, user_id: 2 },
            expect.anything(),
        );
    });

    describe('regenerateThumbnail', () => {
        const regenerate = async (media_type: 'IMAGE' | 'GIF', updateError?: Error) => {
            const row = {
                ...base,
                media_type,
                status: 'COMPLETED' as const,
                completed_at: new Date('2026-12-01T00:00:00.000Z'),
                blocked_at: null,
                url: 'users/u/media/m/photo.webp',
                thumbnail: 'users/u/media/m/photo-thumbnail.webp',
                thumbnail_bytes: 9_000,
                previews: null,
            };
            const fake = fakeMediaCompute();
            const mediaRepository = {
                findOneByColumn: vi.fn().mockResolvedValue(row),
                // The storage lock and usage sum, run straight through: the real ones need a database.
                withStorageLock: vi.fn(async (_userId: number, fn: () => Promise<unknown>) => fn()),
                sumStorageBytes: vi.fn().mockResolvedValue(0),
                updateById: updateError
                    ? vi.fn().mockRejectedValue(updateError)
                    : vi.fn().mockResolvedValue(row),
            };
            const storageService = {
                exists: vi.fn().mockResolvedValue(true),
                delete: vi.fn().mockResolvedValue(true),
            };
            const processor = new MediaProcessor(
                messageJob({ name: 'regenerate-media-thumbnail', data: { media_id: 21 } }),
                storageService as any,
                {} as any,
                {} as any,
                mediaRepository as any,
                {} as any,
                {} as any,
                (() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() })) as any,
                { record: vi.fn() } as any,
                fake.compute as any,
            );
            const run = processor.regenerateThumbnail();
            if (updateError) await expect(run).rejects.toBe(updateError);
            else await run;
            return { ...fake, mediaRepository, storageService };
        };

        it('reads a GIF through withGif and an image through withImage, from the stored file', async () => {
            const gif = await regenerate('GIF');
            expect(gif.compute.withGif).toHaveBeenCalledWith(
                'users/u/media/m/photo.webp',
                expect.any(Function),
            );
            expect(gif.compute.withImage).not.toHaveBeenCalled();

            const image = await regenerate('IMAGE');
            expect(image.compute.withImage).toHaveBeenCalledWith(
                'users/u/media/m/photo.webp',
                expect.any(Function),
            );
            expect(image.compute.withGif).not.toHaveBeenCalled();
        });

        it('writes to a new versioned key and points the row at it', async () => {
            const { image, mediaRepository } = await regenerate('IMAGE');

            const [newKey, options] = image.makeThumbnail.mock.calls[0]!;
            expect(options).toEqual({
                targetSize: THUMBNAIL_TARGET_BYTES,
                quality: THUMBNAIL_QUALITY,
                maxEdgePx: THUMBNAIL_MAX_EDGE_PX,
            });
            expect(newKey).toMatch(/^users\/u\/media\/m\/photo-thumbnail-[0-9a-f]{8}\.webp$/);
            expect(mediaRepository.updateById).toHaveBeenCalledWith(21, {
                thumbnail: newKey,
                thumbnail_bytes: 5_584,
            });
        });

        it('deletes the new thumbnail and rethrows when the row update fails, so nothing is orphaned', async () => {
            const { image, storageService } = await regenerate('IMAGE', new Error('db down'));

            const [newKey] = image.makeThumbnail.mock.calls[0]!;
            expect(storageService.delete).toHaveBeenCalledWith(newKey);
            expect(storageService.delete).not.toHaveBeenCalledWith('users/u/media/m/photo-thumbnail.webp');
        });
    });
});
