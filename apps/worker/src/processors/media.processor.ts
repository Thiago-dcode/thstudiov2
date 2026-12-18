import { randomBytes } from "node:crypto";
import {
    JOB_DELETE_REPLACED_MEDIA_OBJECT,
    JOB_PROCESS_MEDIA,
    JOB_REGENERATE_MEDIA_THUMBNAIL,
    JOB_SET_VIDEO_THUMBNAIL,
} from "@repo/common-lib/constants/queues";
import { SEO_METADATA_CACHE_TTL } from "@repo/common-lib/constants/cache";
import { StorageService } from '@repo/backend-lib/services/storage-service';
import { FactoryStorageService } from '@repo/backend-lib/services/storage-service';
import { compressConfig, s3PrivateStorageConfig, s3StorageConfig } from "@repo/backend-lib/config/storage";
import { AiModerationService } from "@repo/backend-lib/services/ai-moderation-service";
import { FactoryLLMService } from "@repo/backend-lib/services/llm-service";
import { openAiLLMConfig } from "@repo/backend-lib/config/llm";
import { workerLogger, workerTraceCarrier, type WorkerJob, type WorkerLogger } from "../core/logging/worker-logger";
import {
    compressionLevelToQuality,
    CompressService,
    isPermanentMediaError,
    MODERATION_SAMPLE_MAX_EDGE_PX,
    PREVIEW_MAX_EDGE_PX,
    PREVIEW_TARGET_BYTES,
    THUMBNAIL_MAX_EDGE_PX,
    THUMBNAIL_QUALITY,
    THUMBNAIL_TARGET_BYTES,
    VIDEO_SAMPLE_FRAME_MAX_EDGE_PX,
    VIDEO_SAMPLE_FRAME_QUALITY,
    VIDEO_SAMPLE_FRAME_TARGET_BYTES,
} from '@repo/media-compute/services/compress-service';
import { ContentModerationFields } from '@repo/common-lib/types/ai';
import { FactoryCompressService } from '@repo/media-compute/services/compress-service';
import {
    ImageAsset,
    LocalMediaComputeService,
    MediaCompute,
    OptimizedVideo,
    ThumbnailSource,
    VideoSource,
} from '@repo/media-compute/services/media-compute-service';
import {
    DeleteReplacedMediaObjectJobInput,
    Media,
    MediaJobDto,
    MediaJobSource,
    RegenerateMediaThumbnailJobInput,
    SetVideoThumbnailJobInput,
} from "@repo/common-lib/types/media";
import { MediaRepository } from "@repo/database/repositories/media";
import { UserExtraDataRepository } from "@repo/database/repositories/user-extra-data";
import { PlansRepository } from "@repo/database/repositories/plans";
import { UserMilestonesRepository } from "@repo/database/repositories/user-milestones";
import { milestoneKey } from "@repo/common-lib/constants/milestones";
import type { MilestoneMediaType, MilestoneParams } from "@repo/common-lib/types/user-milestone";
import { QueueHelper } from "@repo/backend-lib/utils";
import type { LogTraceCarrier } from "@repo/messaging/utils";
import { bytesToMB, mbToBytes } from "@repo/common-lib/utils/bytes";
import { DEFAULT_COMPRESSION_LVL } from "@repo/common-lib/constants/enums";
import {
    MAX_COMPRESSED_IMAGE_BYTES,
    PREVIEW_MAX_DURATION_SECONDS,
    VIDEO_PREVIEW_FRAME_PERCENTAGES,
} from "@repo/common-lib/constants/limits";
import { UserLimits } from "@repo/common-lib/utils/user-limits";
import { BasePlan } from "@repo/common-lib/types/plan";
import { MediaHelper } from "@repo/common-lib/utils/media";
import { resolveAspectRatio, resolveShape } from "@repo/common-lib/utils/aspect-ratio";
import { PRIVATE_ORIGINALS_PREFIX } from "@repo/common-lib/constants/media";

/**
 * How long a replaced cover outlives its replacement. Past the longest cache that can still hand
 * out its key — the SEO metadata (`og:image`), cached by path for a day — so no page or share
 * card is ever left pointing at an object that is gone.
 */
const REPLACED_COVER_DELETE_DELAY_MS = SEO_METADATA_CACHE_TTL + 60 * 60 * 1000;

/** Every thumbnail, a video's poster included, is encoded with the same budget. */
const THUMBNAIL_ENCODE = {
    targetSize: THUMBNAIL_TARGET_BYTES,
    quality: THUMBNAIL_QUALITY,
    maxEdgePx: THUMBNAIL_MAX_EDGE_PX,
};

/** Moderation input, inline: the original has no public URL to hand the model. */
const toDataUrl = (mime: 'image/jpeg' | 'image/webp', data: Buffer): string =>
    `data:${mime};base64,${data.toString('base64')}`;

/** Why the job is deleting its private original, for the log line. */
type OriginalDeleteReason = 'completed' | 'rejected' | 'failed' | 'skipped';

/**
 * The two computes a job may use. Both write to the public media bucket; they differ in where they
 * read: `uploads` reads originals from the private bucket, `published` the finished media itself.
 */
export type MediaComputes = {
    /** Built on first use, so jobs that never read an original never construct the private store. */
    uploads: () => MediaCompute;
    published: MediaCompute;
};

/** What one `processMedia` run knows, shared by the per-type flows. */
type MediaJobContext = {
    /** The snapshot the job was queued with. */
    media: Media;
    /** Private-bucket key of the original. Read only, never written. */
    originalKey: string;
    mediaPath: string;
    /** Where a still's thumbnail goes. A video's thumbnail is its first frame instead. */
    thumbnailPath: string;
    compressionLevel: NonNullable<Media['compression_level']>;
    /** Every key the job may have written. Add a key BEFORE writing it. */
    deletePaths: Set<string>;
    log: WorkerLogger;
};

/** What a per-type flow produced, already in storage. */
type ProcessedMedia = {
    bytes: number;
    thumbnail: ImageAsset;
    /** Video only: every frame, `paths[0]` being the thumbnail. */
    previews: { paths: string[]; bytes: number } | null;
    thumbnailTimeSeconds: number | null;
    /** Video only. `bytes` is null when the media is its own preview. */
    videoPreview: { path: string; bytes: number | null } | null;
    /** Video only. */
    durationSeconds: number | null;
    /** One entry per distinct stored object, for the storage ledger. */
    billedObjects: { path: string; bytes: number }[];
};

/** The job a processor runs: the message service's driver-neutral job (`payload`, `attempt`, ...). */
export type MediaProcessorJob = WorkerJob;

/** The cover sequence a set-video-thumbnail payload carries, or `null` for jobs queued before it existed. */
const coverSeqOf = (payload: Partial<SetVideoThumbnailJobInput> | undefined): number | null => {
    const seq = payload?.seq;
    return typeof seq === 'number' && Number.isInteger(seq) && seq > 0 ? seq : null;
};

type MediaOutcome =
    | { status: 'rejected'; reason: string }
    | { status: 'processed'; result: ProcessedMedia };

export class MediaProcessor {
    constructor(
        private readonly job: MediaProcessorJob,
        private readonly storageService: StorageService,
        private readonly compressService: CompressService,
        private readonly aiModerationService: AiModerationService,
        private readonly mediaRepository: MediaRepository,
        private readonly userExtraDataRepository: UserExtraDataRepository,
        private readonly plansRepository: PlansRepository,
        private readonly logFor: (operation: string) => WorkerLogger,
        private readonly userMilestonesRepository: UserMilestonesRepository,
        /** Where the heavy file work runs, per source bucket. */
        private readonly computes: MediaComputes,
        /**
         * The private bucket holding originals awaiting moderation. Resolved on use, so the jobs
         * that never touch an original run without `PRIVATE_BUCKET`.
         */
        private readonly privateStorage: () => StorageService,
    ) { }

    static async handle(job: MediaProcessorJob): Promise<void> {
        const storageService = FactoryStorageService.create(s3StorageConfig);
        const compressService = FactoryCompressService.create(compressConfig);
        let privateStorage: StorageService | undefined;
        const getPrivateStorage = () =>
            (privateStorage ??= FactoryStorageService.create(s3PrivateStorageConfig()));
        let uploads: MediaCompute | undefined;
        // Every output goes to the public bucket. Uploads read their original from the private
        // one; re-made thumbnails and covers read the finished media.
        const computes: MediaComputes = {
            uploads: () => (uploads ??= new LocalMediaComputeService(compressService, {
                source: getPrivateStorage(),
                destination: storageService,
            })),
            published: new LocalMediaComputeService(compressService, {
                source: storageService,
                destination: storageService,
            }),
        };
        const instance = new MediaProcessor(
            job,
            storageService,
            compressService,
            AiModerationService.instance(FactoryLLMService.create(openAiLLMConfig)),
            MediaRepository.instance(),
            UserExtraDataRepository.instance(),
            PlansRepository.instance(),
            // The job's own logger per flow, with the trace id of whoever enqueued it (the upload request).
            (operation) => workerLogger('media', job, { operation }),
            UserMilestonesRepository.instance(),
            computes,
            getPrivateStorage,
        );
        switch (job.name) {
            case JOB_PROCESS_MEDIA:
                return await instance.processMedia();

            case JOB_REGENERATE_MEDIA_THUMBNAIL:
                return await instance.regenerateThumbnail();

            case JOB_SET_VIDEO_THUMBNAIL:
                return await instance.setVideoThumbnail();

            case JOB_DELETE_REPLACED_MEDIA_OBJECT:
                return await instance.deleteReplacedObject();

            default:
                throw new Error(`Job name "${job.name}" not recognized`);
        }
    }

    /** The worker carrier with this job's trace id: pass it to every enqueue, so the trace carries on. */
    private traceLog(): LogTraceCarrier {
        return workerTraceCarrier(this.job);
    }

    /**
     * Records `first_artwork_uploaded` once the row is a live artwork (COMPLETED, not blocked).
     * Runs before the `CREATE_UPDATE_MEDIA` notification, so the claim that notification triggers
     * finds the row. Optional: it logs and swallows every error, so the media stays COMPLETED and
     * the outer catch never sees it.
     */
    private async recordFirstArtwork(completedMedia: Media | null | undefined) {
        if (!completedMedia || !MediaHelper.isCompleted(completedMedia)) return;
        const log = workerLogger('user-milestones', this.job, { operation: 'milestone-record' });
        const pivots = {
            user_id: completedMedia.user_id,
            milestone: 'first_artwork_uploaded',
            step: 'media-completed',
            media_id: completedMedia.id,
        };
        try {
            const artworkCount = await this.mediaRepository.countCompletedByUser(completedMedia.user_id);
            const params: MilestoneParams['first_artwork_uploaded'] = {
                media_type: String(completedMedia.media_type).toLowerCase() as MilestoneMediaType,
                artwork_count: artworkCount,
            };
            const inserted = await this.userMilestonesRepository.record(
                completedMedia.user_id,
                milestoneKey('first_artwork_uploaded'),
                params,
            );
            if (inserted) log.info('Milestone recorded', pivots);
        } catch (error) {
            // Only the error's name: its message could carry SQL values.
            log.warn('Milestone record failed', {
                ...pivots,
                error_name: error instanceof Error ? error.name : typeof error,
            });
        }
    }

    /**
     * Asks the api to purge the owner's edge-cached public pages (debounced per artist; the api
     * decides whether Cloudflare is called at all). Best-effort: the edge TTL is the fallback, so a
     * failed enqueue must not fail or retry media work that already finished.
     */
    private async requestEdgePurge(userId: number, log: WorkerLogger) {
        try {
            await QueueHelper.createPurgeArtistEdgeCacheJob({ user_id: userId }, this.traceLog());
        } catch (error) {
            log.warn('Could not enqueue the edge purge of the artist pages', {
                user_id: userId,
                reason: error instanceof Error ? error.message : String(error),
            });
        }
    }

    private async notifyMediaUpdate(data: Pick<Media, 'id' | 'user_id'>) {
        await QueueHelper.createOrUpdateUserNotificationJob({
            type: 'CREATE_UPDATE_MEDIA',
            user_id: data.user_id,
            entity_id: data.id,
            read_at: null,
        }, this.traceLog());
    }

    private async markFailed(
        data: Media,
        reason: string,
        log: WorkerLogger,
        options?: { deletePaths?: string[] },
    ) {
        await this.mediaRepository.updateById(data.id, {
            status: 'FAILED',
            failed_reason: reason,
            // Cleared, never merely left alone: a retry that fails after an earlier attempt
            // committed would otherwise leave FAILED sitting on a stale `completed_at`, and
            // anything reading that column as "this media is done" believes it.
            completed_at: null,
        });
        if (options?.deletePaths?.length) {
            await Promise.all(
                options.deletePaths.map((path) => this.storageService.delete(path)),
            );
        }
        await this.notifyMediaUpdate(data);
        log.error('Media processing failed', {
            media_id: data.id,
            user_id: data.user_id,
            public_id: data.public_id,
            failed_reason: reason,
        });
    }

    private async resolveUserPlan(userId: number): Promise<BasePlan> {
        const activePlan = await this.plansRepository.findUserActivePlan(userId);
        if (activePlan) return activePlan;
        return this.plansRepository.findFreePlan();
    }

    /**
     * Returns a user-facing failure reason, or null when within limits.
     *
     * The storage in use is summed from the media rows, not read from `storage_used_mb`: that
     * figure is refreshed by a queued job after each completion, so it lags behind the very uploads
     * this check has to count. Call it under `withStorageLock` so the sum cannot change before the
     * caller writes. `exceptMediaId` is the media being completed, which is the "incoming" size.
     */
    private async checkUserLimits(
        userId: number,
        totalSizeBytes: number,
        enforceCompressionLevel: boolean,
        exceptMediaId: number,
    ): Promise<string | null> {
        const [userExtraData, userPlan, usedBytes] = await Promise.all([
            this.userExtraDataRepository.findByUserId(userId),
            this.resolveUserPlan(userId),
            this.mediaRepository.sumStorageBytes(userId, exceptMediaId),
        ]);

        const sizeMb = Math.round(bytesToMB(totalSizeBytes) * 100) / 100;
        const usedMb = Math.round(bytesToMB(usedBytes) * 100) / 100;

        if (
            !UserLimits.storageSize({
                userExtraData: { ...userExtraData, storage_used_mb: usedMb },
                userPlan,
                incomingSize: sizeMb,
            })
        ) {
            return `Media size limit exceeded. Current: ${usedMb}MB, Adding: ${sizeMb}MB, Max allowed: ${userPlan.storage_limit_mb}MB`;
        }

        if (
            enforceCompressionLevel &&
            !UserLimits.mediaCompression({ userPlan })
        ) {
            return `Media compression not allowed with plan: ${userPlan.name}`;
        }

        return null;
    }

    /**
     * Byte target for the compressor.
     *
     * Video gets no `maxSize`: {@link MAX_COMPRESSED_IMAGE_BYTES} is a display-asset cap and is
     * well under a minute of 1080p, so every real upload blows past it and a refine loop chasing
     * it would grind good footage into mush. A video's budget is bitrate × duration, which
     * `optimizeVideo` derives internally from the source resolution. The floor rises to 2MB
     * for the same reason — under that an MP4 is either very short or already squeezed.
     */
    private resolveTargetSize(
        mediaType: Media['media_type'],
        size: number,
        compressLevel: NonNullable<Media['compression_level']>,
    ): number {
        if (mediaType === 'VIDEO') {
            return this.compressService.getSizeCompressed({
                size,
                compressLevel,
                minSize: mbToBytes(2),
            });
        }
        return this.compressService.getSizeCompressed({
            size,
            compressLevel,
            minSize: 300 * 1024,
            maxSize: MAX_COMPRESSED_IMAGE_BYTES,
        });
    }

    /** Asks the vision model about one image or several (URLs or `data:` URLs), billed to the media's owner. */
    private async moderate(media: Media, input: string | string[]): Promise<ContentModerationFields> {
        const { moderation } = await this.aiModerationService.moderateContent(
            input,
            { user_id: media.user_id },
            this.traceLog(),
        );
        return moderation;
    }

    private logModeration(
        { media, log }: MediaJobContext,
        moderation: ContentModerationFields,
        input: 'frames' | 'sample',
        count: number,
    ) {
        log.info('Moderation result', {
            media_id: media.id,
            public_id: media.public_id,
            is_allowed: moderation.is_allowed,
            severity: moderation.severity,
            // Video and animated GIFs are judged on frames sampled from them, stills on one
            // sample. Never the inputs themselves: they are inline image data.
            moderation_input: input,
            moderated_count: count,
        });
    }

    private logCompressionStart({ media, log }: MediaJobContext) {
        log.info('Starting compression', {
            media_id: media.id,
            compression_level: media.compression_level,
            media_type: media.media_type,
            driver: this.compressService.config.driver,
        });
    }

    private logCompressed(
        { media, compressionLevel, log }: MediaJobContext,
        result: {
            bytes: number;
            targetSize: number;
            sourceBytes: number;
            reencoded: boolean;
            /** Video only. */
            video?: { durationSeconds: number; bitRate: number };
        },
    ) {
        log.info('Media compressed', {
            media_id: media.id,
            compression_level: compressionLevel,
            media_bytes: result.bytes,
            target_size: result.targetSize,
            // `source_bytes` and `reencoded` for EVERY media type, not just video. Without
            // them the log cannot distinguish "compressed to 1.5MB" from "handed back the
            // 1.5MB it was given", and that distinction is the whole of diagnosing a
            // compression level that does nothing.
            source_bytes: result.sourceBytes,
            reencoded: result.reencoded,
            ...(result.video
                ? {
                    duration_seconds: Math.round(result.video.durationSeconds),
                    bit_rate: result.video.bitRate,
                }
                : {}),
        });
        if (result.bytes > result.targetSize) {
            // Not a failure — the encoder gave what it could. Worth surfacing because the
            // difference is charged against the user's storage quota.
            log.warn('Compressed media is still above its target size', {
                media_id: media.id,
                media_type: media.media_type,
                media_bytes: result.bytes,
                target_size: result.targetSize,
            });
        }
    }

    /**
     * Video: frames first, because a vision model cannot read an MP4, so the frames are what gets
     * judged. They are held in memory and sent inline; nothing is stored until the verdict, so a
     * rejected video never reaches the public bucket. Judging before the transcode is also what
     * makes a rejection cheap: banned content never reaches ffmpeg.
     *
     * The video is downloaded once; the frames, the transcode and the preview clip all read the
     * same local copy.
     */
    private processVideo(ctx: MediaJobContext): Promise<MediaOutcome> {
        const { media, originalKey, mediaPath, compressionLevel, deletePaths, log } = ctx;
        const quality = compressionLevelToQuality(compressionLevel);

        return this.computes.uploads().withVideo(originalKey, async (video) => {
            const pickedSeconds = media.thumbnail_time_seconds ?? undefined;
            // Several frames rather than one poster: a verdict drawn from the opening second
            // can only ever vouch for the opening second.
            const pending = await video.extractFrames({
                percentages: VIDEO_PREVIEW_FRAME_PERCENTAGES,
                // The artist's cover, when they picked one. It is prepended, not swapped in, so
                // the moderation samples stay the same set every video gets.
                posterSeconds: pickedSeconds,
                // Frame 0 is the thumbnail, so it gets a thumbnail's budget. Frames 1..N are
                // read by the moderation and SEO models and by nothing else, and each is billed
                // against the user's quota — they get a fraction of it.
                poster: THUMBNAIL_ENCODE,
                sample: {
                    targetSize: VIDEO_SAMPLE_FRAME_TARGET_BYTES,
                    // Never above the poster's. At VERY_HIGH the media's own quality (40) drops
                    // under the sample constant, and a throwaway frame encoded better than the
                    // tile it sits next to is not a trade anyone asked for.
                    quality: Math.min(VIDEO_SAMPLE_FRAME_QUALITY, quality),
                    maxEdgePx: VIDEO_SAMPLE_FRAME_MAX_EDGE_PX,
                },
            });
            if (!pending.length) {
                throw new Error('No frames could be extracted from the video');
            }

            // Every frame in ONE call. A single request yields a single verdict, a single usage
            // record and a single moderation job — several calls would have to be reconciled
            // into one decision here, and any rule for doing that is a rule for letting a bad
            // frame through.
            const moderation = await this.moderate(
                media,
                pending.map((frame) => toDataUrl('image/webp', frame.data)),
            );
            this.logModeration(ctx, moderation, 'frames', pending.length);
            if (!moderation.is_allowed) {
                return { status: 'rejected', reason: moderation.reason };
            }

            // Approved: only now do the frames go public. Every key is registered before the
            // first write, so a failure part-way through still leaves nothing behind.
            const frames = await video.publishFrames(pending, (index) => {
                const key = MediaHelper.previewScreenshotPath(mediaPath, index);
                deletePaths.add(key);
                return key;
            });
            const [poster] = frames;
            if (!poster) {
                throw new Error('No frames could be extracted from the video');
            }
            const framePaths = frames.map((frame) => frame.path);

            // Frame 0's bytes are in here too, since it IS the thumbnail.
            const previewsBytes = frames.reduce((total, frame) => total + frame.size, 0);
            log.info('Thumbnail compressed', {
                media_id: media.id,
                thumbnail_bytes: poster.size,
                previews_count: frames.length,
                previews_bytes: previewsBytes,
            });

            const targetSize = this.resolveTargetSize('VIDEO', video.sourceSize, compressionLevel);
            this.logCompressionStart(ctx);
            const optimized = await video.optimizeForWeb(mediaPath, { targetSize, quality });
            this.logCompressed(ctx, {
                bytes: optimized.size,
                targetSize,
                sourceBytes: video.sourceSize,
                reencoded: optimized.reencoded,
                video: optimized,
            });

            const preview = await this.resolveVideoPreview(ctx, video, optimized, quality);

            return {
                status: 'processed',
                result: {
                    bytes: optimized.size,
                    // The thumbnail IS `previews[0]`: one object, one key, two columns. That is
                    // what keeps every thumbnail consumer — grid tiles, video poster, OG and
                    // sitemap images, AI SEO metadata — working unchanged for video, and it means
                    // the frame is never written, billed or deleted twice.
                    thumbnail: poster,
                    previews: { paths: framePaths, bytes: previewsBytes },
                    // The clamped second, so the cover editor reopens on the frame actually
                    // stored. Null when nothing was picked, so the column keeps meaning "the
                    // artist chose this".
                    thumbnailTimeSeconds: pickedSeconds !== undefined ? poster.seekSeconds : null,
                    videoPreview: preview,
                    durationSeconds: optimized.durationSeconds,
                    // One entry per DISTINCT object: the thumbnail is inside the frames, and an
                    // aliased preview is the media itself.
                    billedObjects: [
                        { path: mediaPath, bytes: optimized.size },
                        ...frames.map((frame) => ({ path: frame.path, bytes: frame.size })),
                        ...(preview.bytes !== null
                            ? [{ path: preview.path, bytes: preview.bytes }]
                            : []),
                    ],
                },
            };
        });
    }

    /**
     * The video's preview clip, encoded only when the media itself will not do.
     *
     * When the compressed media is within both preview budgets (bytes AND clip length), the
     * media IS its own preview and the column points at `mediaPath`: no encode, no second object,
     * nothing charged against the user's quota. Callers therefore cannot assume the two keys
     * differ — the API's delete and its SEO-rename both account for that. Duration matters too: a
     * small file can still be a long, low-bitrate video.
     *
     * Otherwise the clip is encoded from the ORIGINAL source, not from the compressed output:
     * chaining lossy H.264 makes the second encoder spend its bits reproducing the first one's
     * blocking.
     *
     * @returns the key to store, with `bytes: null` when it is the media itself.
     */
    private async resolveVideoPreview(
        { media, mediaPath, deletePaths, log }: MediaJobContext,
        video: VideoSource,
        optimized: OptimizedVideo,
        quality: number,
    ): Promise<{ path: string; bytes: number | null }> {
        if (
            optimized.size <= PREVIEW_TARGET_BYTES &&
            optimized.durationSeconds <= PREVIEW_MAX_DURATION_SECONDS
        ) {
            log.info('Video is its own preview; no clip encoded', {
                media_id: media.id,
                duration_seconds: Math.round(optimized.durationSeconds),
            });
            return { path: mediaPath, bytes: null };
        }

        const path = MediaHelper.videoPreviewPath(mediaPath);
        deletePaths.add(path);
        const clip = await video.generatePreview(path, {
            targetSize: PREVIEW_TARGET_BYTES,
            quality,
            maxEdgePx: PREVIEW_MAX_EDGE_PX,
            // The service already clamps to the probed duration; this is the cap, not a guess.
            maxDurationSeconds: PREVIEW_MAX_DURATION_SECONDS,
        });
        log.info('Video preview clip encoded', {
            media_id: media.id,
            video_preview_bytes: clip.size,
            duration_seconds: clip.durationSeconds,
            bit_rate: clip.bitRate,
        });
        return { path, bytes: clip.size };
    }

    /**
     * Image: judged on one JPEG sample of the original, sent inline (see
     * {@link MODERATION_SAMPLE_MAX_EDGE_PX}), before anything is written. A rejected image costs
     * a download and a sample encode, and never reaches the public bucket.
     */
    private processImage(ctx: MediaJobContext): Promise<MediaOutcome> {
        const { media, originalKey, mediaPath, thumbnailPath, compressionLevel } = ctx;

        return this.computes.uploads().withImage(originalKey, async (image) => {
            const sample = await image.moderationSample(MODERATION_SAMPLE_MAX_EDGE_PX);
            const moderation = await this.moderate(media, toDataUrl('image/jpeg', sample));
            this.logModeration(ctx, moderation, 'sample', 1);
            if (!moderation.is_allowed) {
                return { status: 'rejected', reason: moderation.reason };
            }

            const thumbnail = await this.makeThumbnail(ctx, image);

            const targetSize = this.resolveTargetSize('IMAGE', image.sourceSize, compressionLevel);
            this.logCompressionStart(ctx);
            const optimized = await image.optimizeForWeb(mediaPath, {
                targetSize,
                quality: compressionLevelToQuality(compressionLevel),
            });
            this.logCompressed(ctx, {
                bytes: optimized.size,
                targetSize,
                sourceBytes: image.sourceSize,
                reencoded: optimized.reencoded,
            });

            return {
                status: 'processed',
                result: {
                    bytes: optimized.size,
                    thumbnail,
                    previews: null,
                    thumbnailTimeSeconds: null,
                    videoPreview: null,
                    durationSeconds: null,
                    billedObjects: [
                        { path: mediaPath, bytes: optimized.size },
                        { path: thumbnailPath, bytes: thumbnail.size },
                    ],
                },
            };
        });
    }

    /**
     * GIF: a vision model reads only an animated GIF's first frame, so a GIF is judged on frames
     * sampled across the whole animation, in one multi-frame call like a video's. A single-frame
     * GIF is judged on one sample, as an image is. Both are sent inline, before anything is written.
     */
    private processGif(ctx: MediaJobContext): Promise<MediaOutcome> {
        const { media, originalKey, mediaPath, thumbnailPath, compressionLevel } = ctx;

        return this.computes.uploads().withGif(originalKey, async (gif) => {
            const frames = await gif.sampleFrames(
                VIDEO_PREVIEW_FRAME_PERCENTAGES.length,
                VIDEO_SAMPLE_FRAME_MAX_EDGE_PX,
            );
            const moderation = await this.moderate(
                media,
                frames.length
                    ? frames.map((frame) => toDataUrl('image/jpeg', frame))
                    : toDataUrl('image/jpeg', await gif.moderationSample(MODERATION_SAMPLE_MAX_EDGE_PX)),
            );
            this.logModeration(ctx, moderation, frames.length ? 'frames' : 'sample', frames.length || 1);
            if (!moderation.is_allowed) {
                return { status: 'rejected', reason: moderation.reason };
            }

            const thumbnail = await this.makeThumbnail(ctx, gif);

            const targetSize = this.resolveTargetSize('GIF', gif.sourceSize, compressionLevel);
            this.logCompressionStart(ctx);
            const optimized = await gif.optimizeForWeb(mediaPath, {
                targetSize,
                quality: compressionLevelToQuality(compressionLevel),
            });
            this.logCompressed(ctx, {
                bytes: optimized.size,
                targetSize,
                sourceBytes: gif.sourceSize,
                reencoded: optimized.reencoded,
            });

            return {
                status: 'processed',
                result: {
                    bytes: optimized.size,
                    thumbnail,
                    previews: null,
                    thumbnailTimeSeconds: null,
                    videoPreview: null,
                    durationSeconds: null,
                    billedObjects: [
                        { path: mediaPath, bytes: optimized.size },
                        { path: thumbnailPath, bytes: thumbnail.size },
                    ],
                },
            };
        });
    }

    /**
     * Always a static WebP, whatever the media is. A GIF thumbnail would be a second animated
     * GIF — megabytes per grid tile, for a poster frame that costs ~20KB here.
     */
    private async makeThumbnail(
        { media, thumbnailPath, log }: MediaJobContext,
        source: ThumbnailSource,
    ): Promise<ImageAsset> {
        const thumbnail = await source.makeThumbnail(thumbnailPath, THUMBNAIL_ENCODE);
        log.info('Thumbnail compressed', {
            media_id: media.id,
            thumbnail_bytes: thumbnail.size,
        });
        return thumbnail;
    }

    /** One flow per media type. Anything that is not a video or a GIF is a still image. */
    private processByType(ctx: MediaJobContext): Promise<MediaOutcome> {
        switch (ctx.media.media_type) {
            case 'VIDEO':
                return this.processVideo(ctx);
            case 'GIF':
                return this.processGif(ctx);
            default:
                return this.processImage(ctx);
        }
    }

    /**
     * Re-encodes one finished image/GIF's thumbnail at the current thumbnail settings.
     *
     * The source is the media's STORED file — already compressed, the pristine upload is gone —
     * so the result can only be as good as that file. The thumbnail is written to a NEW
     * versioned key and the row follows (`thumbnail`, `thumbnail_bytes`), so the URL changes and
     * no cache can serve the old bytes. The old object is deleted once the row points elsewhere.
     *
     * Skipped, not failed, when the row no longer qualifies: it is gone, not COMPLETED, or a
     * video (its thumbnail is `previews[0]`, extracted by ffmpeg and billed inside
     * `previews_bytes`). Unexpected errors are rethrown so BullMQ retries; the media row is never
     * touched until the new thumbnail is safely written.
     */
    async regenerateThumbnail() {
        const log = this.logFor('regenerate-thumbnail');
        const { media_id } = this.job.payload as RegenerateMediaThumbnailJobInput;

        const media = await this.mediaRepository.findOneByColumn('id', media_id);
        if (!media) {
            log.info('Skipping thumbnail regeneration: media no longer exists', { media_id });
            return;
        }
        if (
            media.media_type === 'VIDEO' ||
            !MediaHelper.isCompleted(media) ||
            !media.url ||
            !media.thumbnail
        ) {
            log.info('Skipping thumbnail regeneration: media not eligible', {
                media_id,
                media_type: media.media_type,
                status: media.status,
            });
            return;
        }

        if (!(await this.storageService.exists(media.url))) {
            log.warn('Skipping thumbnail regeneration: source object missing', {
                media_id,
                url: media.url,
            });
            return;
        }

        // A NEW key, never the old one rewritten: the CDN serves the stored key at a stable,
        // unsigned URL with `max-age=1y, immutable`, so overwriting would leave every browser,
        // CloudFront and the next/image optimizer showing the old bytes. The old object is
        // deleted below, once the row no longer references it.
        const newKey = MediaHelper.versionedThumbnailPath(
            media.thumbnail,
            randomBytes(4).toString('hex'),
        );
        // The stored file is fetched to disk, never into memory, and the new thumbnail is
        // uploaded to `newKey` straight from there.
        const { published } = this.computes;
        const thumbnail = await (media.media_type === 'GIF'
            ? published.withGif(media.url, (gif) => gif.makeThumbnail(newKey, THUMBNAIL_ENCODE))
            : published.withImage(media.url, (image) => image.makeThumbnail(newKey, THUMBNAIL_ENCODE)));

        try {
            // The SEO rename moves `media.thumbnail` to a new key. If that happened while this
            // job was encoding, pointing the row at our key would undo it, so back off.
            const latest = await this.mediaRepository.findOneByColumn('id', media.id);
            if (!latest || latest.thumbnail !== media.thumbnail) {
                await this.storageService.delete(newKey);
                log.info('Skipping thumbnail regeneration: thumbnail changed while encoding', {
                    media_id,
                });
                return;
            }

            await this.mediaRepository.updateById(media.id, {
                thumbnail: newKey,
                thumbnail_bytes: thumbnail.size,
            });
        } catch (error) {
            // Written but never referenced: do not leave the orphan behind before BullMQ retries.
            await this.storageService.delete(newKey);
            throw error;
        }

        // The row no longer points at the old object, so it is an orphan: delete it, as every
        // other versioned-key rewrite in the codebase does. Guarded against aliasing — a
        // thumbnail that is the media itself or one of its preview frames must never be removed
        // — and a failed delete only leaves an orphan behind, it must not fail a finished job.
        const previousKey = media.thumbnail;
        if (
            previousKey !== newKey &&
            previousKey !== media.url &&
            !media.previews?.includes(previousKey)
        ) {
            try {
                await this.storageService.delete(previousKey);
            } catch (error) {
                log.warn('Could not delete the previous thumbnail object', {
                    media_id,
                    previous_path: previousKey,
                    reason: error instanceof Error ? error.message : String(error),
                });
            }
        }

        // The new object is part of the user's storage ledger and their stored metric.
        await Promise.all([
            QueueHelper.createStorageRequestJob({
                path: newKey,
                bytes: thumbnail.size,
                user_id: media.user_id,
            }, this.traceLog()),
            QueueHelper.createComputeUserMetricsJob(media.user_id, this.traceLog()),
        ]);

        await this.requestEdgePurge(media.user_id, log);

        log.info('Thumbnail regenerated', {
            media_id,
            user_id: media.user_id,
            previous_path: media.thumbnail,
            thumbnail_path: newKey,
            before_bytes: media.thumbnail_bytes,
            after_bytes: thumbnail.size,
        });
    }

    /**
     * Moves a finished video's cover to the second the artist picked.
     *
     * The frame comes from the media's STORED MP4 — the pristine upload is gone — which is ample
     * for a poster-sized WebP. It replaces `previews[0]` in place, so `thumbnail === previews[0]`
     * keeps holding and every consumer of that alias (billing, `storageBytes`, the SEO rename)
     * stays correct without a second code path. Like {@link regenerateThumbnail} it writes a NEW
     * versioned key and deletes the old object only once the row points elsewhere.
     *
     * Last pick wins, whatever order jobs run or retry in. The payload's `seq` is the
     * `cover_requested_seq` the api claimed for this pick: a job whose seq is no longer the
     * requested one is superseded and stays silent (the newer job answers the editor), and the
     * commit is one conditional UPDATE that only lands while the seq, the thumbnail it rebased on
     * and an idle row all still hold. A seq already applied (a retry after the commit) only
     * re-sends the idempotent side effects. Jobs queued before the sequence existed carry no seq
     * and are applied unguarded. The jobs layer runs every media job under the media's lock, so
     * nothing else of this media's runs meanwhile; the api and SEO renames can still write, which
     * is why the row is re-read before the commit and the commit is conditional.
     *
     * If the thumbnail moved while encoding (an SEO rename), the cover is applied on top of the
     * moved keys rather than dropped.
     *
     * The frame is moderated on its own before it is used. The samples judged at upload are ten
     * points in the clip, not every frame of it, so a cover picked between them has never been
     * seen by the model. A rejected frame leaves the old cover in place; the verdict is recorded
     * by `moderateContent` as any other is, so the strike rules still apply.
     */
    async setVideoThumbnail() {
        const log = this.logFor('set-video-thumbnail');
        const payload = this.job.payload as Partial<SetVideoThumbnailJobInput> | undefined;
        const seq = coverSeqOf(payload);
        try {
            await this.applyVideoThumbnail(log, seq);
        } catch (error) {
            if (!isPermanentMediaError(error) && !this.job.isFinalAttempt) throw error;

            // Settled: nothing changed, and the editor is still waiting to hear so, unless a newer
            // pick will answer it. The row is untouched on every failure path, so the notification
            // carries the old cover.
            const mediaId = payload?.media_id;
            const media = await this.mediaRepository.findOneByColumn('id', mediaId);
            const notified = !!media && (await this.isLatestCoverPick(media.id, seq));
            log.error('Cover change failed; keeping the previous cover', {
                media_id: mediaId,
                seq,
                attempt: this.job.attempt,
                notified,
                reason: error instanceof Error ? error.message : String(error),
            });
            if (media && notified) await this.notifyMediaUpdate(media);
        }
    }

    /** Whether `seq` is still the artist's latest cover pick. Unguarded (legacy) jobs always are. */
    private async isLatestCoverPick(mediaId: number, seq: number | null): Promise<boolean> {
        if (seq === null) return true;
        return (await this.mediaRepository.findCoverSeq(mediaId))?.requested === seq;
    }

    private async applyVideoThumbnail(log: WorkerLogger, seq: number | null) {
        const { media_id, thumbnail_time_seconds } = this.job.payload as SetVideoThumbnailJobInput;
        const guarded = seq !== null;
        if (!guarded) {
            log.info('Cover change without a sequence; applying unguarded', { media_id, step: 'legacy-payload' });
        }

        const media = await this.mediaRepository.findOneByColumn('id', media_id);
        if (!media) {
            log.info('Skipping cover change: media no longer exists', { media_id });
            return;
        }

        if (guarded) {
            const seqs = await this.mediaRepository.findCoverSeq(media_id);
            if (!seqs) {
                log.info('Skipping cover change: media no longer exists', { media_id });
                return;
            }
            if (seqs.requested !== seq) {
                // A newer pick exists; its job answers the editor.
                log.info('Cover change superseded', {
                    media_id,
                    seq,
                    requested_seq: seqs.requested,
                    step: 'before-extract',
                });
                return;
            }
            if (seqs.applied === seq) {
                // A retry after the commit: the cover is in place, only its follow-ups may be missing.
                await this.resendCoverSideEffects(media, seq, log);
                return;
            }
        }

        if (
            media.media_type !== 'VIDEO' ||
            !media.completed_at ||
            !!media.blocked_at ||
            media.status === 'FAILED' ||
            !media.url ||
            !media.thumbnail ||
            // Only the aliased layout is understood here. Anything else predates previews and
            // has no frame list to keep in step.
            media.previews?.[0] !== media.thumbnail
        ) {
            log.info('Skipping cover change: media not eligible', {
                media_id,
                media_type: media.media_type,
                status: media.status,
            });
            return;
        }

        // UPDATING / GENERATING_METADATA: the first SEO generation renames every key this job is
        // about to touch. Thrown so BullMQ backs off and retries once the row is released, rather
        // than dropping the artist's pick.
        if (MediaHelper.isLoading(media)) {
            throw new Error(`Media [${media_id}] is busy (${media.status}); retrying the cover change`);
        }

        if (!(await this.storageService.exists(media.url))) {
            log.warn('Skipping cover change: source object missing', { media_id, url: media.url });
            return;
        }

        const newKey = MediaHelper.versionedThumbnailPath(
            media.thumbnail,
            randomBytes(4).toString('hex'),
        );
        // The stored MP4 is fetched to disk, never into memory; the frame is extracted there and
        // uploaded to `newKey`.
        const cover = await this.computes.published.withVideo(media.url, (video) =>
            video.extractFrameAt(newKey, {
                seconds: thumbnail_time_seconds,
                encode: THUMBNAIL_ENCODE,
            }),
        );

        let previousKey: string;
        let committed: Media;
        try {
            const { moderation } = await this.aiModerationService.moderateContent(
                await this.storageService.getUrl(newKey),
                { user_id: media.user_id },
                this.traceLog(),
            );
            if (!moderation.is_allowed) {
                await this.storageService.delete(newKey);
                if (guarded) {
                    const seqs = await this.mediaRepository.findCoverSeq(media_id);
                    // Row gone while moderating: same line as the before-commit check; nobody to notify.
                    if (!seqs) {
                        log.info('Skipping cover change: media no longer exists', { media_id, step: 'after-moderation' });
                        return;
                    }
                    if (seqs.requested !== seq) {
                        log.info('Cover change rejected but superseded', {
                            media_id,
                            seq,
                            requested_seq: seqs.requested,
                            severity: moderation.severity,
                            step: 'after-moderation',
                        });
                        return;
                    }
                }
                log.warn('Cover change rejected by moderation; keeping the previous cover', {
                    media_id,
                    seq,
                    seek_seconds: cover.seekSeconds,
                    severity: moderation.severity,
                    reason: moderation.reason,
                });
                // The editor is waiting on this notification; an unchanged cover is its answer.
                await this.notifyMediaUpdate(media);
                return;
            }

            // Re-read before the commit: the api or an SEO rename may have changed the row while
            // this job was encoding and waiting on moderation.
            const latest = await this.mediaRepository.findOneByColumn('id', media.id);
            const seqs = guarded ? await this.mediaRepository.findCoverSeq(media.id) : null;
            if (!latest || (guarded && !seqs)) {
                await this.storageService.delete(newKey);
                log.info('Skipping cover change: media no longer exists', { media_id, step: 'before-commit' });
                return;
            }
            if (guarded && seqs!.requested !== seq) {
                await this.storageService.delete(newKey);
                log.info('Cover change superseded', {
                    media_id,
                    seq,
                    requested_seq: seqs!.requested,
                    step: 'before-commit',
                });
                return;
            }
            if (MediaHelper.isLoading(latest)) {
                // Caught below: the new key is removed and BullMQ retries once it is released.
                throw new Error(`Media [${media_id}] became busy (${latest.status}); retrying the cover change`);
            }
            if (!latest.thumbnail || latest.previews?.[0] !== latest.thumbnail) {
                await this.storageService.delete(newKey);
                // The pick will never land on this layout; the editor still needs its answer.
                await this.notifyMediaUpdate(latest);
                log.info('Skipping cover change: media not eligible', {
                    media_id,
                    media_type: latest.media_type,
                    status: latest.status,
                    step: 'before-commit',
                });
                return;
            }

            // An SEO rename moved the keys while this job was encoding: apply the cover on top of
            // them (the new key keeps the old base name until the next rename, which is cosmetic).
            previousKey = latest.thumbnail;
            if (latest.thumbnail !== media.thumbnail) {
                log.info('Cover change applied on moved keys', {
                    media_id,
                    seq,
                    previous_path: latest.thumbnail,
                    step: 'rebase',
                });
            }

            const applied = await this.mediaRepository.applyVideoCover(
                media.id,
                { expectedThumbnail: latest.thumbnail, seq: guarded ? seq : null },
                {
                    thumbnail: newKey,
                    previews: [newKey, ...latest.previews.slice(1)],
                    thumbnail_bytes: cover.size,
                    // `thumbnail_bytes` is exactly the old `previews[0]`'s size — same object — so
                    // swapping one for the other keeps `previews_bytes` the sum it claims to be.
                    previews_bytes:
                        (latest.previews_bytes ?? latest.thumbnail_bytes) -
                        latest.thumbnail_bytes +
                        cover.size,
                    thumbnail_time_seconds: cover.seekSeconds,
                    shape: resolveShape(cover.width, cover.height),
                    aspect_ratio: resolveAspectRatio(cover.width, cover.height),
                },
            );
            if (!applied) {
                // Something wrote between the re-read and the commit; the retry re-classifies it.
                throw new Error('Cover commit lost a race; retrying');
            }
            committed = applied;
        } catch (error) {
            // Written but never referenced: do not leave the orphan behind before BullMQ retries.
            await this.storageService.delete(newKey);
            throw error;
        }

        // The old cover is an orphan now, but cached pages and the SEO metadata still hand out its
        // key, so it is deleted after they have all expired rather than out from under them. A
        // failure to schedule that only leaves an orphan behind; it must not fail a finished job.
        try {
            await QueueHelper.createDeleteReplacedMediaObjectJob(
                { media_id: media.id, path: previousKey },
                REPLACED_COVER_DELETE_DELAY_MS,
                this.traceLog(),
            );
        } catch (error) {
            log.warn('Could not schedule deletion of the previous cover object', {
                media_id,
                previous_path: previousKey,
                reason: error instanceof Error ? error.message : String(error),
            });
        }

        await Promise.all([
            // `og:image` comes from a cache keyed by the thumbnail PATH; drop it so shares pick
            // up the new cover now instead of in a day.
            QueueHelper.createInvalidateMediaSeoCacheJob({ public_id: committed.public_id }, this.traceLog()),
            QueueHelper.createStorageRequestJob({
                path: newKey,
                bytes: cover.size,
                user_id: media.user_id,
            }, this.traceLog()),
            QueueHelper.createComputeUserMetricsJob(media.user_id, this.traceLog()),
            this.notifyMediaUpdate(committed),
        ]);

        await this.requestEdgePurge(media.user_id, log);

        log.success('Video cover changed', {
            media_id,
            seq,
            user_id: media.user_id,
            previous_path: previousKey,
            thumbnail_path: newKey,
            seek_seconds: cover.seekSeconds,
            before_bytes: media.thumbnail_bytes,
            after_bytes: cover.size,
        });
    }

    /**
     * A cover already committed for this seq (the job is a retry after the commit): re-sends only
     * the follow-ups that are safe to repeat. Not the storage-ledger row (each send inserts one) and
     * not the delete of the previous cover (its key is no longer known here).
     */
    private async resendCoverSideEffects(media: Media, seq: number, log: WorkerLogger) {
        log.info('Cover change already applied', { media_id: media.id, seq, step: 'resend-side-effects' });
        await Promise.all([
            QueueHelper.createInvalidateMediaSeoCacheJob({ public_id: media.public_id }, this.traceLog()),
            QueueHelper.createComputeUserMetricsJob(media.user_id, this.traceLog()),
            this.notifyMediaUpdate(media),
        ]);
        await this.requestEdgePurge(media.user_id, log);
    }

    /**
     * Deletes a storage object a media stopped referencing, once the caches that could still
     * serve it have expired (see {@link REPLACED_COVER_DELETE_DELAY_MS}).
     *
     * Re-checked against the row first: whatever was true when the job was scheduled, an object
     * the media points at again — any column — is never deleted. A media that is gone entirely
     * no longer references anything, and the API's delete only removed the keys its row named, so
     * this one is still an orphan and goes too.
     */
    async deleteReplacedObject() {
        const log = this.logFor('delete-replaced-object');
        const { media_id, path } = this.job.payload as DeleteReplacedMediaObjectJobInput;

        const media = await this.mediaRepository.findOneByColumn('id', media_id);
        const referenced =
            !!media &&
            (media.url === path ||
                media.thumbnail === path ||
                media.video_preview === path ||
                !!media.previews?.includes(path));
        if (referenced) {
            log.info('Skipping replaced object deletion: the media references it again', {
                media_id,
                path,
            });
            return;
        }

        await this.storageService.delete(path);
        log.info('Replaced object deleted', { media_id, path });
    }

    /**
     * Whether the payload names the original in the private bucket and the media's public key,
     * as the API that claimed the upload always does.
     */
    private static isValidJobSource(source: MediaJobSource | undefined): source is MediaJobSource {
        return (
            !!source?.original_key?.startsWith(`${PRIVATE_ORIGINALS_PREFIX}/`) &&
            !!source.media_path?.startsWith('users/')
        );
    }

    /**
     * Removes the job's own original from the private bucket once nothing will read it again.
     * Never throws: a leftover original is not worth failing or retrying the job for, since the
     * bucket's backstop expiry and the tombstone cleanup remove it later.
     */
    private async deleteOriginal(
        media: Media,
        originalKey: string,
        reason: OriginalDeleteReason,
        log: WorkerLogger,
    ) {
        const fields = { media_id: media.id, step: 'delete-original', reason };
        try {
            if (await this.privateStorage().delete(originalKey)) {
                log.info('Original deleted from private storage', fields);
                return;
            }
            log.error('Could not delete original from private storage', fields);
        } catch (error) {
            log.error('Could not delete original from private storage', {
                ...fields,
                error_name: error instanceof Error ? error.name : typeof error,
            });
        }
    }

    async processMedia() {
        const log = this.logFor('create');
        // Typed as required, but read from a queue: a payload without it is guarded below.
        const { media, generate_metadata, source: jobSource } = this.job.payload as Partial<MediaJobDto> & Pick<MediaJobDto, 'media'>;
        const extension = MediaHelper.outputExtension(media.media_type);
        // Only our API builds this payload, so a missing source or keys outside these prefixes
        // "can't happen". Nothing is deleted: a key that is not what it claims to be could be
        // anyone's.
        if (!MediaProcessor.isValidJobSource(jobSource)) {
            log.critical('Media job source keys are invalid', {
                media_id: media.id,
                step: 'validate-source',
            });
            await this.markFailed(media, 'Media has no storage path', log);
            return;
        }
        const { original_key: originalKey, media_path: mediaPath } = jobSource;
        const deleteOriginal = (reason: OriginalDeleteReason) =>
            this.deleteOriginal(media, originalKey, reason, log);
        const thumbnailPath = MediaHelper.thumbnailPath(mediaPath);
        // Grows as the job commits to each key. A video's frames and its preview clip cannot be
        // named up front — the frame count comes from the extractor and the clip's key depends
        // on whether one is needed at all — and every key that gets written has to be reachable
        // from the failure branches below, or a rejected upload leaves orphans behind.
        //
        // Public keys only: the private original is removed through `deleteOriginal` instead.
        const deletePaths = new Set([mediaPath, thumbnailPath]);
        // Gates the catch below: once the row is COMPLETED the output is real, and a later error
        // must not be allowed to revert it or delete it.
        let completed = false;

        try {
            log.info('Process media job', {
                media_id: media.id,
                public_id: media.public_id,
                user_id: media.user_id,
                status: media.status,
                media_type: media.media_type,
                source_store: 'private',
            });

            // BullMQ redelivers a job whose lock it lost, and `media` is the snapshot taken when
            // the job was queued (still UPLOADING), so the only way to notice that an earlier
            // attempt already finished is to read the row back.
            //
            // Without this guard a redelivery re-ran the whole pipeline against storage that the
            // first attempt had already rewritten: video died on a source its own first attempt
            // had deleted and then deleted the finished output on the way out, while images
            // silently re-compressed the first attempt's output once per attempt.
            const current = await this.mediaRepository.findOneByColumn('id', media.id);
            if (!current) {
                log.info('Skipping media processing: media no longer exists', {
                    media_id: media.id,
                    public_id: media.public_id,
                });
                // Its own key only, never a prefix: a newer upload may share the media's folder.
                await deleteOriginal('skipped');
                return;
            }
            if (MediaHelper.isCompleted(current)) {
                log.info('Skipping media processing: already completed by an earlier attempt', {
                    media_id: media.id,
                    public_id: media.public_id,
                    completed_at: current.completed_at,
                });
                await deleteOriginal('skipped');
                return;
            }

            const outcome = await this.processByType({
                media,
                originalKey,
                mediaPath,
                thumbnailPath,
                compressionLevel: media.compression_level || DEFAULT_COMPRESSION_LVL,
                deletePaths,
                log,
            });
            if (outcome.status === 'rejected') {
                // Nothing was written for the media itself before the verdict; the public keys
                // go anyway, as they always have.
                await this.markFailed(media, outcome.reason, log, {
                    deletePaths: [...deletePaths],
                });
                await deleteOriginal('rejected');
                return;
            }
            const { result } = outcome;

            // The same arithmetic the row will be stored with, so the quota gate and the
            // recomputed metric can never disagree: an aliased asset contributes nothing, and
            // `thumbnail` is inside `previews_bytes` rather than added on top of it.
            const totalSize = MediaHelper.storageBytes({
                bytes: result.bytes,
                thumbnail_bytes: result.thumbnail.size,
                previews_bytes: result.previews?.bytes ?? null,
                video_preview_bytes: result.videoPreview?.bytes ?? null,
            });
            // The quota check and the write that completes the media are one step per user. Image
            // jobs run side by side, so without the lock several of one user's uploads read the same
            // free space, all fit, and together go over the plan. Everything slow has already run;
            // only this short step waits for the user's other jobs. It nests inside the per-media
            // lock the jobs layer holds for this whole job; the namespaces differ, and a storage
            // lock is never held while a media lock is taken, so the two cannot deadlock.
            const completion = await this.mediaRepository.withStorageLock(media.user_id, async () => {
                const limitReason = await this.checkUserLimits(
                    media.user_id,
                    totalSize,
                    false,
                    media.id,
                );
                if (limitReason) return { limitReason, completedMedia: null };

                // Kept: `media` is the snapshot the job was queued with (still `UPLOADING`,
                // `completed_at: null`), so anything asking "is this media done?" has to read the row
                // this write returns, not the payload.
                const completedMedia = await this.mediaRepository.updateById(media.id, {
                    bytes: result.bytes,
                    thumbnail_bytes: result.thumbnail.size,
                    thumbnail: result.thumbnail.path,
                    previews: result.previews?.paths ?? null,
                    previews_bytes: result.previews?.bytes ?? null,
                    thumbnail_time_seconds: result.thumbnailTimeSeconds,
                    video_preview: result.videoPreview?.path ?? null,
                    // Null when the clip is the media itself: those bytes are already `bytes`, and
                    // repeating them here would double-charge the user's storage.
                    video_preview_bytes: result.videoPreview?.bytes ?? null,
                    // For VideoObject.duration and the video sitemap. Only sent for video, so images and
                    // GIFs never depend on the column (it arrived by migration, run after the deploy).
                    ...(result.durationSeconds !== null
                        ? { duration_seconds: Math.round(result.durationSeconds) }
                        : {}),
                    url: mediaPath,
                    extension,
                    // From the THUMBNAIL rather than the media itself: for video that is the only
                    // option, and for images it is equivalent — the thumbnail is fitted `inside` its
                    // box, whose aspect error is far below the gap between aspect-ratio buckets.
                    shape: resolveShape(result.thumbnail.width, result.thumbnail.height),
                    aspect_ratio: resolveAspectRatio(result.thumbnail.width, result.thumbnail.height),
                    status: 'COMPLETED',
                    completed_at: new Date(),
                    failed_reason: null,
                });
                return { limitReason: null, completedMedia };
            });
            if (completion.limitReason !== null) {
                // The outputs are already in storage (each step uploads what it produces), so
                // they are removed along with the original. Settled: no attempt reads it again.
                await this.markFailed(media, completion.limitReason, log, {
                    deletePaths: [...deletePaths],
                });
                await deleteOriginal('failed');
                return;
            }
            const completedMedia = completion.completedMedia;
            completed = true;
            // Deliberately after the commit, never before it: a crash between a delete and the
            // commit would strand the media, with neither a finished row for the retry to skip nor
            // the original it needs to redo the work. Before the liveness check, so a media
            // deleted mid-job still loses its original. Never throws, so nothing below depends on it.
            await deleteOriginal('completed');
            if (!(await this.mediaRepository.findOneByColumn('id', media.id))) {
                log.info('Skipping post-processing effects: media is no longer live', {
                    media_id: media.id,
                    user_id: media.user_id,
                });
                return;
            }
            // Never throws.
            await this.recordFirstArtwork(completedMedia);

            if (!(await this.mediaRepository.findOneByColumn('id', media.id))) {
                log.info('Skipping media completion notification: media is no longer live', {
                    media_id: media.id,
                    user_id: media.user_id,
                });
                return;
            }

            await Promise.all([
                ...result.billedObjects.map((object) =>
                    QueueHelper.createStorageRequestJob({
                        path: object.path,
                        bytes: object.bytes,
                        user_id: media.user_id,
                    }, this.traceLog()),
                ),
                QueueHelper.createComputeUserMetricsJob(media.user_id, this.traceLog()),
                QueueHelper.createUpdateProfileStatusJob({
                    user_id: media.user_id,
                    fields: { has_media: true },
                }, this.traceLog()),
                this.notifyMediaUpdate(media),
            ]);
            // Only now is the upload public.
            await this.requestEdgePurge(media.user_id, log);

            log.info('Media processing completed', {
                media_id: media.id,
                public_id: media.public_id,
                bytes: result.bytes,
                thumbnail_bytes: result.thumbnail.size,
                thumbnail_path: result.thumbnail.path,
                media_path: mediaPath,
                storage_bytes: totalSize,
                ...(result.previews ? { preview_paths: result.previews.paths } : {}),
                ...(result.videoPreview
                    ? {
                        video_preview_path: result.videoPreview.path,
                        // False means the media is its own preview — worth having in the log,
                        // since it is the difference between one stored object and two.
                        video_preview_encoded: result.videoPreview.bytes !== null,
                    }
                    : {}),
            });

            if (generate_metadata) {

                log.info('Generating metadata after media process', {
                    media_id: media.id,
                    user_id: media.user_id,
                });
                if (!MediaHelper.isCompleted(completedMedia)) {
                    log.info(
                        `Skipping generate media metadata: media [${media.id}] not eligible`,
                        {
                            media_id: media.id,
                            status: completedMedia?.status,
                            completed_at: completedMedia?.completed_at,
                            blocked_at: completedMedia?.blocked_at,
                        },
                    );

                } else {
                    await QueueHelper.createGenerateMediaMetadataAndNotifyJob({
                        media_id: media.id,
                        user_id: media.user_id
                    }, this.traceLog())
                }
            }
        } catch (error) {
            const message =
                error instanceof Error ? error.message : 'Media processing failed';

            // This catch covers everything after the COMPLETED commit too - the follow-up queue
            // jobs and the metadata hand-off. Marking FAILED there would revert a good row, and
            // `deletePaths` would delete the media and thumbnail that are already serving.
            // Whatever broke here is bookkeeping; the upload itself succeeded.
            if (completed) {
                log.error('Media processing follow-up failed after completion', {
                    media_id: media.id,
                    user_id: media.user_id,
                    error_name: error instanceof Error ? error.name : typeof error,
                });
                return;
            }

            // Some failures are decided by the upload itself: a 400-megapixel animation, a
            // 12-minute video, a file with no video stream in it. Retrying those is not merely
            // pointless, it is expensive and slow in a way the user feels. Every attempt re-runs
            // the whole pipeline ahead of the error — re-downloading the source, and paying
            // OpenAI for another moderation verdict that is billed to this user's token usage —
            // only to arrive at the identical message. A 18MB GIF over the pixel budget cost
            // three downloads and three vision calls to reach a conclusion the first probe had.
            //
            // So this one is settled now: FAILED, with the reason, and storage cleaned up. The
            // user gets an answer in seconds instead of after two backoffs, and `deletePaths` is
            // safe to act on precisely because no later attempt is coming for that source.
            if (isPermanentMediaError(error)) {
                log.warn('Media input cannot be processed; failing without a retry', {
                    media_id: media.id,
                    public_id: media.public_id,
                    attempt: this.job.attempt,
                    failed_reason: message,
                });
                await this.markFailed(media, message, log, {
                    deletePaths: [...deletePaths],
                });
                await deleteOriginal('failed');
                return;
            }

            // `createProcessMediaJob` configures `attempts: 3` with an exponential backoff —
            // but that config does nothing unless BullMQ is told this attempt failed. Every
            // path above returns normally, which the Worker reads as SUCCESS, so a plain
            // `return` here would too: it resolves `processMedia()`'s promise, BullMQ marks the
            // job COMPLETED, and the other two configured attempts never run. That is exactly
            // what happened to a video whose transcode overran its timeout — a single slow
            // encode became a permanent failure with zero retries, because nothing ever told
            // the queue to retry it.
            //
            // Rethrowing is what actually engages `attempts`/`backoff`. `isFinalAttempt` is the
            // exact arithmetic BullMQ's `Job.shouldRetryJob` uses internally: this is the last
            // attempt precisely when the attempts already consumed + 1 >= `attempts`. On every
            // earlier attempt the row is left as-is (still its pre-job status, e.g. UPLOADING)
            // rather than flapping to FAILED and back if the retry succeeds, and nothing in `deletePaths` is deleted, nor the original
            // above all, since the next attempt reads that same original back from storage.
            if (!this.job.isFinalAttempt) {
                throw error;
            }

            await this.markFailed(media, message, log, {
                deletePaths: [...deletePaths],
            });
            await deleteOriginal('failed');
        }
    }
}
