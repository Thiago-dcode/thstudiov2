import { randomBytes } from "node:crypto";
import {
    JOB_DELETE_REPLACED_MEDIA_OBJECT,
    JOB_PROCESS_MEDIA,
    JOB_REGENERATE_MEDIA_THUMBNAIL,
    JOB_SET_VIDEO_THUMBNAIL,
} from "@repo/common-lib/constants/queues";
import { SEO_METADATA_CACHE_TTL } from "@repo/common-lib/constants/cache";
import { Job } from "bullmq";
import { StorageService } from '@repo/backend-lib/services/storage-service';
import { FactoryStorageService } from '@repo/backend-lib/services/storage-service';
import { compressConfig, s3StorageConfig } from "@repo/backend-lib/config/storage";
import { AiModerationService } from "@repo/backend-lib/services/ai-moderation-service";
import { FactoryLLMService } from "@repo/backend-lib/services/llm-service";
import { openAiLLMConfig } from "@repo/backend-lib/config/llm";
import { workerLogger, workerTraceCarrier, type WorkerLogger } from "../logging";
import {
    compressionLevelToQuality,
    CompressService,
    isPermanentMediaError,
    PREVIEW_MAX_EDGE_PX,
    PREVIEW_TARGET_BYTES,
    THUMBNAIL_MAX_EDGE_PX,
    THUMBNAIL_QUALITY,
    THUMBNAIL_TARGET_BYTES,
    VIDEO_SAMPLE_FRAME_MAX_EDGE_PX,
    VIDEO_SAMPLE_FRAME_QUALITY,
    VIDEO_SAMPLE_FRAME_TARGET_BYTES,
} from '@repo/backend-lib/services/compress-service';
import {
    CompressionOutput,
    VideoCompressionOutput,
    VideoFrameOutput,
} from '@repo/backend-lib/services/compress-service';
import { ContentModerationFields } from '@repo/common-lib/types/ai';
import { FactoryCompressService } from '@repo/backend-lib/services/compress-service';
import {
    DeleteReplacedMediaObjectJobInput,
    Media,
    MediaJobDto,
    RegenerateMediaThumbnailJobInput,
    SetVideoThumbnailJobInput,
} from "@repo/common-lib/types/media";
import { MediaRepository } from "@repo/database/repositories/media";
import { UserExtraDataRepository } from "@repo/database/repositories/user-extra-data";
import { PlansRepository } from "@repo/database/repositories/plans";
import { UserMilestonesRepository } from "@repo/database/repositories/user-milestones";
import { milestoneKey } from "@repo/common-lib/constants/milestones";
import type { MilestoneMediaType, MilestoneParams } from "@repo/common-lib/types/user-milestone";
import { QueueHelper, type LogTraceCarrier } from "@repo/backend-lib/utils";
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

/**
 * How long a replaced cover outlives its replacement. Past the longest cache that can still hand
 * out its key — the SEO metadata (`og:image`), cached by path for a day — so no page or share
 * card is ever left pointing at an object that is gone.
 */
const REPLACED_COVER_DELETE_DELAY_MS = SEO_METADATA_CACHE_TTL + 60 * 60 * 1000;

export class MediaProcessor {
    constructor(
        private readonly job: Job,
        private readonly storageService: StorageService,
        private readonly compressService: CompressService,
        private readonly aiModerationService: AiModerationService,
        private readonly mediaRepository: MediaRepository,
        private readonly userExtraDataRepository: UserExtraDataRepository,
        private readonly plansRepository: PlansRepository,
        private readonly logFor: (operation: string) => WorkerLogger,
        private readonly userMilestonesRepository: UserMilestonesRepository,
    ) { }

    static async handle(job: Job): Promise<void> {
        const instance = new MediaProcessor(
            job,
            FactoryStorageService.create(s3StorageConfig),
            FactoryCompressService.create(compressConfig),
            AiModerationService.instance(FactoryLLMService.create(openAiLLMConfig)),
            MediaRepository.instance(),
            UserExtraDataRepository.instance(),
            PlansRepository.instance(),
            // The job's own logger per flow, with the trace id of whoever enqueued it (the upload request).
            (operation) => workerLogger('media', job, { operation }),
            UserMilestonesRepository.instance(),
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

    /** Returns a user-facing failure reason, or null when within limits. */
    private async checkUserLimits(
        userId: number,
        totalSizeBytes: number,
        enforceCompressionLevel: boolean,
    ): Promise<string | null> {
        const [userExtraData, userPlan] = await Promise.all([
            this.userExtraDataRepository.findByUserId(userId),
            this.resolveUserPlan(userId),
        ]);

        const sizeMb = Math.round(bytesToMB(totalSizeBytes) * 100) / 100;

        if (
            !UserLimits.storageSize({
                userExtraData,
                userPlan,
                incomingSize: sizeMb,
            })
        ) {
            return `Media size limit exceeded. Current: ${userExtraData.storage_used_mb}MB, Adding: ${sizeMb}MB, Max allowed: ${userPlan.storage_limit_mb}MB`;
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
     * Every branch gets the level as a real quality argument, because for none of them is the byte
     * target enough on its own.
     *
     * `targetSize` is a CEILING that a refine loop chases only when the first encode overshoots
     * it, and images and GIFs routinely land far underneath — an 18MB GIF compressed to 1.5MB
     * against a 5MB target, so the loop ran zero passes and the two ends of the ladder produced
     * byte-identical files. Video never had that problem for a different reason: an encode costs
     * minutes, so the level always had to reach libx264 as CRF on the first attempt.
     */
    private optimize(
        mediaType: Media['media_type'],
        buffer: Buffer,
        targetSize: number,
        compressLevel: NonNullable<Media['compression_level']>,
    ): Promise<CompressionOutput | VideoCompressionOutput> {
        const quality = compressionLevelToQuality(compressLevel);
        if (mediaType === 'VIDEO') {
            return this.compressService.optimizeVideo(buffer, targetSize, quality);
        }
        if (mediaType === 'GIF') {
            return this.compressService.optimizeGif(buffer, targetSize, quality);
        }
        return this.compressService.optimizeImageToWebp(buffer, targetSize, quality);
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

    /**
     * Produces the thumbnail and the moderation verdict in the order the media type requires.
     *
     * For video the frames have to be extracted AND uploaded first: moderation is a vision call
     * over URLs (`image_url`) and cannot read an MP4, so those frames are what gets judged.
     * Judging before the transcode is also what makes a rejection cheap — banned content never
     * reaches ffmpeg. The trade is that a rejected video leaves its frames in the bucket, which
     * is why the caller deletes them alongside the source.
     *
     * Images and GIFs keep the original order: the stored upload is already something the
     * vision model can read, so there is nothing to gain from writing the thumbnail first.
     */
    private async buildThumbnailAndModerate(
        media: Media,
        buffer: Buffer,
        sourcePath: string,
        mediaPath: string,
        thumbnailPath: string,
        /**
         * Keys this job may have to clean up. The video branch registers its frames the moment
         * it knows their names, so a failure part-way through those uploads still leaves nothing
         * behind in the bucket.
         */
        deletePaths: Set<string>,
        /**
         * The media's own level, which the thumbnail is encoded at too. A tile that stays
         * pristine while the media it stands for is squeezed misrepresents that media.
         */
        compressLevel: NonNullable<Media['compression_level']>,
    ): Promise<{
        thumbnail: CompressionOutput;
        /** Where the thumbnail lives: `previews[0]`'s key for video, the poster key otherwise. */
        thumbnailPath: string;
        /** Video only. The frames moderation judged, `previews[0]` being the thumbnail itself. */
        previews: VideoFrameOutput[] | null;
        /**
         * Video only: the second the picked cover was actually taken at, after clamping. Null when
         * nothing was picked, so the column keeps meaning "the artist chose this".
         */
        thumbnailTimeSeconds: number | null;
        previewPaths: string[] | null;
        moderation: ContentModerationFields;
        /** Keys already in storage, which the caller must not rewrite. */
        writtenPaths: string[];
    } | null> {
        if (media.media_type === 'VIDEO') {
            const pickedSeconds = media.thumbnail_time_seconds ?? undefined;
            // Several frames rather than one poster: a verdict drawn from the opening second
            // can only ever vouch for the opening second. See `extractVideoFrames`.
            const previews = await this.compressService.extractVideoFrames({
                file: buffer,
                percentages: VIDEO_PREVIEW_FRAME_PERCENTAGES,
                // The artist's cover, when they picked one. It is prepended, not swapped in, so
                // the moderation samples stay the same set every video gets.
                posterSeconds: pickedSeconds,
                // Frame 0 is the thumbnail, so it gets a thumbnail's budget. Frames 1..N are
                // read by the moderation and SEO models and by nothing else, and there are nine
                // of them billed against the user's quota — they get a fraction of it.
                poster: {
                    targetSize: THUMBNAIL_TARGET_BYTES,
                    quality: THUMBNAIL_QUALITY,
                    maxEdgePx: THUMBNAIL_MAX_EDGE_PX,
                },
                sample: {
                    targetSize: VIDEO_SAMPLE_FRAME_TARGET_BYTES,
                    // Never above the poster's. At VERY_HIGH the media's own quality (40) drops
                    // under the sample constant, and a throwaway frame encoded better than the
                    // tile it sits next to is not a trade anyone asked for.
                    quality: Math.min(
                        VIDEO_SAMPLE_FRAME_QUALITY,
                        compressionLevelToQuality(compressLevel),
                    ),
                    maxEdgePx: VIDEO_SAMPLE_FRAME_MAX_EDGE_PX,
                },
            });
            const [poster] = previews;
            if (!poster) {
                throw new Error('No frames could be extracted from the video');
            }

            const previewPaths = previews.map((_, index) =>
                MediaHelper.previewScreenshotPath(mediaPath, index),
            );
            previewPaths.forEach((path) => deletePaths.add(path));

            const writes = await Promise.all(
                previews.map((preview, index) =>
                    this.storageService.write(preview.buffer, previewPaths[index]!),
                ),
            );
            if (!writes.every(Boolean)) return null;

            // Every frame in ONE call. The image tokens cost the same either way, but a single
            // request yields a single verdict, a single usage record and a single moderation
            // job — three calls would have to be reconciled into one decision here, and any
            // rule for doing that is a rule for letting a bad frame through.
            const { moderation } = await this.aiModerationService.moderateContent(
                await Promise.all(
                    previewPaths.map((path) => this.storageService.getUrl(path)),
                ),
                { user_id: media.user_id },
                this.traceLog(),
            );

            return {
                // The thumbnail IS `previews[0]`: one object, one key, two columns. That is what
                // keeps every existing thumbnail consumer — grid tiles, video poster, OG and
                // sitemap images, AI SEO metadata — working unchanged for video, and it means
                // the frame is never written, billed or deleted twice.
                thumbnail: poster,
                thumbnailPath: previewPaths[0]!,
                previews,
                thumbnailTimeSeconds: pickedSeconds !== undefined ? poster.seekSeconds : null,
                previewPaths,
                moderation,
                writtenPaths: previewPaths,
            };
        }

        // A vision model reads only an animated GIF's first frame, so a GIF is judged on frames
        // sampled across the whole animation, in one multi-frame call like a video's.
        const gifFrames = media.media_type === 'GIF'
            ? await this.compressService.sampleAnimationFrames(
                buffer,
                VIDEO_PREVIEW_FRAME_PERCENTAGES.length,
                VIDEO_SAMPLE_FRAME_MAX_EDGE_PX,
            )
            : [];
        const { moderation } = await this.aiModerationService.moderateContent(
            gifFrames.length
                ? gifFrames.map((frame) => `data:image/jpeg;base64,${frame.toString('base64')}`)
                : await this.storageService.getUrl(sourcePath),
            { user_id: media.user_id },
            this.traceLog(),
        );

        // Always a static WebP, whatever the media is. A GIF thumbnail would be a second
        // animated GIF — megabytes per grid tile, for a poster frame that costs ~20KB here.
        const thumbnail = await this.compressService.optimizeImageToWebp(
            buffer,
            THUMBNAIL_TARGET_BYTES,
            THUMBNAIL_QUALITY,
            THUMBNAIL_MAX_EDGE_PX,
        );
        return {
            thumbnail,
            thumbnailPath,
            previews: null,
            thumbnailTimeSeconds: null,
            previewPaths: null,
            moderation,
            writtenPaths: [],
        };
    }

    /**
     * Resolves the video's preview clip, encoding one only when the source needs it.
     *
     * `optimizeVideo` has already probed the source, so asking "is this shorter than the preview
     * window?" costs nothing. When it is, the media IS its own preview and the column points at
     * `mediaPath`: no encode, no second object, no extra PUT, nothing charged against the user's
     * quota. Callers therefore cannot assume the two keys differ — the API's delete and its
     * SEO-rename both account for that.
     *
     * @returns the key to persist plus the clip to upload, or `null` for non-video.
     */
    private async resolveVideoPreview(
        mediaCompressed: CompressionOutput | VideoCompressionOutput,
        buffer: Buffer,
        mediaPath: string,
        compressLevel: NonNullable<Media['compression_level']>,
    ): Promise<{ path: string; clip: VideoCompressionOutput | null } | null> {
        if (!('durationSeconds' in mediaCompressed)) return null;

        // Already within both preview budgets (bytes AND clip length): the media IS its own
        // preview. `clip: null` + `mediaPath` is the aliasing contract the rest of the system
        // relies on (no upload, no billing, no `video_preview_bytes`, API delete/rename).
        // Duration matters too: a small file can still be a long, low-bitrate video, and
        // serving that whole thing as a grid autoplay "preview" defeats the purpose.
        if (
            mediaCompressed.size <= PREVIEW_TARGET_BYTES &&
            mediaCompressed.durationSeconds <= PREVIEW_MAX_DURATION_SECONDS
        ) {
            return { path: mediaPath, clip: null };
        }

        // From the ORIGINAL source, not from the compressed output: chaining lossy H.264 makes
        // the second encoder spend its bits faithfully reproducing the first one's blocking.
        // `-t` bounds the cost either way — only the clip's own seconds are ever decoded.
        const clip = await this.compressService.optimizeVideoPreview(
            buffer,
            PREVIEW_TARGET_BYTES,
            compressionLevelToQuality(compressLevel),
            PREVIEW_MAX_EDGE_PX,
            // The service already clamps to the probed duration; this is the cap, not a guess.
            PREVIEW_MAX_DURATION_SECONDS,
        );
        return { path: MediaHelper.videoPreviewPath(mediaPath), clip };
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
        const { media_id }: RegenerateMediaThumbnailJobInput = this.job.data;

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

        const source = await this.storageService.getBuffer(media.url);
        const thumbnail = await this.compressService.optimizeImageToWebp(
            source,
            THUMBNAIL_TARGET_BYTES,
            THUMBNAIL_QUALITY,
            THUMBNAIL_MAX_EDGE_PX,
        );
        // A NEW key, never the old one rewritten: the CDN serves the stored key at a stable,
        // unsigned URL with `max-age=1y, immutable`, so overwriting would leave every browser,
        // CloudFront and the next/image optimizer showing the old bytes. The old object is
        // deleted below, once the row no longer references it.
        const newKey = MediaHelper.versionedThumbnailPath(
            media.thumbnail,
            randomBytes(4).toString('hex'),
        );
        if (!(await this.storageService.write(thumbnail.buffer, newKey))) {
            throw new Error('Storage write could not complete');
        }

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
     * The frame is moderated on its own before it is used. The samples judged at upload are ten
     * points in the clip, not every frame of it, so a cover picked between them has never been
     * seen by the model. A rejected frame leaves the old cover in place; the verdict is recorded
     * by `moderateContent` as any other is, so the strike rules still apply.
     */
    async setVideoThumbnail() {
        const log = this.logFor('set-video-thumbnail');
        try {
            await this.applyVideoThumbnail(log);
        } catch (error) {
            const attempt = (this.job.attemptsMade ?? 0) + 1;
            const isFinalAttempt = attempt >= (this.job.opts?.attempts ?? 1);
            if (!isPermanentMediaError(error) && !isFinalAttempt) throw error;

            // Settled: nothing changed, and the editor is still waiting to hear so. The row is
            // untouched on every failure path, so the notification carries the old cover.
            log.error('Cover change failed; keeping the previous cover', {
                media_id: this.job.data?.media_id,
                attempt,
                reason: error instanceof Error ? error.message : String(error),
            });
            const media = await this.mediaRepository.findOneByColumn('id', this.job.data?.media_id);
            if (media) await this.notifyMediaUpdate(media);
        }
    }

    private async applyVideoThumbnail(log: WorkerLogger) {
        const { media_id, thumbnail_time_seconds }: SetVideoThumbnailJobInput = this.job.data;

        const media = await this.mediaRepository.findOneByColumn('id', media_id);
        if (!media) {
            log.info('Skipping cover change: media no longer exists', { media_id });
            return;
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
        // about to touch, and the re-read before the commit cannot close a move that is still in
        // flight. Thrown so BullMQ backs off and retries once the row is released, rather than
        // dropping the artist's pick.
        if (MediaHelper.isLoading(media)) {
            throw new Error(`Media [${media_id}] is busy (${media.status}); retrying the cover change`);
        }

        if (!(await this.storageService.exists(media.url))) {
            log.warn('Skipping cover change: source object missing', { media_id, url: media.url });
            return;
        }

        const source = await this.storageService.getBuffer(media.url);
        const cover = await this.compressService.extractVideoFrameAt({
            file: source,
            seconds: thumbnail_time_seconds,
            encode: {
                targetSize: THUMBNAIL_TARGET_BYTES,
                quality: THUMBNAIL_QUALITY,
                maxEdgePx: THUMBNAIL_MAX_EDGE_PX,
            },
        });

        const previousKey = media.thumbnail;
        const newKey = MediaHelper.versionedThumbnailPath(
            previousKey,
            randomBytes(4).toString('hex'),
        );
        if (!(await this.storageService.write(cover.buffer, newKey))) {
            throw new Error('Storage write could not complete');
        }

        try {
            const { moderation } = await this.aiModerationService.moderateContent(
                await this.storageService.getUrl(newKey),
                { user_id: media.user_id },
                this.traceLog(),
            );
            if (!moderation.is_allowed) {
                await this.storageService.delete(newKey);
                log.warn('Cover change rejected by moderation; keeping the previous cover', {
                    media_id,
                    seek_seconds: cover.seekSeconds,
                    severity: moderation.severity,
                    reason: moderation.reason,
                });
                // The editor is waiting on this notification; an unchanged cover is its answer.
                await this.notifyMediaUpdate(media);
                return;
            }

            // An SEO rename may have moved `previews[0]` while this job was encoding (one that
            // STARTED meanwhile — a busy row never gets this far). Pointing the row at our key
            // would undo it, so back off.
            const latest = await this.mediaRepository.findOneByColumn('id', media.id);
            if (latest && MediaHelper.isLoading(latest)) {
                // Caught below: the new key is removed and BullMQ retries once it is released.
                throw new Error(`Media [${media_id}] became busy (${latest.status}); retrying the cover change`);
            }
            if (
                !latest ||
                latest.thumbnail !== previousKey ||
                latest.previews?.[0] !== previousKey
            ) {
                await this.storageService.delete(newKey);
                log.info('Skipping cover change: thumbnail changed while encoding', { media_id });
                return;
            }

            const [shape, aspect_ratio] = await Promise.all([
                this.compressService.getImageShape(cover.buffer),
                this.compressService.getImageAspectRatio(cover.buffer),
            ]);
            await this.mediaRepository.updateById(media.id, {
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
                shape,
                aspect_ratio,
            });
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
            QueueHelper.createInvalidateMediaSeoCacheJob({ public_id: media.public_id }, this.traceLog()),
            QueueHelper.createStorageRequestJob({
                path: newKey,
                bytes: cover.size,
                user_id: media.user_id,
            }, this.traceLog()),
            QueueHelper.createComputeUserMetricsJob(media.user_id, this.traceLog()),
            this.notifyMediaUpdate(media),
        ]);

        await this.requestEdgePurge(media.user_id, log);

        log.info('Video cover changed', {
            media_id,
            user_id: media.user_id,
            previous_path: previousKey,
            thumbnail_path: newKey,
            seek_seconds: cover.seekSeconds,
            before_bytes: media.thumbnail_bytes,
            after_bytes: cover.size,
        });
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
        const { media_id, path }: DeleteReplacedMediaObjectJobInput = this.job.data;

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

    async processMedia() {
        const log = this.logFor('create');
        const { media, generate_metadata }: MediaJobDto = this.job.data;
        const extension = MediaHelper.outputExtension(media.media_type);
        const sourcePath = media.url;
        if (!sourcePath) {
            await this.markFailed(media, 'Media has no storage path', log);
            return;
        }
        const mediaPath = MediaHelper.outputPath(sourcePath, extension);
        const thumbnailPath = MediaHelper.thumbnailPath(mediaPath);
        // Grows as the job commits to each key. A video's frames and its preview clip cannot be
        // named up front — the frame count comes from the extractor and the clip's key depends
        // on whether one is needed at all — and every key that gets written has to be reachable
        // from the failure branches below, or a rejected upload leaves orphans behind.
        const deletePaths = new Set([sourcePath, mediaPath, thumbnailPath]);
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
                return;
            }
            if (MediaHelper.isCompleted(current)) {
                log.info('Skipping media processing: already completed by an earlier attempt', {
                    media_id: media.id,
                    public_id: media.public_id,
                    completed_at: current.completed_at,
                });
                return;
            }

            const buffer = await this.storageService.getBuffer(sourcePath);

            // Resolved up here rather than beside the compression call below: the thumbnail is
            // encoded at the media's own level too, and it is produced first.
            const compressionLevel = media.compression_level || DEFAULT_COMPRESSION_LVL;

            const prepared = await this.buildThumbnailAndModerate(
                media,
                buffer,
                sourcePath,
                mediaPath,
                thumbnailPath,
                deletePaths,
                compressionLevel,
            );
            if (!prepared) {
                await this.markFailed(media, 'Storage write could not complete', log, {
                    deletePaths: [...deletePaths],
                });
                return;
            }
            const {
                thumbnail,
                previews,
                previewPaths,
                thumbnailTimeSeconds,
                moderation,
                writtenPaths,
            } = prepared;
            // For video this is `previews[0]`'s key, not the `-thumbnail.webp` one: the same
            // object serves both columns.
            const resolvedThumbnailPath = prepared.thumbnailPath;
            // Frame 0's bytes are in here too, since it IS the thumbnail. Null for everything
            // that has no frames, which is what keeps `MediaHelper.storageBytes` honest.
            const previewsBytes = previews
                ? previews.reduce((total, preview) => total + preview.size, 0)
                : null;

            log.info('Moderation result', {
                media_id: media.id,
                public_id: media.public_id,
                is_allowed: moderation.is_allowed,
                severity: moderation.severity,
                // Video is judged on the frames sampled from it, not on the video itself.
                moderated_paths: writtenPaths.length ? writtenPaths : [sourcePath],
            });

            if (!moderation.is_allowed) {
                await this.markFailed(media, moderation.reason, log, {
                    // A video's frames are already in the bucket — they had to be, for the
                    // vision model to read them — so they go too, or a rejected upload leaves
                    // orphans nothing will ever clean up.
                    deletePaths: [sourcePath, ...writtenPaths],
                });
                return;
            }

            log.info('Thumbnail compressed', {
                media_id: media.id,
                thumbnail_bytes: thumbnail.size,
                ...(previews
                    ? { previews_count: previews.length, previews_bytes: previewsBytes }
                    : {}),
            });

            log.info('Starting compression', {
                media_id: media.id,
                compression_level: media.compression_level,
                media_type: media.media_type,
                driver: this.compressService.config.driver,
            });

            const targetSize = this.resolveTargetSize(
                media.media_type,
                buffer.length,
                compressionLevel,
            );
            const mediaCompressed = await this.optimize(
                media.media_type,
                buffer,
                targetSize,
                compressionLevel,
            );
            log.info('Media compressed', {
                media_id: media.id,
                compression_level: compressionLevel,
                media_bytes: mediaCompressed.size,
                target_size: targetSize,
                // `source_bytes` and `reencoded` for EVERY media type, not just video. Without
                // them the log cannot distinguish "compressed to 1.5MB" from "handed back the
                // 1.5MB it was given", and that distinction is the whole of diagnosing a
                // compression level that does nothing.
                source_bytes: buffer.length,
                reencoded: mediaCompressed.reencoded ?? true,
                // Discriminated on `durationSeconds`, as `resolveVideoPreview` does: `reencoded`
                // stopped being video-only the moment images and GIFs started reporting it.
                ...('durationSeconds' in mediaCompressed
                    ? {
                        duration_seconds: Math.round(mediaCompressed.durationSeconds),
                        bit_rate: mediaCompressed.bitRate,
                    }
                    : {}),
            });
            if (mediaCompressed.size > targetSize) {
                // Not a failure — the encoder gave what it could. Worth surfacing because the
                // difference is charged against the user's storage quota below.
                log.warn('Compressed media is still above its target size', {
                    media_id: media.id,
                    media_type: media.media_type,
                    media_bytes: mediaCompressed.size,
                    target_size: targetSize,
                });
            }

            const videoPreview = await this.resolveVideoPreview(
                mediaCompressed,
                buffer,
                mediaPath,
                compressionLevel,
            );
            if (videoPreview?.clip) {
                deletePaths.add(videoPreview.path);
                log.info('Video preview clip encoded', {
                    media_id: media.id,
                    video_preview_bytes: videoPreview.clip.size,
                    duration_seconds: videoPreview.clip.durationSeconds,
                    bit_rate: videoPreview.clip.bitRate,
                });
            } else if (videoPreview) {
                log.info('Video is its own preview; no clip encoded', {
                    media_id: media.id,
                    duration_seconds:
                        'durationSeconds' in mediaCompressed
                            ? Math.round(mediaCompressed.durationSeconds)
                            : null,
                });
            }

            // The same arithmetic the row will be stored with, so the quota gate and the
            // recomputed metric can never disagree: an aliased asset contributes nothing, and
            // `thumbnail` is inside `previewsBytes` rather than added on top of it.
            const totalSize = MediaHelper.storageBytes({
                bytes: mediaCompressed.size,
                thumbnail_bytes: thumbnail.size,
                previews_bytes: previewsBytes,
                video_preview_bytes: videoPreview?.clip?.size ?? null,
            });
            const limitReason = await this.checkUserLimits(
                media.user_id,
                totalSize,
                false,
            );
            if (limitReason) {
                await this.markFailed(media, limitReason, log, {
                    deletePaths: [sourcePath, ...writtenPaths],
                });
                return;
            }

            const [thumbnailWriteOk, mediaWriteOk, videoPreviewWriteOk] = await Promise.all([
                // A video's frames went up before moderation so the vision model could read
                // them; re-uploading identical bytes would just be a second PUT.
                writtenPaths.includes(resolvedThumbnailPath)
                    ? Promise.resolve(true)
                    : this.storageService.write(thumbnail.buffer, resolvedThumbnailPath),
                this.storageService.write(mediaCompressed.buffer, mediaPath),
                // Nothing to write when the media is its own preview.
                videoPreview?.clip
                    ? this.storageService.write(videoPreview.clip.buffer, videoPreview.path)
                    : Promise.resolve(true),
            ]);

            if (!thumbnailWriteOk || !mediaWriteOk || !videoPreviewWriteOk) {
                await this.markFailed(media, 'Storage write could not complete', log, {
                    deletePaths: [...deletePaths],
                });
                return;
            }

            // Derived from the THUMBNAIL rather than the media itself. For video that is the
            // only option — `image-size` cannot read an MP4 — and for images it is equivalent:
            // the thumbnail is produced with `fit: 'inside'`, whose aspect error at 800px is
            // under 0.2%, while `resolveAspectRatio` buckets are ~22% apart at their closest.
            // One code path beats a media-type branch that can only ever agree with itself.
            const [shape, aspect_ratio] = await Promise.all([
                this.compressService.getImageShape(thumbnail.buffer),
                this.compressService.getImageAspectRatio(thumbnail.buffer),
            ]);

            // Kept: `media` is the snapshot the job was queued with (still `UPLOADING`,
            // `completed_at: null`), so anything asking "is this media done?" has to read the row
            // this write returns, not the payload.
            const completedMedia = await this.mediaRepository.updateById(media.id, {
                bytes: mediaCompressed.size,
                thumbnail_bytes: thumbnail.size,
                thumbnail: resolvedThumbnailPath,
                previews: previewPaths,
                previews_bytes: previewsBytes,
                // The clamped second, so the cover editor reopens on the frame actually stored.
                thumbnail_time_seconds: thumbnailTimeSeconds,
                video_preview: videoPreview?.path ?? null,
                // Null when the clip is the media itself: those bytes are already `bytes`, and
                // repeating them here would double-charge the user's storage.
                video_preview_bytes: videoPreview?.clip?.size ?? null,
                // For VideoObject.duration and the video sitemap. Only sent for video, so images and
                // GIFs never depend on the column (it arrived by migration, run after the deploy).
                ...('durationSeconds' in mediaCompressed
                    ? { duration_seconds: Math.round(mediaCompressed.durationSeconds) }
                    : {}),
                url: mediaPath,
                extension,
                shape,
                aspect_ratio,
                status: 'COMPLETED',
                completed_at: new Date(),
                failed_reason: null,
            });
            completed = true;
            if (!(await this.mediaRepository.findOneByColumn('id', media.id))) {
                log.info('Skipping post-processing effects: media is no longer live', {
                    media_id: media.id,
                    user_id: media.user_id,
                });
                return;
            }
            // Never throws.
            await this.recordFirstArtwork(completedMedia);

            // Deliberately after the commit, not before it. Deleting the source earlier left a
            // window where a crash between the delete and the commit stranded the media for good:
            // the retry found neither a finished row to skip nor the source it needed to redo the
            // work. Now every step up to the commit can be repeated safely.
            if (sourcePath !== mediaPath) {
                await this.storageService.delete(sourcePath);
            }

            if (!(await this.mediaRepository.findOneByColumn('id', media.id))) {
                log.info('Skipping media completion notification: media is no longer live', {
                    media_id: media.id,
                    user_id: media.user_id,
                });
                return;
            }

            // One job per DISTINCT object. `thumbnail` is `previews[0]` and an aliased
            // `video_preview` is `mediaPath`, so billing either separately would charge the
            // same stored bytes twice.
            const billedObjects: { path: string; bytes: number }[] = [
                { path: mediaPath, bytes: mediaCompressed.size },
                ...(previews && previewPaths
                    ? previews.map((preview, index) => ({
                        path: previewPaths[index]!,
                        bytes: preview.size,
                    }))
                    : [{ path: resolvedThumbnailPath, bytes: thumbnail.size }]),
                ...(videoPreview?.clip
                    ? [{ path: videoPreview.path, bytes: videoPreview.clip.size }]
                    : []),
            ];

            await Promise.all([
                ...billedObjects.map((object) =>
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
                bytes: mediaCompressed.size,
                thumbnail_bytes: thumbnail.size,
                thumbnail_path: resolvedThumbnailPath,
                media_path: mediaPath,
                storage_bytes: totalSize,
                ...(previewPaths ? { preview_paths: previewPaths } : {}),
                ...(videoPreview
                    ? {
                        video_preview_path: videoPreview.path,
                        // False means the media is its own preview — worth having in the log,
                        // since it is the difference between one stored object and two.
                        video_preview_encoded: !!videoPreview.clip,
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
                    attempt: (this.job.attemptsMade ?? 0) + 1,
                    failed_reason: message,
                });
                await this.markFailed(media, message, log, {
                    deletePaths: [...deletePaths],
                });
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
            // Rethrowing is what actually engages `attempts`/`backoff`, and mirrors the exact
            // arithmetic `Job.shouldRetryJob` uses internally: `attemptsMade` counts attempts
            // already CONSUMED before this one, so this is the last one precisely when
            // `attemptsMade + 1 >= attempts`. On every earlier attempt the row is left as-is
            // (still its pre-job status, e.g. UPLOADING) rather than flapping to FAILED and
            // back if the retry succeeds, and nothing in `deletePaths` — the source above all —
            // is deleted, since the next attempt reads that same source back from storage.
            const maxAttempts = this.job.opts?.attempts ?? 1;
            const attempt = (this.job.attemptsMade ?? 0) + 1;
            const isFinalAttempt = attempt >= maxAttempts;
            if (!isFinalAttempt) {
                throw error;
            }

            await this.markFailed(media, message, log, {
                deletePaths: [...deletePaths],
            });
        }
    }
}
