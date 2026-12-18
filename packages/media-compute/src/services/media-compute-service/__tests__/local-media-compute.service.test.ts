import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { FFMPEG_BIN } from '../../compress-service/ffmpeg';
import { SharpCompressService } from '../../compress-service/sharp-compress.service';
import { LocalMediaComputeService } from '../local-media-compute.service';
import type { MediaComputeStores } from '../types';

/**
 * AC-18b (plan `private-originals-until-moderated`, Change 2): the compute reads the source from
 * its fixed `source` store and writes every output to `destination` only. Real sharp and ffmpeg;
 * the two buckets are in-memory fakes (the S3 boundary).
 */

type Op = { store: string; op: string; key: string };

/** An in-memory bucket recording every call, in one shared log. */
const fakeBucket = (name: string, log: Op[], objects: Map<string, Buffer> = new Map()) => ({
    objects,
    downloadToFile: vi.fn(async (key: string, filePath: string) => {
        log.push({ store: name, op: 'download', key });
        const bytes = objects.get(key);
        if (!bytes) throw new Error(`NoSuchKey ${key}`);
        await writeFile(filePath, bytes);
    }),
    uploadFile: vi.fn(async (filePath: string, key: string) => {
        log.push({ store: name, op: 'uploadFile', key });
        objects.set(key, await readFile(filePath));
    }),
    write: vi.fn(async (data: Buffer, key: string) => {
        log.push({ store: name, op: 'write', key });
        objects.set(key, data);
        return true;
    }),
    delete: vi.fn(async () => true),
    getUrl: vi.fn(),
    getBuffer: vi.fn(),
});

describe('LocalMediaComputeService (AC-18b)', () => {
    const compress = new SharpCompressService({ driver: 'sharp' });
    const ORIGINAL = 'originals/u/m/upload';
    const encode = { targetSize: 50 * 1024, quality: 80, maxEdgePx: 64 };

    let dir: string;
    let png: Buffer;
    let video: Buffer;

    beforeAll(async () => {
        png = await sharp({
            create: { width: 120, height: 80, channels: 3, background: { r: 200, g: 30, b: 30 } },
        }).png().toBuffer();
        dir = mkdtempSync(join(tmpdir(), 'a11-local-compute-'));
        const out = join(dir, 'clip.mp4');
        execFileSync(FFMPEG_BIN, [
            '-hide_banner', '-loglevel', 'error', '-y',
            '-f', 'lavfi', '-i', 'color=c=red:s=64x48:r=25:d=2',
            '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out,
        ]);
        video = readFileSync(out);
    }, 60_000);
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    /** The worker's uploads compute: the private bucket as source, the public one as destination. */
    const setup = (bytes: Buffer) => {
        const log: Op[] = [];
        const privateBucket = fakeBucket('private', log);
        const publicBucket = fakeBucket('public', log);
        privateBucket.objects.set(ORIGINAL, bytes);
        const stores = { source: privateBucket, destination: publicBucket } as unknown as MediaComputeStores;
        const compute = new LocalMediaComputeService(compress, stores);
        return { compute, log, privateBucket, publicBucket };
    };

    it('AC-18b: downloads an image from the source store and uploads every output only to the destination', async () => {
        const { compute, log, privateBucket, publicBucket } = setup(png);

        await compute.withImage(ORIGINAL, async (image) => {
            await image.makeThumbnail('users/u/media/m/p-thumbnail.webp', encode);
            await image.optimizeForWeb('users/u/media/m/p.webp', { targetSize: 200 * 1024, quality: 80 });
        });

        expect(privateBucket.downloadToFile).toHaveBeenCalledWith(ORIGINAL, expect.any(String));
        expect(publicBucket.downloadToFile).not.toHaveBeenCalled();
        expect(log).toEqual([
            { store: 'private', op: 'download', key: ORIGINAL },
            { store: 'public', op: 'uploadFile', key: 'users/u/media/m/p-thumbnail.webp' },
            { store: 'public', op: 'uploadFile', key: 'users/u/media/m/p.webp' },
        ]);
        expect(privateBucket.write).not.toHaveBeenCalled();
        expect(privateBucket.uploadFile).not.toHaveBeenCalled();
    });

    it('AC-18b/AC-19: moderationSample returns an in-memory JPEG and writes nothing', async () => {
        const { compute, log } = setup(png);

        const sample = await compute.withImage(ORIGINAL, (image) =>
            image.moderationSample(2048),
        );

        expect(sample.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
        expect(log.filter((entry) => entry.op !== 'download')).toEqual([]);
    });

    it('AC-18b: a GIF downloads from the private source and writes only to the destination', async () => {
        const gif = await sharp({
            create: { width: 40, height: 30, channels: 3, background: { r: 0, g: 0, b: 200 } },
        }).gif().toBuffer();
        const { compute, log } = setup(gif);

        await compute.withGif(ORIGINAL, async (source) => {
            await source.sampleFrames(3, 64);
            await source.moderationSample(2048);
            await source.optimizeForWeb('users/u/media/m/a.gif', { targetSize: 100 * 1024, quality: 80 });
        });

        expect(log).toEqual([
            { store: 'private', op: 'download', key: ORIGINAL },
            { store: 'public', op: 'uploadFile', key: 'users/u/media/m/a.gif' },
        ]);
    });

    it('AC-18b: extractFrames writes nothing; publishFrames resolves every key before the first write, then writes each frame to the destination', async () => {
        const { compute, log, privateBucket, publicBucket } = setup(video);
        const order: string[] = [];
        publicBucket.write.mockImplementation(async (data: Buffer, key: string) => {
            order.push(`write:${key}`);
            log.push({ store: 'public', op: 'write', key });
            publicBucket.objects.set(key, data);
            return true;
        });

        const { pending, published } = await compute.withVideo(ORIGINAL, async (source) => {
            const pending = await source.extractFrames({ poster: encode, sample: encode });
            const afterExtract = log.length;
            expect(log.slice(0, afterExtract)).toEqual([{ store: 'private', op: 'download', key: ORIGINAL }]);
            const published = await source.publishFrames(pending, (index) => {
                order.push(`key:${index}`);
                return `users/u/media/m/v-preview-${index}.webp`;
            });
            return { pending, published };
        });

        expect(pending.length).toBeGreaterThan(1);
        for (const frame of pending) {
            expect(Buffer.isBuffer(frame.data)).toBe(true);
            expect(frame.size).toBe(frame.data.length);
            expect(frame.width).toBeGreaterThan(0);
            expect(frame.height).toBeGreaterThan(0);
        }
        // Every key before the first write.
        const firstWrite = order.findIndex((entry) => entry.startsWith('write:'));
        expect(order.slice(0, firstWrite)).toEqual(pending.map((frame) => `key:${frame.index}`));
        // Each frame's own bytes, at its own key, in the destination only.
        expect(published.map((frame) => frame.path)).toEqual(
            pending.map((frame) => `users/u/media/m/v-preview-${frame.index}.webp`),
        );
        for (const frame of pending) {
            expect(publicBucket.objects.get(`users/u/media/m/v-preview-${frame.index}.webp`)).toEqual(frame.data);
        }
        expect(privateBucket.write).not.toHaveBeenCalled();
        expect(privateBucket.uploadFile).not.toHaveBeenCalled();
        expect(publicBucket.uploadFile).not.toHaveBeenCalled();
    }, 60_000);

    it('AC-18b: a failed frame write still leaves every key known to the caller', async () => {
        const { compute, publicBucket } = setup(video);
        publicBucket.write.mockResolvedValueOnce(false as never);
        const keys: string[] = [];

        await expect(compute.withVideo(ORIGINAL, async (source) => {
            const pending = await source.extractFrames({ poster: encode, sample: encode });
            await source.publishFrames(pending, (index) => {
                const key = `users/u/media/m/v-preview-${index}.webp`;
                keys.push(key);
                return key;
            });
        })).rejects.toThrow('Storage write could not complete');
        expect(keys.length).toBeGreaterThan(1);
    }, 60_000);

    it('AC-18b: the video transcode and preview clip upload to the destination only', async () => {
        const { compute, log, privateBucket } = setup(video);

        await compute.withVideo(ORIGINAL, async (source) => {
            await source.optimizeForWeb('users/u/media/m/v.mp4', { targetSize: 2 * 1024 * 1024, quality: 60 });
            await source.generatePreview('users/u/media/m/v-preview.mp4', { targetSize: 1024 * 1024, quality: 60 });
        });

        expect(log).toEqual([
            { store: 'private', op: 'download', key: ORIGINAL },
            { store: 'public', op: 'uploadFile', key: 'users/u/media/m/v.mp4' },
            { store: 'public', op: 'uploadFile', key: 'users/u/media/m/v-preview.mp4' },
        ]);
        expect(privateBucket.uploadFile).not.toHaveBeenCalled();
    }, 120_000);
});
