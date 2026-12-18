import { vi } from 'vitest';
import type {
    ImageAsset,
    OptimizedGif,
    OptimizedImage,
    OptimizedVideo,
    PendingFrame,
} from '@repo/media-compute/services/media-compute-service';
import type { ExtractVideoFrameAtOptions } from '@repo/media-compute/services/compress-service';

export type FakeMediaComputeOptions = {
    /** Bytes of the upload, as every source reports it. */
    sourceSize?: number;
    /** Rejects every `with*` call, like a download that failed. */
    error?: unknown;
    /** Video frames, in order; frame 0 is the poster. */
    frames?: { size: number; seekSeconds: number }[];
    optimizedVideo?: Partial<OptimizedVideo>;
    optimizedImage?: Partial<OptimizedImage>;
    optimizedGif?: Partial<OptimizedGif>;
    thumbnail?: Partial<ImageAsset>;
    /** GIF moderation samples. */
    sampleFrames?: Buffer[];
    /** The JPEG `moderationSample` returns for an image or a single-frame GIF. */
    moderationSample?: Buffer;
    /** The frame `extractFrameAt` reports, e.g. a cover the artist picked. */
    cover?: { size: number; seekSeconds: number };
};

/**
 * A `MediaCompute` that writes nothing and returns fixed results at the keys it is given, so a
 * spec drives `processMedia` without ffmpeg, sharp or storage.
 *
 * `calls` records, in order, every source fetched and every step run, so a spec can assert that
 * moderation inputs were produced before anything was published (`publish:*` steps are the ones
 * that would write to the public store).
 *
 * `compute` is also a `MediaComputes`: `uploads()` and `published` both return it, so one fake
 * serves every job. A spec that must tell the two apart passes its own `{ uploads, published }`
 * built from two fakes.
 */
export const fakeMediaCompute = (options: FakeMediaComputeOptions = {}) => {
    const calls: string[] = [];
    const sourceSize = options.sourceSize ?? 64;
    const frames = options.frames ?? [
        { size: 90_000, seekSeconds: 0.4 },
        { size: 9_000, seekSeconds: 2 },
        { size: 9_000, seekSeconds: 3.6 },
    ];
    const thumbnail = async (destination: string): Promise<ImageAsset> => {
        calls.push('publish:thumbnail');
        return {
            path: destination,
            size: 5_584,
            width: 1920,
            height: 1080,
            ...options.thumbnail,
        };
    };
    const moderationSample = vi.fn(async (_maxEdgePx: number) => {
        calls.push('sample:still');
        return options.moderationSample ?? Buffer.from('still-sample');
    });

    const video = {
        sourceSize,
        extractFrames: vi.fn(async (_options: unknown): Promise<PendingFrame[]> => {
            calls.push('sample:frames');
            return frames.map((frame, index) => ({
                index,
                seekSeconds: frame.seekSeconds,
                width: 1920,
                height: 1080,
                size: frame.size,
                data: Buffer.from(`frame-${index}`),
            }));
        }),
        publishFrames: vi.fn(async (pending: PendingFrame[], destinationFor: (index: number) => string) => {
            calls.push('publish:frames');
            const keys = pending.map((frame) => destinationFor(frame.index));
            return pending.map((frame, i) => ({
                path: keys[i]!,
                size: frame.size,
                seekSeconds: frame.seekSeconds,
                width: frame.width,
                height: frame.height,
            }));
        }),
        extractFrameAt: vi.fn(async (destination: string, _options: ExtractVideoFrameAtOptions) => {
            calls.push('publish:frame-at');
            return {
                path: destination,
                size: options.cover?.size ?? 70_000,
                seekSeconds: options.cover?.seekSeconds ?? 0,
                width: 1920,
                height: 1080,
            };
        }),
        optimizeForWeb: vi.fn(async (destination: string): Promise<OptimizedVideo> => {
            calls.push('publish:media');
            return {
                path: destination,
                // Under PREVIEW_TARGET_BYTES and PREVIEW_MAX_DURATION_SECONDS: its own preview.
                size: 4_000_000,
                width: 1920,
                height: 1080,
                durationSeconds: 4,
                bitRate: 3_000_000,
                reencoded: true,
                ...options.optimizedVideo,
            };
        }),
        generatePreview: vi.fn(async (destination: string): Promise<OptimizedVideo> => {
            calls.push('publish:preview');
            return {
                path: destination,
                size: 3_000_000,
                width: 1080,
                height: 608,
                durationSeconds: 10,
                bitRate: 2_400_000,
                reencoded: true,
            };
        }),
    };
    const image = {
        sourceSize,
        makeThumbnail: vi.fn(thumbnail),
        moderationSample,
        optimizeForWeb: vi.fn(async (destination: string): Promise<OptimizedImage> => {
            calls.push('publish:media');
            return {
                path: destination,
                size: 1_549_897,
                width: 1920,
                height: 1080,
                reencoded: true,
                ...options.optimizedImage,
            };
        }),
    };
    const gif = {
        sourceSize,
        makeThumbnail: vi.fn(thumbnail),
        moderationSample,
        sampleFrames: vi.fn(async () => {
            calls.push('sample:frames');
            return options.sampleFrames ?? [Buffer.from('frame-a')];
        }),
        optimizeForWeb: vi.fn(async (destination: string): Promise<OptimizedGif> => {
            calls.push('publish:media');
            return {
                path: destination,
                size: 1_549_897,
                reencoded: true,
                ...options.optimizedGif,
            };
        }),
    };

    const run = <S, T>(kind: string, source: S) =>
        async (_key: string, work: (source: S) => Promise<T>) => {
            calls.push(`fetch:${kind}`);
            if (options.error !== undefined) throw options.error;
            return work(source);
        };
    const withX = {
        withVideo: vi.fn(run('video', video)),
        withImage: vi.fn(run('image', image)),
        withGif: vi.fn(run('gif', gif)),
    };
    const compute = {
        ...withX,
        uploads: vi.fn(() => withX),
        published: withX,
    };

    return { compute, video, image, gif, calls };
};
