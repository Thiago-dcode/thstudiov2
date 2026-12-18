import {
    CompressService,
    MediaInputError,
    PREVIEW_MAX_EDGE_PX,
    THUMBNAIL_MAX_EDGE_PX,
    VIDEO_SAMPLE_FRAME_MAX_EDGE_PX,
} from "./compress.service";
import sharp from 'sharp';
import fs from 'fs/promises';
import path from 'path';
import {
    encodeTimeoutMs,
    extractPosterFrame,
    fitInside,
    isFastStartMp4File,
    probeVideo,
    remuxToMp4,
    transcodeToMp4,
    type TranscodeAudioPlan,
} from './ffmpeg';
import { withTempDir, writeTempFile } from '../../utils/temp-dir';
import {
    CompressConfig,
    CompressionOutput,
    ExtractVideoFrameAtInput,
    ExtractVideoFrameAtOptions,
    ExtractVideoFramesInput,
    ExtractVideoFramesOptions,
    FileOutput,
    ImageFileOutput,
    VideoCompressionOutput,
    VideoFileOutput,
    VideoFrameEncodeOptions,
    VideoFrameOutput,
    VideoProbe,
} from './types';
import {
    MAX_VIDEO_DURATION_SECONDS,
    PREVIEW_MAX_DURATION_SECONDS,
    VIDEO_PREVIEW_FRAME_PERCENTAGES,
} from '@repo/common-lib/constants/limits';
import { MediaHelper } from '@repo/common-lib/utils/media';

/**
 * Longest edge kept after processing. Bounds the decoded raster so a large lossless upload
 * (a 25MB PNG can carry hundreds of megapixels) cannot exhaust memory, and stays under WebP's
 * hard 16383px per-side limit. Comfortably above any size the site actually displays.
 */
const MAX_IMAGE_EDGE_PX = 4000;

/**
 * Animated GIFs get a much tighter cap: every pixel is paid for once per frame, so a 4000px
 * animation is tens of times heavier than a 4000px still for no visible benefit. Nothing in the
 * app displays a GIF wider than a content column.
 */
const MAX_GIF_EDGE_PX = 1200;

/**
 * An animation is bounded by its FILE SIZE and nothing else. `MAX_IMAGE_UPLOAD_BYTES` already
 * decides what may be uploaded, and a second, invisible ceiling on total pixels only rejects
 * files that limit had allowed — a 201-frame 1920x1080 GIF is 417 megapixels and a perfectly
 * ordinary 14MB upload.
 *
 * Sharp's `limitInputPixels` default (0x3FFF squared, 268 megapixels) is measured against the
 * whole page strip on an animated read, so it fires on frame COUNT and reads as if the image
 * were oversized. It exists to stop a decode from exhausting memory, which for an animated GIF
 * it does not: libvips runs the pages through a demand-driven pipeline instead of materialising
 * the strip. Measured on this exact path, resizing to {@link MAX_GIF_EDGE_PX} and re-encoding:
 *
 *   14MB, 201 frames of 1920x1080 =  417 MP (a 1.67GB strip)  →  0.17GB peak RSS, 53s
 *   29MB, 600 frames of 1920x1080 = 1244 MP (a 4.98GB strip)  →  0.20GB peak RSS, 84s
 *
 * Peak memory is flat in the pixel count and an order of magnitude under what the strip implies.
 * What DOES scale is wall-clock, and the media worker runs one job at a time — so the cost of a
 * huge animation is the queue behind it, which is a throughput question and not a reason to
 * refuse the upload.
 */
const GIF_INPUT_PIXEL_LIMIT = false as const;

/** Quality is clamped rather than rejected so callers can pass raw arithmetic results. */
const clampQuality = (quality: number): number =>
    quality > 100 ? 100 : quality < 10 ? 10 : quality;

/**
 * The full palette, always.
 *
 * `colours` looks like a continuous knob and is not one. Sharp turns it into a GIF BITDEPTH
 * (`bitdepthFromColourCount`), which can only be 1, 2, 4 or 8 — so the only palettes it can
 * express are 2, 4, 16 and 256, and everything from 17 to 128 collapses to 16. The curve that
 * used to live here returned 16-128 across the whole quality range, so every GIF at every
 * compression level came out at 16 colours: measured on a 201-frame 1080p upload whose source
 * frame holds 89 distinct colours, the output held 15.
 *
 * 256 is therefore not a "maximum quality" choice, it is the only faithful one available — the
 * single alternative is a 6x palette cut that mangles any gradient. Bytes are pursued with the
 * two knobs that do have real ranges: {@link qualityToInterFrameMaxError} and, far more
 * powerfully, the resize loop in {@link SharpCompressService.optimizeGif}.
 */
const GIF_COLOURS = 256;

/**
 * No error diffusion, ever.
 *
 * Dithering trades banding for high-frequency noise, and that trade is a bad one here twice
 * over: LZW cannot compress the noise, so the file grows, and the diffusion pass itself is
 * roughly half the encode. Measured on the same 201-frame 1080p upload, resized to
 * {@link MAX_GIF_EDGE_PX}, best of three interleaved runs:
 *
 *   16 col, dither 0.5, ifme 8   →  12.2s, 1.48 MB, 15 colours   (the previous settings)
 *   16 col, dither 0,   ifme 8   →   5.5s, 1.24 MB, 15 colours
 *  256 col, dither 0,   ifme 20  →   6.5s, 1.75 MB, 89 colours   (now)
 *
 * Dithering only ever earned its place by papering over the starved palette above. With the
 * full palette restored there is nothing left for it to hide, so it is pure cost: half the
 * wall-clock of a job that holds the only media worker slot there is.
 */
const GIF_DITHER = 0;

/**
 * Higher tolerance lets more of each frame be encoded as "unchanged since the last one". The one
 * ENCODER knob here with a genuine continuous range.
 */
const qualityToInterFrameMaxError = (quality: number): number =>
    Math.round(8 + ((100 - clampQuality(quality)) / 90) * 24);

/**
 * How much of {@link MAX_GIF_EDGE_PX} a given quality is allowed, at the smallest.
 *
 * Resize is the only lever on a GIF strong enough to move the file size by a visible fraction —
 * inter-frame tolerance nudges it, the palette cannot be spent (see {@link GIF_COLOURS}) — so
 * this is what makes a compression level mean something. 0.65 is the floor rather than something
 * more aggressive because a GIF is already the format people pick when they want the thing to
 * look like the thing.
 */
const GIF_MIN_EDGE_SCALE = 0.65;

/**
 * The bounding box a frame is fitted to, as a fraction of the cap, for a given quality.
 *
 * Linear across the range the compression levels actually occupy — VERY_LOW's 95 gets the full
 * cap, VERY_HIGH's 40 gets {@link GIF_MIN_EDGE_SCALE} — so at 1200px the five levels land on
 * 1200 / 1123 / 1009 / 894 / 780.
 *
 * This is applied to the FIRST encode, which is what the whole thing turns on. The refine loop
 * below only runs when an encode overshoots `targetSize`, and a GIF routinely lands far under it:
 * the 18MB upload that exposed this compressed to 1.5MB against a 5MB target, so the loop ran
 * zero passes and every level produced the identical file. A knob that only exists inside a loop
 * that usually does not run is not a knob.
 */
const qualityToEdgeScale = (quality: number): number => {
    const scale =
        GIF_MIN_EDGE_SCALE +
        ((clampQuality(quality) - 40) / 55) * (1 - GIF_MIN_EDGE_SCALE);
    // The band is 40-95, not 10-100: outside it the line would promise an upscale at one end and
    // break its own floor at the other.
    return Math.min(1, Math.max(GIF_MIN_EDGE_SCALE, scale));
};

/** GIF87a/GIF89a magic. Lets us leave an already-good source alone rather than re-encoding it. */
const isGifBuffer = (buffer: Buffer): boolean =>
    buffer.subarray(0, 3).toString('latin1') === 'GIF';

/** {@link isGifBuffer} for a file on disk, reading only its first bytes. */
const isGifFile = async (filePath: string): Promise<boolean> => {
    const handle = await fs.open(filePath, 'r');
    try {
        const header = Buffer.alloc(3);
        const { bytesRead } = await handle.read(header, 0, 3, 0);
        return isGifBuffer(header.subarray(0, bytesRead));
    } finally {
        await handle.close();
    }
};

/** What an encode reports, wherever its bytes went. */
type EncodedInfo = { size: number; width: number; height: number };

/**
 * Runs a pipeline and reports the result. The buffer versions keep the bytes in memory, the file
 * versions write them to disk, and the encode logic is the same for both.
 */
type Emit = (pipeline: sharp.Sharp) => Promise<EncodedInfo>;

const emitToFile = (outputPath: string): Emit => (pipeline) => pipeline.toFile(outputPath);

/**
 * Longest edge kept for video. Video is priced per pixel per FRAME: 4K30 is four times the
 * pixels of 1080p for roughly four times the bits, and nothing in the app renders a video wider
 * than a content column. 1920 keeps a 16:9 clip at 1920x1080 and a 9:16 phone clip at
 * 1080x1920 — both native, neither upscaled.
 */
const MAX_VIDEO_EDGE_PX = 1920;

/**
 * 60fps doubles the frame count for ~35-40% more bits at the same CRF and buys nothing on the
 * process footage this app is full of. Only ever applied when the source is ABOVE it — never
 * upsample. The 0.5 tolerance covers 30000/1001 (29.97) and 60000/1001 (59.94).
 */
const MAX_VIDEO_FPS = 30;

/**
 * libx264 preset. `medium` is ~15-18% smaller at the same CRF but ~3.5x slower, and wall-clock
 * is the binding constraint here rather than CPU cost: the media worker runs only a few jobs at
 * once, so a six-minute encode holds up everything queued behind it.
 * We buy the bitrate back with a slightly tighter CRF instead, which is the cheaper trade.
 */
const VIDEO_PRESET = 'veryfast';

/** Only the refine pass may go past the mapped band's floor of 30. */
const VIDEO_CRF_MAX = 32;

/** Don't spend a whole second encode to shave off less than this. */
const VIDEO_TARGET_TOLERANCE = 1.15;

/**
 * Extracted at 2x the frame's OWN box so Sharp's Lanczos downscale has an oversample.
 *
 * Derived per frame rather than fixed at the thumbnail's 2x: a sampled frame is bound for
 * {@link VIDEO_SAMPLE_FRAME_MAX_EDGE_PX}, and pulling it out of ffmpeg at 2400px to throw 93% of
 * the pixels away is a decode and a PNG write nobody asked for, nine times per video.
 */
const extractEdgeFor = (maxEdgePx: number): number => maxEdgePx * 2;

/**
 * A percentage of the video as a seek point in seconds: 0 is its first frame, 100 its last.
 *
 * Both ends are inset by `edgeOffset`, so "first" is not literally frame zero and "last" is not
 * literally `duration`. A large share of real uploads open on black or a fade-in, and frame 0 is
 * both the grid poster and what the moderation model looks at — a black frame is a bad tile and
 * a useless verdict. The tail is mirrored so a fade-out is skipped the same way, and because
 * seeking to exactly `duration` decodes no frame at all: ffmpeg would return an empty file.
 */
const seekSecondsAt = (percentage: number, durationSeconds: number): number => {
    const edgeOffset = MediaHelper.videoFrameEdgeOffsetSeconds(durationSeconds);
    const usableSpan = Math.max(0, durationSeconds - edgeOffset * 2);
    const clamped = Math.min(100, Math.max(0, percentage));
    return edgeOffset + (usableSpan * clamped) / 100;
};

/**
 * How much of the clip has PICTURES in it — what every frame seek must stay inside.
 *
 * The format duration is the longest track, and audio regularly outlasts the video: a phone clip
 * whose sound runs half a second past its last frame decodes no frame at all for a seek into that
 * tail, and ffmpeg exits cleanly with no output file. The video stream's own duration is the
 * honest bound when the container records it.
 */
const pictureSpanSeconds = (probe: VideoProbe): number =>
    probe.video.durationSeconds > 0
        ? Math.min(probe.video.durationSeconds, probe.durationSeconds)
        : probe.durationSeconds;

/**
 * A second the artist picked, clamped into the clip and rounded down to the millisecond.
 *
 * Unlike {@link seekSecondsAt} there is no inset at the start: the artist was looking at the frame
 * they chose, so a deliberate 0 means frame zero. The end is still pulled in by one frame — seeking
 * to exactly `duration` decodes nothing and ffmpeg returns an empty file — and the browser's
 * reported duration can run a little past ffprobe's, so a pick at the very end must survive that.
 */
const clampSeekSeconds = (seconds: number, probe: VideoProbe): number => {
    const frameSeconds = probe.video.frameRate > 0 ? 1 / probe.video.frameRate : 0.05;
    const last = Math.max(0, pictureSpanSeconds(probe) - Math.max(frameSeconds, 0.05));
    const clamped = Math.min(last, Math.max(0, Number.isFinite(seconds) ? seconds : 0));
    return Math.floor(clamped * 1000) / 1000;
};

/**
 * Delivery-reference bitrates, tiered by PIXEL COUNT rather than height so orientation and odd
 * aspect ratios behave: 1920x1080, 1080x1920 and 1440x1440 each cost what their pixels cost,
 * where a height-keyed ladder would file a 21:9 2560x1080 and a 16:9 1920x1080 in the same
 * bucket despite a 33% pixel difference.
 *
 * `targetBps` is what mature streaming services actually deliver for H.264 SDR — 1080p at
 * 4.5 Mbps sits between YouTube's avc1 VOD (~4.4-4.8) and under Apple's HLS Authoring Spec
 * (6.0 average for 1080p High). `skipBps` is 1.35x that, the "already compressed, leave it
 * alone" ceiling; `maxrateBps` is ~1.45x, the VBV cap for capped-CRF.
 */
const VIDEO_BITRATE_LADDER = [
    { name: '360p', maxPixels: 640 * 360, targetBps: 800_000, skipBps: 1_100_000, maxrateBps: 1_200_000 },
    { name: '480p', maxPixels: 854 * 480, targetBps: 1_200_000, skipBps: 1_600_000, maxrateBps: 1_800_000 },
    { name: '720p', maxPixels: 1280 * 720, targetBps: 2_500_000, skipBps: 3_500_000, maxrateBps: 3_600_000 },
    { name: '1080p', maxPixels: 1920 * 1080, targetBps: 4_500_000, skipBps: 6_000_000, maxrateBps: 6_500_000 },
    { name: 'max', maxPixels: Number.POSITIVE_INFINITY, targetBps: 6_000_000, skipBps: 8_000_000, maxrateBps: 8_500_000 },
] as const;

type VideoTier = (typeof VIDEO_BITRATE_LADDER)[number];

const tierFor = (pixels: number): VideoTier =>
    VIDEO_BITRATE_LADDER.find((tier) => pixels <= tier.maxPixels) ??
    VIDEO_BITRATE_LADDER[VIDEO_BITRATE_LADDER.length - 1]!;

/**
 * H.264 has one honest quality knob: CRF. It targets QUALITY, so a static shot spends few bits
 * and a busy pan spends many — which is exactly what "clean" means. Bitrate targeting (`-b:v`)
 * does the opposite: identical bits for both, over-spending on easy content and smearing hard
 * content. Every +6 CRF roughly halves the bitrate.
 *
 * Measured on a 45s 1080p30 iPhone clip (source 17.4 Mbps / 98MB), libx264 `-preset veryfast`:
 *
 *   CRF 20 → 5.1 Mbps / 28.7 MB   indistinguishable from the source at 100% zoom
 *   CRF 23 → 3.4 Mbps / 19.1 MB
 *   CRF 26 → 2.3 Mbps / 12.9 MB   no visible artefacts
 *   CRF 30 → 1.4 Mbps /  7.9 MB   banding begins on flat gradients
 *   CRF 34 → 0.9 Mbps /  5.1 MB   obvious blocking; unusable for a portfolio
 *
 * So the mapped band is 20-30: below 20 we are paying to store sensor noise, and past 30 the
 * flat colour and soft gradients that dominate art footage band visibly — the one artefact a
 * portfolio cannot ship. Only the refine pass is allowed past it, up to {@link VIDEO_CRF_MAX}.
 */
const qualityToCrf = (quality: number): number =>
    Math.round(30 - ((clampQuality(quality) - 10) / 90) * 10);

/** Profiles every browser and mobile SoC decodes in hardware. `High 10` / `High 4:2:2` do not. */
const WEB_SAFE_H264_PROFILES = new Set([
    'Baseline', 'Constrained Baseline', 'Main', 'High',
]);

/** 8-bit 4:2:0 is the only chroma layout with universal hardware decode support. */
const isWebSafePixelFormat = (pixelFormat: string | null): boolean =>
    pixelFormat === 'yuv420p' || pixelFormat === 'yuvj420p';

type TranscodePlan = {
    crf: number;
    tier: VideoTier;
    scale: { width: number; height: number } | null;
    fps: number | null;
    outputWidth: number;
    outputHeight: number;
    audio: TranscodeAudioPlan;
};

/**
 * 128 kbps AAC is transparent enough for the speech and music beds that show up here, and it is
 * under 5% of even the smallest video budget — tightening it buys nothing measurable while
 * risking audible artefacts. Anything above stereo is downmixed: browsers and laptops play two
 * channels anyway, so six channels at 384 kbps is pure waste.
 */
function resolveAudioPlan(probe: VideoProbe): TranscodeAudioPlan {
    if (!probe.audio) return { mode: 'none' };

    const { codec, channels, bitRate, sampleRate } = probe.audio;
    // Already web-safe. Copying avoids a whole generation of audio loss for free, even though
    // the video alongside it is being re-encoded.
    if (codec === 'aac' && channels <= 2 && (bitRate ?? 0) <= 160_000) {
        return { mode: 'copy' };
    }

    const outputChannels = Math.min(2, Math.max(1, channels || 2));
    return {
        mode: 'encode',
        bitrateBps: outputChannels === 1 ? 96_000 : 128_000,
        channels: outputChannels,
        // Left alone at the two rates the AAC encoder handles natively; resampling 44.1k → 48k
        // is a needless generation of loss.
        sampleRate: sampleRate === 44_100 || sampleRate === 48_000 ? null : 48_000,
    };
}

/**
 * Rejects rather than trims. Silently cutting a user's video is data loss they never asked for,
 * and this message reaches them verbatim as the media's `failed_reason`.
 *
 * A {@link MediaInputError} because no number of retries shortens a video: the queue has to be
 * told this one is settled, or the user waits through three attempts for the answer it had after
 * the first probe.
 */
function assertDurationWithinLimit(probe: VideoProbe): void {
    if (probe.durationSeconds > MAX_VIDEO_DURATION_SECONDS) {
        throw new MediaInputError(
            `Video is too long: ${Math.round(probe.durationSeconds)}s, maximum is ${MAX_VIDEO_DURATION_SECONDS}s`,
        );
    }
}

const resolveSourceBuffer = (file: Express.Multer.File | Buffer): Buffer => {
    const source = Buffer.isBuffer(file) ? file : file.buffer;
    if (!source) {
        throw new Error('File buffer is required for video processing. Ensure multer is using memory storage.');
    }
    return source;
};

const resolveOriginalName = (
    file: Express.Multer.File | Buffer,
    fallback: string,
): string => (Buffer.isBuffer(file) ? fallback : path.parse(file.originalname).name);

export class SharpCompressService extends CompressService {

    constructor(config: CompressConfig) {
        super(config);
        // The file methods read from temp files that are deleted right after. Sharp otherwise keeps
        // up to 20 input files open in its cache, which stops the delete on Windows and keeps the
        // disk space in use on Linux. Process-wide, but only file inputs are affected.
        sharp.cache({ files: 0 });
    }

    /**
     * Optimizes an image to WebP with specified quality and size constraints.
     * @param file - Multer upload or raw image bytes
     * @param targetSize - Target file size in bytes. Minimum enforced is 50KB.
     * @param quality - Quality level for the WebP output (0-100), defaults to 90
     * @param maxEdgePx - Longest edge kept, defaults to {@link MAX_IMAGE_EDGE_PX}
     */
    public async sampleAnimationFrames(file: Buffer | string, count: number, maxEdgePx: number): Promise<Buffer[]> {
        const { pages = 1 } = await sharp(file, { limitInputPixels: GIF_INPUT_PIXEL_LIMIT }).metadata();
        const picks = Math.min(count, pages);
        if (pages <= 1 || picks < 2) return [];
        const indexes = [...new Set(
            Array.from({ length: picks }, (_, i) => Math.round((i * (pages - 1)) / (picks - 1))),
        )];
        return Promise.all(
            indexes.map((page) =>
                sharp(file, { page, limitInputPixels: GIF_INPUT_PIXEL_LIMIT })
                    .resize(maxEdgePx, maxEdgePx, { fit: 'inside', withoutEnlargement: true })
                    .flatten({ background: '#ffffff' })
                    .jpeg({ quality: 70 })
                    .toBuffer(),
            ),
        );
    }

    /** See {@link CompressService.sampleStillFile}. */
    public async sampleStillFile(inputPath: string, maxEdgePx: number): Promise<Buffer> {
        // Sharp's default pixel limit, as `optimizeImageToWebpFile` uses: an input that one rejects
        // is rejected here with the same message, so `isPermanentMediaError` settles it the same.
        // `.rotate()` first, so the model sees the photo the way it will be served.
        return sharp(inputPath)
            .rotate()
            .resize(maxEdgePx, maxEdgePx, { fit: 'inside', withoutEnlargement: true })
            .flatten({ background: '#ffffff' })
            .jpeg({ quality: 80 })
            .toBuffer();
    }

    public async optimizeImageToWebp(
        file: Express.Multer.File | Buffer,
        targetSize: number,
        quality: number = 90,
        maxEdgePx: number = MAX_IMAGE_EDGE_PX,
      ): Promise<CompressionOutput> {
        const isBuffer = Buffer.isBuffer(file);
        const source = isBuffer ? file : file.buffer;
        if (!source) {
          throw new Error('File buffer is required for image processing. Ensure multer is using memory storage.');
        }

        const originalName = isBuffer ? 'image' : path.parse(file.originalname).name;
        const webpFilename = `${originalName}.webp`;

        // Non-images are never processed here — multer's fileFilter should have rejected them.
        // A raw Buffer has no mimetype; the worker already moderated it as an image.
        if (!isBuffer && !file.mimetype.startsWith('image/')) {
          return {
            filename: file.originalname,
            size: source.length,
            buffer: source,
            reencoded: false,
          };
        }

        let buffer = source;
        await this.encodeWebpWithinTarget(source, targetSize, quality, maxEdgePx, async (pipeline) => {
          const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
          buffer = data;
          return info;
        });

        return {
          filename: webpFilename,
          size: buffer.length,
          buffer,
          reencoded: true,
        };
      }

    /** See {@link CompressService.optimizeImageToWebpFile}. */
    public async optimizeImageToWebpFile(
        inputPath: string,
        outputPath: string,
        targetSize: number,
        quality: number = 90,
        maxEdgePx: number = MAX_IMAGE_EDGE_PX,
    ): Promise<ImageFileOutput> {
        const { size, width, height } = await this.encodeWebpWithinTarget(
            inputPath,
            targetSize,
            quality,
            maxEdgePx,
            emitToFile(outputPath),
        );
        return { path: outputPath, size, width, height };
    }

    /** The WebP encode and its refine loop, shared by the buffer and file versions. */
    private async encodeWebpWithinTarget(
        source: Buffer | string,
        targetSize: number,
        quality: number,
        maxEdgePx: number,
        emit: Emit,
    ): Promise<EncodedInfo> {
        //avoid min of 100KB
        const _targetSize = targetSize < 100 * 1024 ? 50 * 1024 : targetSize;

        // A single decode of the original, bounded and ALWAYS re-encoded to WebP — including when
        // the source is already under the target. Callers store this under a `.webp` key whose
        // ContentType is derived from the extension, so handing back the source bytes would serve
        // e.g. PNG data labelled `image/webp`, which downstream consumers (the moderation vision
        // model reads the stored thumbnail by URL) reject outright.
        //
        // No `{ animated: true }`: an animated source is deliberately flattened to its first
        // frame. This is what makes a GIF's thumbnail a static poster.
        //
        // `.rotate()` (no angle) bakes the EXIF Orientation into the pixels BEFORE the encode
        // drops all metadata. Phones store portrait shots as landscape pixels + an Orientation
        // tag; without this the tag is stripped and the photo is served sideways, and the
        // shape/aspect ratio measured from this output comes out wrong too.
        let encoded = await emit(
          sharp(source)
            .rotate()
            .resize({
              width: maxEdgePx,
              height: maxEdgePx,
              fit: 'inside',
              withoutEnlargement: true,
            })
            .webp({ quality: clampQuality(quality), smartSubsample: true }),
        );

        //reduce the image size by 10% each time, lowering quality alongside it
        const reduce = 0.9;
        let currentQuality = clampQuality(quality);
        let { width, height } = encoded;
        for (let loops = 0; encoded.size > _targetSize && loops < 5; loops++) {
          if (!width || !height) break;
          currentQuality = clampQuality(currentQuality - 5);
          width = Math.floor(width * reduce);
          height = Math.floor(height * reduce);
          // From the ORIGINAL source, not the previous WebP: re-encoding a lossy output five
          // times stacks generational loss on top of the quality already being given up.
          // `.rotate()` again: `width`/`height` were measured on the upright output, so the
          // source must be upright too or the box is applied to the swapped dimensions.
          encoded = await emit(
            sharp(source)
              .rotate()
              .resize({ width, height, fit: 'inside', withoutEnlargement: true })
              .webp({ quality: currentQuality, smartSubsample: true }),
          );
        }

        return encoded;
      }

    /**
     * Optimizes an (animated) GIF with specified quality and size constraints.
     *
     * Quality is spent on the two things a GIF will actually give up: the box each frame is fitted
     * to ({@link qualityToEdgeScale}) and how much drift counts as "unchanged since the last
     * frame" ({@link qualityToInterFrameMaxError}). It is NOT spent on the palette — see
     * {@link GIF_COLOURS} for why that knob is a cliff rather than a slope. Animation frames are
     * always preserved.
     *
     * @param file - Multer upload or raw image bytes
     * @param targetSize - Target file size in bytes. Minimum enforced is 50KB.
     * @param quality - Quality level (0-100), defaults to 90
     * @param maxEdgePx - Longest edge kept at full quality, defaults to {@link MAX_GIF_EDGE_PX}
     */
    public async optimizeGif(
        file: Express.Multer.File | Buffer,
        targetSize: number,
        quality: number = 90,
        maxEdgePx: number = MAX_GIF_EDGE_PX,
      ): Promise<CompressionOutput> {
        const isBuffer = Buffer.isBuffer(file);
        const source = isBuffer ? file : file.buffer;
        if (!source) {
          throw new Error('File buffer is required for image processing. Ensure multer is using memory storage.');
        }

        const originalName = isBuffer ? 'image' : path.parse(file.originalname).name;
        const gifFilename = `${originalName}.gif`;

        // Non-images are never processed here — multer's fileFilter should have rejected them.
        // A raw Buffer has no mimetype; the worker already moderated it as an image.
        if (!isBuffer && !file.mimetype.startsWith('image/')) {
          return {
            filename: file.originalname,
            size: source.length,
            buffer: source,
            reencoded: false,
          };
        }

        let buffer = source;
        const encoded = await this.encodeGifWithinTarget(
          source,
          source.length,
          isGifBuffer(source),
          targetSize,
          quality,
          maxEdgePx,
          async (pipeline) => {
            const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
            buffer = data;
            return info;
          },
        );

        if (!encoded) {
          return {
            filename: gifFilename,
            size: source.length,
            buffer: source,
            reencoded: false,
          };
        }
        return {
          filename: gifFilename,
          size: buffer.length,
          buffer,
          reencoded: true,
        };
      }

    /** See {@link CompressService.optimizeGifFile}. */
    public async optimizeGifFile(
        inputPath: string,
        outputPath: string,
        targetSize: number,
        quality: number = 90,
        maxEdgePx: number = MAX_GIF_EDGE_PX,
    ): Promise<FileOutput> {
        const { size: sourceSize } = await fs.stat(inputPath);
        const encoded = await this.encodeGifWithinTarget(
            inputPath,
            sourceSize,
            await isGifFile(inputPath),
            targetSize,
            quality,
            maxEdgePx,
            emitToFile(outputPath),
        );
        return encoded
            ? { path: outputPath, size: encoded.size, reencoded: true }
            : { path: inputPath, size: sourceSize, reencoded: false };
    }

    /**
     * The GIF encode and its refine loop, shared by the buffer and file versions. `null` means
     * the source should be kept as it is.
     */
    private async encodeGifWithinTarget(
        source: Buffer | string,
        sourceSize: number,
        sourceIsGif: boolean,
        targetSize: number,
        quality: number,
        maxEdgePx: number,
        emit: Emit,
    ): Promise<EncodedInfo | null> {
        //avoid min of 100KB
        const _targetSize = targetSize < 100 * 1024 ? 50 * 1024 : targetSize;

        // Probed WITHOUT `animated: true`, which is the whole reason this read is safe. An
        // animated read materialises the page strip, making the reported height `pageHeight x
        // pages` — so Sharp measured its pixel limit against every frame at once and a large
        // animation died right here, inside `metadata()`, before a single decision had been made
        // about it. A plain read decodes one frame and reports that frame's own `width`/`height`,
        // which is all this needs: the cap below is a per-frame one.
        const metadata = await sharp(source, {
            limitInputPixels: GIF_INPUT_PIXEL_LIMIT,
        }).metadata();
        const frameWidth = metadata.width ?? 0;
        const frameHeight = metadata.height ?? 0;
        const oversized = frameWidth > maxEdgePx || frameHeight > maxEdgePx;

        let currentQuality = clampQuality(quality);
        // What THIS compression level asks the frames to fit in, which is the only reason two
        // levels produce two different files. `oversized` above stays measured against the
        // unscaled cap: it is what the passthrough guards mean by "we would be resizing anyway",
        // and it must not start depending on the level.
        const scaledEdge = Math.max(
          1,
          Math.round(maxEdgePx * qualityToEdgeScale(currentQuality)),
        );
        const fitsScaledEdge =
          frameWidth <= scaledEdge && frameHeight <= scaledEdge;

        // Unlike the WebP path there is no format mismatch to correct here — a GIF source under
        // a `.gif` key is already exactly what the ContentType claims. Re-encoding it would only
        // burn several seconds of worker CPU to make the file bigger.
        //
        // `fitsScaledEdge` and not just `!oversized`: a 1100px GIF under its byte target still has
        // to shrink if the level asked for 894px, or picking VERY_HIGH would be a no-op on exactly
        // the uploads that are already close to the line.
        if (
          sourceIsGif &&
          !oversized &&
          fitsScaledEdge &&
          sourceSize <= _targetSize
        ) {
          return null;
        }

        // `animated: true` keeps every frame — without it Sharp flattens to the first frame only.
        // `fit: 'inside'` is measured against a single page, so the cap means what it says.
        let width = Math.min(frameWidth || scaledEdge, scaledEdge);
        let height = Math.min(frameHeight || scaledEdge, scaledEdge);
        let encoded = await emit(this.gifPipeline(source, currentQuality, { width, height }));

        // Resizing is by far the strongest lever (and each pass gets cheaper as the raster
        // shrinks), so the fallback drops 30% of each edge and 25 quality points per pass. The
        // previous 10%/-5 budget over 5 passes could not close the gap on a real animation, and
        // whatever came out was still billed against the user's storage quota.
        const reduce = 0.7;
        for (let loops = 0; encoded.size > _targetSize && loops < 4; loops++) {
          const nextQuality = clampQuality(currentQuality - 25);
          const nextWidth = Math.max(1, Math.floor(width * reduce));
          const nextHeight = Math.max(1, Math.floor(height * reduce));
          // Nothing left to give — stop rather than burn passes re-encoding identical bytes.
          if (
            nextQuality === currentQuality &&
            nextWidth === width &&
            nextHeight === height
          ) {
            break;
          }
          currentQuality = nextQuality;
          width = nextWidth;
          height = nextHeight;
          // Re-encode from the ORIGINAL each pass rather than from the previous output: chaining
          // GIF encodes compounds palette loss and dithering noise, looking worse for less gain.
          encoded = await emit(this.gifPipeline(source, currentQuality, { width, height }));
        }

        // Never hand back something bigger than what we were given.
        if (sourceIsGif && !oversized && encoded.size >= sourceSize) {
          return null;
        }

        return encoded;
      }

    /**
     * Extracts a poster frame and hands it to {@link optimizeImageToWebp}, so a video thumbnail
     * is byte-for-byte the same kind of asset as every other one.
     *
     * @param file - Multer upload or raw video bytes
     * @param targetSize - Target file size in bytes for the resulting WebP
     * @param quality - Quality level for the WebP output (0-100), defaults to 90
     * @param maxEdgePx - Longest edge kept, defaults to {@link THUMBNAIL_MAX_EDGE_PX}
     */
    public async optimizeVideoFrameToWebp(
        file: Express.Multer.File | Buffer,
        targetSize: number,
        quality: number = 90,
        maxEdgePx: number = THUMBNAIL_MAX_EDGE_PX,
    ): Promise<CompressionOutput> {
        const source = resolveSourceBuffer(file);

        return withTempDir(async (dir) => {
            const inputPath = await writeTempFile(dir, 'source', source);
            const probe = await probeVideo(inputPath);
            assertDurationWithinLimit(probe);

            const optimized = await this.extractFrameAsWebp(inputPath, dir, probe, {
                seekSeconds: seekSecondsAt(0, pictureSpanSeconds(probe)),
                label: 'poster',
                targetSize,
                quality,
                maxEdgePx,
            });
            return {
                ...optimized,
                filename: `${resolveOriginalName(file, 'video')}.webp`,
            };
        });
    }

    /**
     * One WebP per requested percentage of the video, off a single probe and a single temp copy
     * of the source. See {@link ExtractVideoFramesInput} for the arguments and
     * {@link seekSecondsAt} for what a percentage points at.
     */
    public async extractVideoFrames({
        file,
        ...options
    }: ExtractVideoFramesInput): Promise<VideoFrameOutput[]> {
        const source = resolveSourceBuffer(file);
        const originalName = resolveOriginalName(file, 'video');

        return withTempDir(async (dir) => {
            const inputPath = await writeTempFile(dir, 'source', source);
            const frames = await this.extractVideoFramesFromFile(inputPath, dir, options);
            return frames.map((frame, index) => ({
                ...frame,
                filename: `${originalName}-preview-${index}.webp`,
            }));
        });
    }

    /** The body of {@link extractVideoFrames}; see {@link CompressService.extractVideoFramesFromFile}. */
    public async extractVideoFramesFromFile(
        inputPath: string,
        workDir: string,
        {
            percentages = VIDEO_PREVIEW_FRAME_PERCENTAGES,
            poster,
            sample,
            posterSeconds,
        }: ExtractVideoFramesOptions,
    ): Promise<VideoFrameOutput[]> {
        if (!percentages.length) {
            throw new Error('Video frame extraction needs at least one percentage');
        }
        const probe = await probeVideo(inputPath);
        assertDurationWithinLimit(probe);

        // A picked cover goes in front of the samples rather than over the first one, so the
        // frames moderation judges are always a superset of the default set.
        const seeks = [
            ...(posterSeconds !== undefined ? [clampSeekSeconds(posterSeconds, probe)] : []),
            ...percentages.map((percentage) =>
                seekSecondsAt(percentage, pictureSpanSeconds(probe)),
            ),
        ];

        const frames: VideoFrameOutput[] = [];
        // Sequential on purpose. Each seek is its own ffmpeg process plus a Sharp encode,
        // and the media worker has one slot: running them all at once would contend for the
        // same cores and the same temp disk to finish at the same wall-clock moment.
        for (const [index, seekSeconds] of seeks.entries()) {
            // Index 0 is the thumbnail — one object serving two columns — so it is the one
            // frame here that a person ever looks at, and the only one worth thumbnail bytes.
            const optimized = await this.extractFrameAsWebp(inputPath, workDir, probe, {
                seekSeconds,
                label: `frame-${index}`,
                ...(index === 0 ? poster : sample),
            });
            frames.push({ ...optimized, filename: `video-preview-${index}.webp` });
        }
        return frames;
    }

    public async extractVideoFrameAt({
        file,
        ...options
    }: ExtractVideoFrameAtInput): Promise<VideoFrameOutput> {
        const source = resolveSourceBuffer(file);
        const originalName = resolveOriginalName(file, 'video');

        return withTempDir(async (dir) => {
            const inputPath = await writeTempFile(dir, 'source', source);
            const frame = await this.extractVideoFrameAtFromFile(inputPath, dir, options);
            return { ...frame, filename: `${originalName}-cover.webp` };
        });
    }

    /** The body of {@link extractVideoFrameAt}; see {@link CompressService.extractVideoFrameAtFromFile}. */
    public async extractVideoFrameAtFromFile(
        inputPath: string,
        workDir: string,
        { seconds, encode }: ExtractVideoFrameAtOptions,
    ): Promise<VideoFrameOutput> {
        const probe = await probeVideo(inputPath);
        assertDurationWithinLimit(probe);

        const optimized = await this.extractFrameAsWebp(inputPath, workDir, probe, {
            seekSeconds: clampSeekSeconds(seconds, probe),
            label: 'cover',
            ...encode,
        });
        return { ...optimized, filename: 'video-cover.webp' };
    }

    /**
     * One `-ss` seek to a lossless PNG, then Sharp's WebP encoder — the shared body of the
     * poster and multi-frame paths, so a sampled frame is the same kind of asset as the
     * thumbnail has always been.
     *
     * A seek that lands where there is no picture (a WebM whose audio outlasts its video, where
     * the stream length is unknown) makes ffmpeg exit cleanly WITHOUT writing the PNG. Rather
     * than fail the whole upload over one frame, the seek steps back — a second, then to the
     * start — and the second actually used is returned, so a stored cover time stays truthful.
     */
    private async extractFrameAsWebp(
        inputPath: string,
        dir: string,
        probe: VideoProbe,
        options: VideoFrameEncodeOptions & {
            seekSeconds: number;
            /** Temp filename stem; must be unique within `dir`. */
            label: string;
        },
    ): Promise<VideoFrameOutput> {
        const framePath = path.join(dir, `${options.label}.png`);
        const attempts = [...new Set([
            options.seekSeconds,
            Math.max(0, Math.floor((options.seekSeconds - 1) * 1000) / 1000),
            0,
        ])];

        for (const seekSeconds of attempts) {
            await extractPosterFrame(inputPath, framePath, {
                seekSeconds,
                scale: fitInside(
                    probe.video.width,
                    probe.video.height,
                    extractEdgeFor(options.maxEdgePx),
                ),
            });

            const frame = await fs.readFile(framePath).catch((error: NodeJS.ErrnoException) => {
                if (error.code === 'ENOENT') return null;
                throw error;
            });
            if (!frame?.length) continue;

            const optimized = await this.optimizeImageToWebp(
                frame,
                options.targetSize,
                options.quality,
                options.maxEdgePx,
            );
            return { ...optimized, seekSeconds };
        }

        // Not even the first frame decodes: the file is the problem, and retrying will not fix it.
        throw new MediaInputError('No frame could be decoded from the video');
    }

    /**
     * Re-encodes a video to a web-deliverable MP4, or leaves an already-compressed one alone.
     *
     * @param file - Multer upload or raw video bytes
     * @param targetSize - Advisory byte target; raised to the resolution tier's bitrate budget
     * @param quality - Quality level mapped to H.264 CRF (10-100), defaults to 55 (`HIGH`)
     * @param maxEdgePx - Longest edge kept, defaults to {@link MAX_VIDEO_EDGE_PX}
     */
    public async optimizeVideo(
        file: Express.Multer.File | Buffer,
        targetSize: number,
        quality: number = 55,
        maxEdgePx: number = MAX_VIDEO_EDGE_PX,
    ): Promise<VideoCompressionOutput> {
        const source = resolveSourceBuffer(file);
        const filename = `${resolveOriginalName(file, 'video')}.mp4`;

        return withTempDir(async (dir) => {
            const inputPath = await writeTempFile(dir, 'source', source);
            const { path: outputPath, ...result } = await this.optimizeVideoFile(
                inputPath,
                dir,
                targetSize,
                quality,
                maxEdgePx,
            );
            const buffer = outputPath === inputPath ? source : await fs.readFile(outputPath);
            return { ...result, filename, buffer };
        });
    }

    /** The body of {@link optimizeVideo}; see {@link CompressService.optimizeVideoFile}. */
    public async optimizeVideoFile(
        inputPath: string,
        workDir: string,
        targetSize: number,
        quality: number = 55,
        maxEdgePx: number = MAX_VIDEO_EDGE_PX,
    ): Promise<VideoFileOutput> {
        const { size: sourceSize } = await fs.stat(inputPath);
        const probe = await probeVideo(inputPath);
        assertDurationWithinLimit(probe);

        const { width, height } = probe.video;
        const tier = tierFor(width * height);

        const asOutput = (
            file: { path: string; size: number },
            overrides: Partial<VideoFileOutput> = {},
        ): VideoFileOutput => ({
            ...file,
            width,
            height,
            durationSeconds: probe.durationSeconds,
            bitRate: probe.bitRate,
            reencoded: false,
            ...overrides,
        });

        /** Container-only rewrite. Bitstreams are untouched, so this is not a re-encode. */
        const remux = async (): Promise<VideoFileOutput> => {
            const remuxedPath = path.join(workDir, 'remuxed.mp4');
            await remuxToMp4(inputPath, remuxedPath);
            const { size } = await fs.stat(remuxedPath);
            return asOutput({ path: remuxedPath, size });
        };

        // ── The most important rule in this file ────────────────────────────────────────
        // Do not re-encode a video the user already compressed. Re-encoding H.264 is
        // nothing like resizing a JPEG: it is a full decode plus re-encode that costs
        // minutes of the only media worker slot there is, throws away detail permanently,
        // and on an already-lean source frequently hands back a LARGER file.
        //
        // The tell is BITRATE, not byte size. Sources and already-compressed exports sit in
        // two cleanly separated populations:
        //
        //   iPhone 1080p30 h264           ~17 Mbps    ~4x the ladder
        //   iPhone 4K60 hevc              ~45 Mbps    ~10x
        //   Android 1080p30              12-20 Mbps
        //   Premiere/Resolve "web" export 6-10 Mbps
        //   Handbrake "Fast 1080p30"       4-5 Mbps   ~1x  ← already done, leave it alone
        //   Re-download from IG / TikTok 1.5-3 Mbps        ← already done, twice
        //
        // `skipBps` sits at 1.35x the delivery target, right inside that gap. Above it a
        // re-encode wins 60-90%; below it, under 25% — never worth minutes of CPU plus a
        // generation of loss.
        //
        // Byte size is deliberately NOT part of this decision, unlike the GIF path. Bytes
        // are bitrate × duration: a perfectly encoded four-minute clip exceeds any fixed
        // byte target, and chasing that number grinds good footage into mush.
        const alreadyWebReady =
            probe.video.codec === 'h264' &&
            isWebSafePixelFormat(probe.video.pixelFormat) &&
            WEB_SAFE_H264_PROFILES.has(probe.video.profile ?? '') &&
            Math.max(width, height) <= maxEdgePx &&
            probe.video.frameRate <= MAX_VIDEO_FPS + 0.5 &&
            (!probe.audio ||
                (probe.audio.codec === 'aac' && probe.audio.channels <= 2)) &&
            probe.bitRate <= tier.skipBps;

        if (alreadyWebReady) {
            // Untouched bytes, zero work, zero generational loss — the true analogue of the
            // GIF path's short-circuit. Only when the container is right AND the index is
            // already at the front, because both are things a player depends on.
            if (await isFastStartMp4File(inputPath)) {
                return asOutput({ path: inputPath, size: sourceSize });
            }
            // Everything about the encode is fine but the wrapper is not: either `moov` is
            // at the end (so a browser must download all 200MB before the first frame) or
            // this is a `qt`-brand iPhone `.mov`, whose bytes must not be served under a
            // `.mp4` key. A stream copy fixes both for the price of the I/O.
            return remux();
        }

        // Video's budget is bitrate × duration. A caller-supplied byte target that is below
        // what the source's own resolution is worth would force a pointless quality cut, so
        // it acts as a floor rather than a ceiling.
        const effectiveTarget = Math.max(
            targetSize,
            Math.round((probe.durationSeconds * tier.targetBps) / 8),
        );

        let plan = this.buildTranscodePlan(probe, tier, qualityToCrf(quality), maxEdgePx);
        let encoded = await this.encodeVideo(inputPath, workDir, 0, probe, plan);

        // At most ONE retry, unlike the sharp loops' five. Those re-encodes cost 50-300ms
        // each; this one costs 1-3 minutes, and it costs it on the only media worker slot
        // there is. Three speculative passes is six minutes of every other user's
        // thumbnails waiting behind a file whose caller was already warned about the size.
        const needsRefine = encoded.size > effectiveTarget * VIDEO_TARGET_TOLERANCE;
        const canRefine = plan.tier !== VIDEO_BITRATE_LADDER[0] || plan.crf < VIDEO_CRF_MAX;

        if (needsRefine && canRefine) {
            // Move BOTH knobs, weighted toward resolution. At constant CRF bitrate scales
            // roughly linearly with pixel count but only as 2^(ΔCRF/6) with quality — so
            // one step down the ladder is worth ~2.2x while +4 CRF is worth ~1.6x.
            // Together ~3.5x, which closes any realistic gap in a single shot.
            const refined = this.stepDownPlan(plan, probe);
            // Re-encode from the ORIGINAL, never from the previous output: chaining lossy
            // H.264 makes the second encoder spend bits faithfully reproducing the first
            // one's blocking — strictly worse output for strictly more CPU.
            const retry = await this.encodeVideo(inputPath, workDir, 1, probe, refined);
            if (retry.size < encoded.size) {
                plan = refined;
                encoded = retry;
            }
        }

        // A source that failed the skip test only on RESOLUTION can still come out bigger
        // after a re-encode — a heavily compressed 480p clip re-encoded at CRF 21 lands
        // 2-3x larger. That is exactly the "you compressed my already-compressed video"
        // complaint, so it must not be shipped. Fall back to the stream copy rather than the
        // raw bytes so the container and faststart stay correct while spending nothing.
        if (encoded.size >= sourceSize) {
            return remux();
        }

        return asOutput(encoded, {
            width: plan.outputWidth,
            height: plan.outputHeight,
            bitRate: Math.round((encoded.size * 8) / probe.durationSeconds),
            reencoded: true,
        });
    }

    /**
     * Encodes the opening `maxDurationSeconds` as a small silent MP4.
     *
     * @param file - Multer upload or raw video bytes
     * @param targetSize - Byte budget for the clip; sizes the VBV cap, see below
     * @param quality - Quality level mapped to H.264 CRF (10-100), defaults to 55 (`HIGH`)
     * @param maxEdgePx - Longest edge kept, defaults to {@link PREVIEW_MAX_EDGE_PX}
     * @param maxDurationSeconds - Clip length, defaults to {@link PREVIEW_MAX_DURATION_SECONDS}
     */
    public async optimizeVideoPreview(
        file: Express.Multer.File | Buffer,
        targetSize: number,
        quality: number = 55,
        maxEdgePx: number = PREVIEW_MAX_EDGE_PX,
        maxDurationSeconds: number = PREVIEW_MAX_DURATION_SECONDS,
    ): Promise<VideoCompressionOutput> {
        const source = resolveSourceBuffer(file);
        const filename = `${resolveOriginalName(file, 'video')}-preview.mp4`;

        return withTempDir(async (dir) => {
            const inputPath = await writeTempFile(dir, 'source', source);
            const { path: outputPath, ...clip } = await this.optimizeVideoPreviewFile(
                inputPath,
                dir,
                targetSize,
                quality,
                maxEdgePx,
                maxDurationSeconds,
            );
            return { ...clip, filename, buffer: await fs.readFile(outputPath) };
        });
    }

    /** The body of {@link optimizeVideoPreview}; see {@link CompressService.optimizeVideoPreviewFile}. */
    public async optimizeVideoPreviewFile(
        inputPath: string,
        workDir: string,
        targetSize: number,
        quality: number = 55,
        maxEdgePx: number = PREVIEW_MAX_EDGE_PX,
        maxDurationSeconds: number = PREVIEW_MAX_DURATION_SECONDS,
    ): Promise<VideoFileOutput> {
        const probe = await probeVideo(inputPath);
        assertDurationWithinLimit(probe);

        const durationSeconds = Math.min(probe.durationSeconds, maxDurationSeconds);

        // Tier from the OUTPUT resolution, not the source's. `optimizeVideo` can read it
        // off the source because it encodes at the full cap, but a preview downscales: a
        // 1080p source would otherwise be handed 1080p's 6.5 Mbps VBV ceiling to spend on
        // 720p of picture.
        const fitted = fitInside(probe.video.width, probe.video.height, maxEdgePx);
        const tier = tierFor(fitted.width * fitted.height);
        const plan = this.buildTranscodePlan(
            probe,
            tier,
            qualityToCrf(quality),
            maxEdgePx,
        );

        // What gives `targetSize` teeth without a second pass. Capped CRF already carries a
        // VBV, so sizing that ceiling to the byte budget over the clip's own duration lands
        // near the target in ONE encode — which is the whole point of this method, since an
        // unbounded refine loop on a derivative asset is time the queue does not have.
        // Never raised above the tier (a generous budget must not buy more bitrate than
        // 720p is worth) and never lowered past the bottom of the ladder (a stingy one must
        // not buy mush).
        const maxrateBps = Math.min(
            tier.maxrateBps,
            Math.max(
                VIDEO_BITRATE_LADDER[0]!.maxrateBps,
                Math.round((targetSize * 8) / durationSeconds),
            ),
        );

        const outputPath = path.join(workDir, 'preview.mp4');
        await transcodeToMp4(inputPath, outputPath, {
            crf: plan.crf,
            preset: VIDEO_PRESET,
            scale: plan.scale,
            fps: plan.fps,
            sourceFps: probe.video.frameRate,
            maxrateBps,
            // Silent by design. Browsers only autoplay muted, which is the only context a
            // preview plays in, so an audio track would be bytes nobody can hear.
            audio: { mode: 'none' },
            // Priced on the CLIP, not the source: this encode stops at `-t`, so a ten-second
            // preview of a ten-minute video gets a ten-second budget.
            timeoutMs: encodeTimeoutMs(durationSeconds),
            durationSeconds,
        });

        const { size } = await fs.stat(outputPath);
        return {
            path: outputPath,
            size,
            width: plan.outputWidth,
            height: plan.outputHeight,
            durationSeconds,
            bitRate: Math.round((size * 8) / durationSeconds),
            reencoded: true,
        };
    }

    /** One capped-CRF encode at the given plan, returning the produced file. */
    private async encodeVideo(
        inputPath: string,
        dir: string,
        pass: number,
        probe: VideoProbe,
        plan: TranscodePlan,
    ): Promise<{ path: string; size: number }> {
        const outputPath = path.join(dir, `out-${pass}.mp4`);
        await transcodeToMp4(inputPath, outputPath, {
            crf: plan.crf,
            preset: VIDEO_PRESET,
            scale: plan.scale,
            fps: plan.fps,
            sourceFps: probe.video.frameRate,
            maxrateBps: plan.tier.maxrateBps,
            audio: plan.audio,
            timeoutMs: encodeTimeoutMs(probe.durationSeconds),
        });
        const { size } = await fs.stat(outputPath);
        return { path: outputPath, size };
    }

    private buildTranscodePlan(
        probe: VideoProbe,
        tier: VideoTier,
        crf: number,
        maxEdgePx: number,
    ): TranscodePlan {
        const { width, height, frameRate } = probe.video;
        const fitted = fitInside(width, height, maxEdgePx);
        // Omit the filter entirely when the source already fits AND has even dimensions —
        // there is nothing to do and the scale pass is not free.
        const needsScale = fitted.width !== width || fitted.height !== height;

        return {
            crf,
            tier,
            scale: needsScale ? fitted : null,
            // Never upsample: a 24fps film-look clip stays 24fps.
            fps: frameRate > MAX_VIDEO_FPS + 0.5 ? MAX_VIDEO_FPS : null,
            outputWidth: fitted.width,
            outputHeight: fitted.height,
            audio: resolveAudioPlan(probe),
        };
    }

    /** One tier down the ladder plus +4 CRF — see the refine comment in {@link optimizeVideo}. */
    private stepDownPlan(plan: TranscodePlan, probe: VideoProbe): TranscodePlan {
        const currentIndex = VIDEO_BITRATE_LADDER.indexOf(plan.tier);
        const nextTier = VIDEO_BITRATE_LADDER[Math.max(0, currentIndex - 1)]!;

        // Rescale by PIXEL budget rather than by edge, so the step means the same thing for a
        // portrait clip and a 21:9 one.
        const currentPixels = plan.outputWidth * plan.outputHeight;
        const factor = Math.min(1, Math.sqrt(nextTier.maxPixels / currentPixels));
        const nextEdge = Math.max(
            2,
            Math.floor(Math.max(plan.outputWidth, plan.outputHeight) * factor),
        );
        const fitted = fitInside(probe.video.width, probe.video.height, nextEdge);

        return {
            ...plan,
            crf: Math.min(VIDEO_CRF_MAX, plan.crf + 4),
            tier: nextTier,
            scale: fitted,
            outputWidth: fitted.width,
            outputHeight: fitted.height,
        };
    }

    /** One animated GIF encode at the given per-frame bounding box. */
    private gifPipeline(
      source: Buffer | string,
      quality: number,
      size: { width: number; height: number },
    ): sharp.Sharp {
      // The one read that genuinely needs every frame, and so the one Sharp's default pixel limit
      // would reject on frame count alone. See {@link GIF_INPUT_PIXEL_LIMIT}: what bounds an
      // animation here is the upload's byte cap.
      return sharp(source, { animated: true, limitInputPixels: GIF_INPUT_PIXEL_LIMIT })
        .resize({
          width: size.width,
          height: size.height,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .gif({
          colours: GIF_COLOURS,
          dither: GIF_DITHER,
          interFrameMaxError: qualityToInterFrameMaxError(quality),
        });
    }
}
