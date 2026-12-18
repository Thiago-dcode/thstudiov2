import type {
    ExtractVideoFrameAtOptions,
    ExtractVideoFramesOptions,
    VideoFrameEncodeOptions,
} from '../compress-service/types';

/**
 * The three storage calls a compute makes. `StorageService` (backend-lib) satisfies it
 * structurally. Method syntax on purpose: its parameters stay bivariant, so a store whose `write`
 * takes a wider body type still fits.
 */
export interface MediaObjectStore {
    downloadToFile(path: string, filePath: string): Promise<void>;
    uploadFile(filePath: string, path: string): Promise<void>;
    write(body: Buffer, path: string): Promise<boolean>;
}

/**
 * Where a compute reads sources from and writes every output to. Fixed per compute: uploads read
 * originals from the private bucket, re-made thumbnails and covers read the public media itself.
 */
export type MediaComputeStores = {
    source: MediaObjectStore,
    /** Every output goes here: the public media bucket. */
    destination: MediaObjectStore,
};

export type AssetComputed = {
    path: string,
    /** Bytes. */
    size: number
}

/** How to compress the media itself. */
export type OptimizeOptions = {
    /** Byte target. Advisory for video, see `CompressService.optimizeVideo`. */
    targetSize: number,
    /** 10-100. */
    quality?: number,
    maxEdgePx?: number,
}

export type OptimizedVideo = AssetComputed & {
    width: number,
    height: number,
    durationSeconds: number,
    bitRate: number,
    /** False when the source was already web ready. */
    reencoded: boolean,
}

/** A frame held in memory, not stored yet: it is moderated first, and published only if approved. */
export type PendingFrame = {
    index: number,
    /** The second the frame was taken at. */
    seekSeconds: number,
    width: number,
    height: number,
    /** Bytes. */
    size: number,
    /** The encoded WebP. */
    data: Buffer,
}

export type ExtractedFrame = AssetComputed & {
    /** The second the frame was taken at. */
    seekSeconds: number,
    width: number,
    height: number,
}

export type PreviewOptions = OptimizeOptions & {
    /** Clip length. Defaults to `PREVIEW_MAX_DURATION_SECONDS`. */
    maxDurationSeconds?: number,
}

/** What every fetched source exposes. */
export interface FetchedSource {

    /** Bytes of the original upload. */
    readonly sourceSize: number;

}

/** One video, already fetched. Usable only inside the `withVideo` callback. */
export interface VideoSource extends FetchedSource {

    /**
     * Frame 0 is the poster; the rest are samples for moderation. Kept in memory and never
     * stored here: see {@link publishFrames}.
     */
    extractFrames(options: ExtractVideoFramesOptions): Promise<PendingFrame[]>;
    /**
     * Uploads frames to the destination store. `destinationFor` is called for every frame before
     * the first write, so the caller knows every key even if one write fails.
     */
    publishFrames(
        frames: PendingFrame[],
        destinationFor: (index: number) => string,
    ): Promise<ExtractedFrame[]>;
    /**
     * One frame at an exact second (clamped into the clip), e.g. a cover the artist picked.
     * Written to the destination store at once.
     */
    extractFrameAt(destination: string, options: ExtractVideoFrameAtOptions): Promise<ExtractedFrame>;
    optimizeForWeb(destination: string, options: OptimizeOptions): Promise<OptimizedVideo>;
    /** A short, silent clip from the start of the original, for autoplay in grids. */
    generatePreview(destination: string, options: PreviewOptions): Promise<OptimizedVideo>;

}

export interface VideoCompute {

    /** Fetches `key` from the source store once, runs `work` against it, then cleans up. */
    withVideo<T>(key: string, work: (video: VideoSource) => Promise<T>): Promise<T>;

}

/** How to encode a thumbnail: byte target, WebP quality and longest edge. */
export type ThumbnailOptions = VideoFrameEncodeOptions

export type ImageAsset = AssetComputed & {
    width: number,
    height: number,
}

export type OptimizedImage = ImageAsset & {
    /** Always true: images are always re-encoded to WebP. */
    reencoded: boolean,
}

export type OptimizedGif = AssetComputed & {
    /** False when the source was kept as it is. */
    reencoded: boolean,
}

/** Something a static WebP thumbnail can be made from. */
export interface ThumbnailSource extends FetchedSource {

    /** A GIF's thumbnail is its first frame. */
    makeThumbnail(destination: string, options: ThumbnailOptions): Promise<ImageAsset>;
    /**
     * A JPEG of the first frame, longest edge at most `maxEdgePx`, for moderation. Returned in
     * memory and never stored, like {@link GifSource.sampleFrames}.
     */
    moderationSample(maxEdgePx: number): Promise<Buffer>;

}

/** One image, already fetched. Usable only inside the `withImage` callback. */
export interface ImageSource extends ThumbnailSource {

    optimizeForWeb(destination: string, options: OptimizeOptions): Promise<OptimizedImage>;

}

/** One GIF, already fetched. Usable only inside the `withGif` callback. */
export interface GifSource extends ThumbnailSource {

    /**
     * Small JPEGs spread across the animation, for moderation; empty for a single frame. Returned
     * in memory rather than stored: they are a few KB each and only sent to the model.
     */
    sampleFrames(count: number, maxEdgePx: number): Promise<Buffer[]>;
    optimizeForWeb(destination: string, options: OptimizeOptions): Promise<OptimizedGif>;

}

export interface ImageCompute {

    /** Fetches `key` from the source store once, runs `work` against it, then cleans up. */
    withImage<T>(key: string, work: (image: ImageSource) => Promise<T>): Promise<T>;

}

export interface GifCompute {

    /** Fetches `key` from the source store once, runs `work` against it, then cleans up. */
    withGif<T>(key: string, work: (gif: GifSource) => Promise<T>): Promise<T>;

}

export interface MediaCompute extends VideoCompute, ImageCompute, GifCompute { }