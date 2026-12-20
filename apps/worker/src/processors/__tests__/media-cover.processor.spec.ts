import { messageJob } from '../../__tests__/message-job';
import type { Mock } from 'vitest';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { UserLimits } from '@repo/common-lib/utils/user-limits';
import { MediaProcessor } from '../media.processor';
import {
    THUMBNAIL_MAX_EDGE_PX,
    THUMBNAIL_QUALITY,
    THUMBNAIL_TARGET_BYTES,
} from '@repo/media-compute/services/compress-service';
import { fakeMediaCompute } from './fake-media-compute';

/**
 * The cover is `previews[0]`, and it stays that whether the artist picked it at upload or changed
 * it later — billing, `storageBytes` and the SEO rename all lean on that alias.
 */
describe('MediaProcessor video cover', () => {
    const PREVIOUS_COVER = 'users/u/media/m/hero-preview-0.webp';
    const SAMPLES = ['users/u/media/m/hero-preview-1.webp', 'users/u/media/m/hero-preview-2.webp'];

    const finishedVideo = {
        id: 21,
        public_id: 'd5cda095-c43f-4df5-bbea-e0d292188c26',
        user_id: 2,
        media_type: 'VIDEO' as const,
        status: 'COMPLETED' as const,
        completed_at: new Date('2026-10-01T10:00:00.000Z'),
        blocked_at: null,
        url: 'users/u/media/m/hero.mp4',
        thumbnail: PREVIOUS_COVER,
        thumbnail_bytes: 90_000,
        previews: [PREVIOUS_COVER, ...SAMPLES],
        previews_bytes: 108_000,
        thumbnail_time_seconds: null,
    };

    const frame = (size: number, seekSeconds: number) => ({
        filename: 'f.webp',
        size,
        buffer: Buffer.alloc(4),
        reencoded: true,
        seekSeconds,
    });

    beforeEach(() => {
        // Every one of these opens a real BullMQ Redis connection and hangs the run.
        vi.spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob').mockResolvedValue(undefined);
        vi.spyOn(JobDispatcher, 'createStorageRequestJob').mockResolvedValue(undefined);
        vi.spyOn(JobDispatcher, 'createComputeUserMetricsJob').mockResolvedValue(undefined);
        vi.spyOn(JobDispatcher, 'createUpdateProfileStatusJob').mockResolvedValue(undefined);
        vi.spyOn(UserLimits, 'storageSize').mockReturnValue(true);
        vi.spyOn(JobDispatcher, 'createDeleteReplacedMediaObjectJob').mockResolvedValue(undefined);
        vi.spyOn(JobDispatcher, 'createInvalidateMediaSeoCacheJob').mockResolvedValue(undefined);
        vi.spyOn(JobDispatcher, 'createPurgeArtistEdgeCacheJob').mockResolvedValue(undefined);
    });

    afterEach(() => vi.restoreAllMocks());

    const buildLogger = () => {
        const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        return (() => log) as any;
    };

    describe('at upload', () => {
        const run = async (thumbnail_time_seconds: number | null) => {
            const uploading = {
                ...finishedVideo,
                status: 'UPLOADING' as const,
                completed_at: null,
                compression_level: 'HIGH' as const,
                url: null,
                thumbnail_time_seconds,
            };
            const compressService = {
                config: { driver: 'sharp' },
                getSizeCompressed: vi.fn().mockReturnValue(20_000_000),
            };
            // The poster lands at 3.2s, not the 3.25s asked for: the extractor clamps.
            const { compute: mediaCompute, video } = fakeMediaCompute({
                frames: [
                    { size: 90_000, seekSeconds: 3.2 },
                    { size: 9_000, seekSeconds: 0.4 },
                    { size: 9_000, seekSeconds: 2 },
                ],
            });
            const mediaRepository = {
                findOneByColumn: vi.fn().mockResolvedValue(uploading),
                // The storage lock and usage sum, run straight through: the real ones need a database.
                withStorageLock: vi.fn(async (_userId: number, fn: () => Promise<unknown>) => fn()),
                sumStorageBytes: vi.fn().mockResolvedValue(0),
                updateById: vi.fn().mockResolvedValue({ ...finishedVideo }),
            };
            const processor = new MediaProcessor(
                messageJob({
                    data: {
                        media: uploading,
                        generate_metadata: false,
                        source: {
                            original_key: 'originals/u/m/upload-1',
                            media_path: 'users/u/media/m/hero.mp4',
                        },
                    },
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
                mediaRepository as any,
                { findByUserId: vi.fn().mockResolvedValue({ storage_used_mb: 0 }) } as any,
                {
                    findUserActivePlan: vi.fn().mockResolvedValue(null),
                    findFreePlan: vi.fn().mockResolvedValue({ name: 'Free' }),
                } as any,
                buildLogger(),
                { record: vi.fn().mockResolvedValue(false) } as any,
                mediaCompute as any,
                () => ({ delete: vi.fn().mockResolvedValue(true) }) as any,
            );

            await processor.processMedia();

            const [input] = video.extractFrames.mock.calls[0]!;
            const completed = mediaRepository.updateById.mock.calls.find(
                ([, data]) => data.status === 'COMPLETED',
            )?.[1];
            return { input, completed };
        };

        it('asks for the picked second and stores where the frame was really taken', async () => {
            const { input, completed } = await run(3.25);

            expect(input.posterSeconds).toBe(3.25);
            // The extractor's clamped second, not the request: the editor reopens on it.
            expect(completed.thumbnail_time_seconds).toBe(3.2);
            expect(completed.thumbnail).toBe(completed.previews[0]);
        });

        it('leaves the column null when nothing was picked', async () => {
            const { input, completed } = await run(null);

            expect(input.posterSeconds).toBeUndefined();
            expect(completed.thumbnail_time_seconds).toBeNull();
        });
    });

    describe('changing it later', () => {
        const build = ({
            row = finishedVideo as Record<string, unknown> | null,
            latest,
            isAllowed = true,
            attempts = 1,
            attemptsMade = 0,
        }: {
            row?: Record<string, unknown> | null;
            latest?: Record<string, unknown>;
            isAllowed?: boolean;
            attempts?: number;
            attemptsMade?: number;
        } = {}) => {
            const storageService = {
                exists: vi.fn().mockResolvedValue(true),
                delete: vi.fn().mockResolvedValue(true),
                getUrl: vi.fn().mockResolvedValue('https://cdn.test/cover'),
            };
            const { compute: mediaCompute, video } = fakeMediaCompute({
                cover: { size: 70_000, seekSeconds: 4.5 },
            });
            const aiService = {
                moderateContent: vi.fn().mockResolvedValue({
                    moderation: { is_allowed: isAllowed, severity: isAllowed ? 0 : 9, reason: 'x' },
                }),
            };
            const mediaRepository = {
                findOneByColumn: vi
                    .fn()
                    .mockResolvedValueOnce(row)
                    .mockResolvedValueOnce(latest ?? row)
                    .mockResolvedValue(row),
                // The storage lock and usage sum, run straight through: the real ones need a database.
                withStorageLock: vi.fn(async (_userId: number, fn: () => Promise<unknown>) => fn()),
                sumStorageBytes: vi.fn().mockResolvedValue(0),
                updateById: vi.fn().mockResolvedValue({}),
                // These jobs carry no `seq` (legacy payload), so the commit is unguarded.
                findCoverSeq: vi.fn().mockResolvedValue({ requested: 0, applied: 0 }),
                applyVideoCover: vi.fn().mockResolvedValue({ ...finishedVideo }),
            };
            const processor = new MediaProcessor(
                messageJob({
                    name: 'set-video-thumbnail',
                    data: { media_id: 21, thumbnail_time_seconds: 4.5 },
                    opts: { attempts },
                    attemptsMade,
                }),
                storageService as any,
                {} as any,
                aiService as any,
                mediaRepository as any,
                {} as any,
                {} as any,
                buildLogger(),
                { record: vi.fn().mockResolvedValue(false) } as any,
                mediaCompute as any,
            );
            return { processor, storageService, mediaCompute, video, mediaRepository, aiService };
        };

        it('AC-5: moderates the new video cover frame with moderated_for "user_media_<id>_cover"', async () => {
            const { processor, aiService } = build();

            await processor.setVideoThumbnail();

            expect(aiService.moderateContent).toHaveBeenCalledWith(
                'https://cdn.test/cover',
                { user_id: finishedVideo.user_id, moderated_for: `user_media_${finishedVideo.id}_cover` },
                expect.objectContaining({ service: 'worker' }),
            );
        });

        it('swaps previews[0] for the new frame and keeps the byte sum honest', async () => {
            const { processor, storageService, video, mediaRepository } = build();

            await processor.setVideoThumbnail();

            // The picked second, encoded with a thumbnail's budget, straight to the new key.
            expect(video.extractFrameAt).toHaveBeenCalledWith(expect.any(String), {
                seconds: 4.5,
                encode: {
                    targetSize: THUMBNAIL_TARGET_BYTES,
                    quality: THUMBNAIL_QUALITY,
                    maxEdgePx: THUMBNAIL_MAX_EDGE_PX,
                },
            });

            const [, guard, update] = mediaRepository.applyVideoCover.mock.calls[0]!;
            expect(guard).toEqual({ expectedThumbnail: PREVIOUS_COVER, seq: null });
            // A new versioned key — the CDN serves the old one as immutable.
            expect(update.thumbnail).toMatch(/^users\/u\/media\/m\/hero-preview-0-[0-9a-f]{8}\.webp$/);
            expect(update.previews).toEqual([update.thumbnail, ...SAMPLES]);
            expect(update.thumbnail_bytes).toBe(70_000);
            expect(update.previews_bytes).toBe(108_000 - 90_000 + 70_000);
            expect(update.thumbnail_time_seconds).toBe(4.5);
            // An orphan now, but caches still hand its key out: deleted later, never on the spot.
            expect(storageService.delete).not.toHaveBeenCalled();
            const [scheduled, delayMs] = (JobDispatcher.createDeleteReplacedMediaObjectJob as Mock)
                .mock.calls[0]!;
            expect(scheduled).toEqual({ media_id: 21, path: PREVIOUS_COVER });
            // Outlives the day-long SEO metadata cache that serves `og:image` by path.
            expect(delayMs).toBeGreaterThan(24 * 60 * 60 * 1000);
            expect(JobDispatcher.createInvalidateMediaSeoCacheJob).toHaveBeenCalledWith({
                public_id: finishedVideo.public_id,
            }, expect.objectContaining({ service: 'worker' }));
            expect(JobDispatcher.createStorageRequestJob).toHaveBeenCalledWith({
                path: update.thumbnail,
                bytes: 70_000,
                user_id: 2,
            }, expect.objectContaining({ service: 'worker' }));
            // The new cover is on the artist's public pages: their edge cache is purged.
            expect(JobDispatcher.createPurgeArtistEdgeCacheJob).toHaveBeenCalledWith({ user_id: 2 }, expect.objectContaining({ service: 'worker' }));
        });

        it('still finishes the cover change when the edge purge cannot be enqueued', async () => {
            (JobDispatcher.createPurgeArtistEdgeCacheJob as Mock).mockRejectedValueOnce(
                new Error('redis down'),
            );
            const { processor, mediaRepository } = build();

            await expect(processor.setVideoThumbnail()).resolves.toBeUndefined();

            expect(mediaRepository.applyVideoCover).toHaveBeenCalled();
        });

        it('keeps the old cover when moderation refuses the frame, and still answers the editor', async () => {
            const { processor, storageService, video, mediaRepository } = build({ isAllowed: false });

            await processor.setVideoThumbnail();

            expect(mediaRepository.applyVideoCover).not.toHaveBeenCalled();
            const writtenKey = video.extractFrameAt.mock.calls[0]![0];
            expect(storageService.delete).toHaveBeenCalledWith(writtenKey);
            expect(storageService.delete).not.toHaveBeenCalledWith(PREVIOUS_COVER);
            expect(JobDispatcher.createOrUpdateUserNotificationJob).toHaveBeenCalled();
            // Nothing public changed.
            expect(JobDispatcher.createPurgeArtistEdgeCacheJob).not.toHaveBeenCalled();
        });

        it('applies the cover on top of the keys an SEO rename moved while the frame was being encoded', async () => {
            const RENAMED = 'users/u/media/renamed-preview-0.webp';
            const { processor, storageService, mediaRepository } = build({
                latest: { ...finishedVideo, thumbnail: RENAMED, previews: [RENAMED, ...SAMPLES] },
            });

            await processor.setVideoThumbnail();

            const [, guard, update] = mediaRepository.applyVideoCover.mock.calls[0]!;
            expect(guard).toEqual({ expectedThumbnail: RENAMED, seq: null });
            expect(update.previews).toEqual([update.thumbnail, ...SAMPLES]);
            // The moved key is the one replaced, so it is the one scheduled for deletion.
            const [scheduled] = (JobDispatcher.createDeleteReplacedMediaObjectJob as Mock).mock.calls[0]!;
            expect(scheduled).toEqual({ media_id: 21, path: RENAMED });
            expect(storageService.delete).not.toHaveBeenCalledWith(PREVIOUS_COVER);
        });

        it('retries rather than racing an edit or the AI metadata run on the same row', async () => {
            const { processor, mediaCompute, mediaRepository } = build({
                row: { ...finishedVideo, status: 'GENERATING_METADATA' },
                attempts: 6,
            });

            await expect(processor.setVideoThumbnail()).rejects.toThrow(/busy/);
            expect(mediaCompute.withVideo).not.toHaveBeenCalled();
            expect(mediaRepository.applyVideoCover).not.toHaveBeenCalled();
        });

        it('removes its frame and retries when the row turns busy mid-run', async () => {
            const { processor, storageService, video, mediaRepository } = build({
                latest: { ...finishedVideo, status: 'UPDATING' },
                attempts: 6,
            });

            await expect(processor.setVideoThumbnail()).rejects.toThrow(/busy/);
            const writtenKey = video.extractFrameAt.mock.calls[0]![0];
            expect(storageService.delete).toHaveBeenCalledWith(writtenKey);
            expect(mediaRepository.applyVideoCover).not.toHaveBeenCalled();
        });

        it('settles on the last attempt: keeps the cover and tells the waiting editor', async () => {
            const { processor, mediaRepository } = build({
                row: { ...finishedVideo, status: 'UPDATING' },
                attempts: 6,
                attemptsMade: 5,
            });

            await expect(processor.setVideoThumbnail()).resolves.toBeUndefined();
            expect(mediaRepository.applyVideoCover).not.toHaveBeenCalled();
            expect(JobDispatcher.createOrUpdateUserNotificationJob).toHaveBeenCalled();
        });

        it('never schedules the old cover for deletion when the change is refused', async () => {
            const { processor } = build({ isAllowed: false });

            await processor.setVideoThumbnail();

            expect(JobDispatcher.createDeleteReplacedMediaObjectJob).not.toHaveBeenCalled();
            expect(JobDispatcher.createInvalidateMediaSeoCacheJob).not.toHaveBeenCalled();
        });

        it('skips anything that is not a finished video', async () => {
            const { processor, mediaCompute, mediaRepository } = build({
                row: { ...finishedVideo, media_type: 'IMAGE' },
            });

            await processor.setVideoThumbnail();

            expect(mediaCompute.withVideo).not.toHaveBeenCalled();
            expect(mediaRepository.applyVideoCover).not.toHaveBeenCalled();
        });
    });
});

describe('MediaProcessor.deleteReplacedObject', () => {
    const PATH = 'users/u/media/m/hero-preview-0.webp';

    const run = async (row: Record<string, unknown> | null) => {
        const storageService = { delete: vi.fn().mockResolvedValue(true) };
        const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const processor = new MediaProcessor(
            messageJob({
                name: 'delete-replaced-media-object',
                data: { media_id: 21, path: PATH },
            }),
            storageService as any,
            {} as any,
            {} as any,
            { findOneByColumn: vi.fn().mockResolvedValue(row) } as any,
            {} as any,
            {} as any,
            (() => log) as any,
            { record: vi.fn().mockResolvedValue(false) } as any,
        );
        await processor.deleteReplacedObject();
        return storageService;
    };

    it('deletes a key the media no longer points at', async () => {
        const storage = await run({
            id: 21,
            url: 'users/u/media/m/hero.mp4',
            thumbnail: 'users/u/media/m/hero-preview-0-abcd1234.webp',
            previews: ['users/u/media/m/hero-preview-0-abcd1234.webp'],
            video_preview: null,
        });

        expect(storage.delete).toHaveBeenCalledWith(PATH);
    });

    it('leaves a key alone that any column references again', async () => {
        const storage = await run({
            id: 21,
            url: 'users/u/media/m/hero.mp4',
            thumbnail: 'users/u/media/m/other.webp',
            previews: ['users/u/media/m/other.webp', PATH],
            video_preview: null,
        });

        expect(storage.delete).not.toHaveBeenCalled();
    });

    it('still removes the orphan when the media itself is gone', async () => {
        const storage = await run(null);

        expect(storage.delete).toHaveBeenCalledWith(PATH);
    });
});
