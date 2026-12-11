import { stat } from "node:fs/promises";
import path from "node:path";
import { CompressService, ExtractVideoFrameAtOptions, ExtractVideoFramesOptions } from "../compress-service";
import { withTempDir } from "../../utils/temp-dir";
import { StorageService } from "../storage-service";
import {
    ExtractedFrame,
    GifSource,
    ImageAsset,
    ImageSource,
    MediaCompute,
    MediaComputeStores,
    OptimizedGif,
    OptimizedImage,
    OptimizedVideo,
    OptimizeOptions,
    PendingFrame,
    PreviewOptions,
    ThumbnailOptions,
    VideoSource,
} from "./types";

/** A source already on disk, plus what every step needs to work on it. */
type LocalFile = {
    inputPath: string,
    sourceSize: number,
    /** Temp folder for outputs; removed with the source. */
    workDir: string,
    compressService: CompressService,
    /** Where every output is uploaded: the public media bucket. */
    destination: StorageService,
};

/**
 * Runs the media work on this machine. The source is streamed to disk once, processed there and
 * the results sent to the destination store, so memory does not grow with the size of the file.
 */
export class LocalMediaComputeService implements MediaCompute {
    constructor(
        private readonly compressService: CompressService,
        private readonly stores: MediaComputeStores,
    ) { }

    withVideo<T>(key: string, work: (video: VideoSource) => Promise<T>): Promise<T> {
        return this.withLocalFile(key, (file) => work(new LocalVideoSource(file)));
    }

    withImage<T>(key: string, work: (image: ImageSource) => Promise<T>): Promise<T> {
        return this.withLocalFile(key, (file) => work(new LocalImageSource(file)));
    }

    withGif<T>(key: string, work: (gif: GifSource) => Promise<T>): Promise<T> {
        return this.withLocalFile(key, (file) => work(new LocalGifSource(file)));
    }

    private withLocalFile<T>(key: string, work: (file: LocalFile) => Promise<T>): Promise<T> {
        // One directory per call, removed even on failure, so parallel jobs never collide.
        return withTempDir(async (workDir) => {
            const inputPath = path.join(workDir, 'source');
            await this.stores.source.downloadToFile(key, inputPath);
            const { size: sourceSize } = await stat(inputPath);

            return work({
                inputPath,
                sourceSize,
                workDir,
                compressService: this.compressService,
                destination: this.stores.destination,
            });
        });
    }
}

/** A static WebP of the source's first frame, uploaded to `destination`. */
async function uploadThumbnail(
    { inputPath, workDir, compressService, destination: store }: LocalFile,
    destination: string,
    { targetSize, quality, maxEdgePx }: ThumbnailOptions,
): Promise<ImageAsset> {
    const outputPath = path.join(workDir, 'thumbnail.webp');
    const { size, width, height } = await compressService.optimizeImageToWebpFile(
        inputPath,
        outputPath,
        targetSize,
        quality,
        maxEdgePx,
    );
    await store.uploadFile(outputPath, destination);

    return { path: destination, size, width, height };
}

/** A JPEG sample of the source's first frame, kept in memory for moderation. */
function stillSample({ inputPath, compressService }: LocalFile, maxEdgePx: number): Promise<Buffer> {
    return compressService.sampleStillFile(inputPath, maxEdgePx);
}

class LocalVideoSource implements VideoSource {
    readonly sourceSize: number;

    constructor(private readonly file: LocalFile) {
        this.sourceSize = file.sourceSize;
    }

    async extractFrames(options: ExtractVideoFramesOptions): Promise<PendingFrame[]> {
        const { inputPath, workDir, compressService } = this.file;
        const frames = await compressService.extractVideoFramesFromFile(inputPath, workDir, options);

        return Promise.all(frames.map(async (frame, index) => {
            const { width, height } = await compressService.getImageSize(frame.buffer);
            return {
                index,
                seekSeconds: frame.seekSeconds,
                width,
                height,
                size: frame.size,
                data: frame.buffer,
            };
        }));
    }

    async publishFrames(
        frames: PendingFrame[],
        destinationFor: (index: number) => string,
    ): Promise<ExtractedFrame[]> {
        // Every key first, so the caller knows them all even if one write fails.
        const uploads = frames.map((frame) => ({ frame, key: destinationFor(frame.index) }));

        return Promise.all(uploads.map(async ({ frame, key }) => {
            await this.writeFrame(frame.data, key);
            return {
                path: key,
                size: frame.size,
                seekSeconds: frame.seekSeconds,
                width: frame.width,
                height: frame.height,
            };
        }));
    }

    async extractFrameAt(
        destination: string,
        options: ExtractVideoFrameAtOptions,
    ): Promise<ExtractedFrame> {
        const { inputPath, workDir, compressService } = this.file;
        const frame = await compressService.extractVideoFrameAtFromFile(inputPath, workDir, options);
        await this.writeFrame(frame.buffer, destination);
        const { width, height } = await compressService.getImageSize(frame.buffer);
        return { path: destination, size: frame.size, seekSeconds: frame.seekSeconds, width, height };
    }

    /** Frames are small WebPs, so they are uploaded straight from memory. */
    private async writeFrame(data: Buffer, key: string): Promise<void> {
        if (!(await this.file.destination.write(data, key))) {
            throw new Error('Storage write could not complete');
        }
    }

    async optimizeForWeb(
        destination: string,
        { targetSize, quality, maxEdgePx }: OptimizeOptions,
    ): Promise<OptimizedVideo> {
        const { inputPath, workDir, compressService, destination: store } = this.file;
        const { path: outputPath, ...video } = await compressService.optimizeVideoFile(
            inputPath,
            workDir,
            targetSize,
            quality,
            maxEdgePx,
        );
        await store.uploadFile(outputPath, destination);

        return { ...video, path: destination };
    }

    async generatePreview(
        destination: string,
        { targetSize, quality, maxEdgePx, maxDurationSeconds }: PreviewOptions,
    ): Promise<OptimizedVideo> {
        const { inputPath, workDir, compressService, destination: store } = this.file;
        const { path: outputPath, ...clip } = await compressService.optimizeVideoPreviewFile(
            inputPath,
            workDir,
            targetSize,
            quality,
            maxEdgePx,
            maxDurationSeconds,
        );
        await store.uploadFile(outputPath, destination);

        return { ...clip, path: destination };
    }
}

class LocalImageSource implements ImageSource {
    readonly sourceSize: number;

    constructor(private readonly file: LocalFile) {
        this.sourceSize = file.sourceSize;
    }

    makeThumbnail(destination: string, options: ThumbnailOptions): Promise<ImageAsset> {
        return uploadThumbnail(this.file, destination, options);
    }

    moderationSample(maxEdgePx: number): Promise<Buffer> {
        return stillSample(this.file, maxEdgePx);
    }

    async optimizeForWeb(
        destination: string,
        { targetSize, quality, maxEdgePx }: OptimizeOptions,
    ): Promise<OptimizedImage> {
        const { inputPath, workDir, compressService, destination: store } = this.file;
        const outputPath = path.join(workDir, 'optimized.webp');
        const { size, width, height } = await compressService.optimizeImageToWebpFile(
            inputPath,
            outputPath,
            targetSize,
            quality,
            maxEdgePx,
        );
        await store.uploadFile(outputPath, destination);

        return { path: destination, size, width, height, reencoded: true };
    }
}

class LocalGifSource implements GifSource {
    readonly sourceSize: number;

    constructor(private readonly file: LocalFile) {
        this.sourceSize = file.sourceSize;
    }

    makeThumbnail(destination: string, options: ThumbnailOptions): Promise<ImageAsset> {
        return uploadThumbnail(this.file, destination, options);
    }

    moderationSample(maxEdgePx: number): Promise<Buffer> {
        return stillSample(this.file, maxEdgePx);
    }

    sampleFrames(count: number, maxEdgePx: number): Promise<Buffer[]> {
        return this.file.compressService.sampleAnimationFrames(this.file.inputPath, count, maxEdgePx);
    }

    async optimizeForWeb(
        destination: string,
        { targetSize, quality, maxEdgePx }: OptimizeOptions,
    ): Promise<OptimizedGif> {
        const { inputPath, workDir, compressService, destination: store } = this.file;
        // `path` is the source itself when it needed no changes; it is uploaded either way.
        const { path: outputPath, size, reencoded } = await compressService.optimizeGifFile(
            inputPath,
            path.join(workDir, 'optimized.gif'),
            targetSize,
            quality,
            maxEdgePx,
        );
        await store.uploadFile(outputPath, destination);

        return { path: destination, size, reencoded };
    }
}
