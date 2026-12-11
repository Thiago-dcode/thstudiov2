import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { isPermanentMediaError, MODERATION_SAMPLE_MAX_EDGE_PX } from '../compress.service';
import { FactoryCompressService } from '../factory-compress.service';

/**
 * AC-19 (plan `private-originals-until-moderated`): `sampleStillFile(inputPath, maxEdgePx)` is a
 * JPEG of the first frame, EXIF-rotated, flattened on white, longest edge <= maxEdgePx, never
 * enlarged, under the same input pixel limit as `optimizeImageToWebpFile`. Real sharp.
 */
describe('SharpCompressService.sampleStillFile (AC-19)', () => {
    const service = FactoryCompressService.create({ driver: 'sharp' });
    let dir: string;
    let n = 0;
    const file = (bytes: Buffer, ext = 'bin') => {
        const path = join(dir, `input-${n++}.${ext}`);
        writeFileSync(path, bytes);
        return path;
    };
    const isJpeg = (buffer: Buffer) => buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    const pixelAt = async (buffer: Buffer, x: number, y: number) => {
        const { data, info } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
        const i = (y * info.width + x) * info.channels;
        return { r: data[i]!, g: data[i + 1]!, b: data[i + 2]! };
    };

    beforeAll(() => {
        dir = mkdtempSync(join(tmpdir(), 'a11-sample-still-'));
    });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it('AC-19: the moderation cap is 2048 px', () => {
        expect(MODERATION_SAMPLE_MAX_EDGE_PX).toBe(2048);
    });

    it('AC-19: returns a JPEG whose longest edge is capped at maxEdgePx, keeping the aspect ratio', async () => {
        const input = file(await sharp({
            create: { width: 3000, height: 1500, channels: 3, background: { r: 10, g: 120, b: 30 } },
        }).png().toBuffer(), 'png');

        const sample = await service.sampleStillFile(input, 2048);

        expect(isJpeg(sample)).toBe(true);
        const meta = await sharp(sample).metadata();
        expect(meta.format).toBe('jpeg');
        expect(meta.width).toBe(2048);
        expect(meta.height).toBe(1024);
    });

    it('AC-19: caps a portrait image on its height', async () => {
        const input = file(await sharp({
            create: { width: 600, height: 1200, channels: 3, background: { r: 10, g: 120, b: 30 } },
        }).png().toBuffer(), 'png');

        const meta = await sharp(await service.sampleStillFile(input, 300)).metadata();

        expect(meta.width).toBe(150);
        expect(meta.height).toBe(300);
    });

    it('AC-19: never enlarges a small image', async () => {
        const input = file(await sharp({
            create: { width: 100, height: 50, channels: 3, background: { r: 10, g: 120, b: 30 } },
        }).png().toBuffer(), 'png');

        const meta = await sharp(await service.sampleStillFile(input, 2048)).metadata();

        expect(meta.width).toBe(100);
        expect(meta.height).toBe(50);
    });

    it('AC-19: applies the EXIF orientation, so the sample is upright', async () => {
        // 400x200 landscape pixels, left half red and right half blue, tagged Orientation=6.
        const width = 400;
        const height = 200;
        const raw = Buffer.alloc(width * height * 3);
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const i = (y * width + x) * 3;
                raw[i] = x < width / 2 ? 255 : 0;
                raw[i + 2] = x < width / 2 ? 0 : 255;
            }
        }
        const input = file(await sharp(raw, { raw: { width, height, channels: 3 } })
            .jpeg({ quality: 95 })
            .withMetadata({ orientation: 6 })
            .toBuffer(), 'jpg');

        const sample = await service.sampleStillFile(input, 2048);

        const meta = await sharp(sample).metadata();
        expect(meta.width).toBe(200);
        expect(meta.height).toBe(400);
        // No orientation tag left to rotate it a second time.
        expect(meta.orientation ?? 1).toBe(1);
        const top = await pixelAt(sample, 100, 20);
        const bottom = await pixelAt(sample, 100, 380);
        expect(top.r).toBeGreaterThan(200);
        expect(top.b).toBeLessThan(60);
        expect(bottom.b).toBeGreaterThan(200);
        expect(bottom.r).toBeLessThan(60);
    });

    it('AC-19: flattens transparency onto white', async () => {
        const input = file(await sharp({
            create: { width: 40, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
        }).png().toBuffer(), 'png');

        const sample = await service.sampleStillFile(input, 2048);

        const meta = await sharp(sample).metadata();
        expect(meta.hasAlpha).toBe(false);
        const px = await pixelAt(sample, 20, 20);
        expect(px.r).toBeGreaterThan(245);
        expect(px.g).toBeGreaterThan(245);
        expect(px.b).toBeGreaterThan(245);
    });

    it('AC-19: samples only the first frame of an animated GIF', async () => {
        const frames = [
            { r: 255, g: 0, b: 0 },
            { r: 0, g: 0, b: 255 },
            { r: 0, g: 255, b: 0 },
        ];
        const strip = Buffer.concat(frames.map((c) => {
            const buf = Buffer.alloc(32 * 24 * 4);
            for (let i = 0; i < 32 * 24; i++) {
                buf[i * 4] = c.r;
                buf[i * 4 + 1] = c.g;
                buf[i * 4 + 2] = c.b;
                buf[i * 4 + 3] = 255;
            }
            return buf;
        }));
        const gif = await sharp(strip, { raw: { width: 32, height: 24 * frames.length, channels: 4, pageHeight: 24 } })
            .gif({ loop: 0, delay: frames.map(() => 100) })
            .toBuffer();
        expect((await sharp(gif, { animated: true }).metadata()).pages).toBe(3);

        const sample = await service.sampleStillFile(file(gif, 'gif'), 2048);

        const meta = await sharp(sample).metadata();
        expect(meta.format).toBe('jpeg');
        expect(meta.width).toBe(32);
        expect(meta.height).toBe(24);
        const px = await pixelAt(sample, 16, 12);
        expect(px.r).toBeGreaterThan(200);
        expect(px.b).toBeLessThan(60);
    });

    describe('pixel limit', () => {
        /**
         * A PNG whose header declares 20000x20000 (400 MP, over sharp's default 268 MP limit).
         * Sharp checks the limit on the header, before decoding, so the image data can be tiny.
         */
        const oversizedPng = () => {
            const chunk = (type: string, data: Buffer) => {
                const length = Buffer.alloc(4);
                length.writeUInt32BE(data.length);
                const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
                const crc = Buffer.alloc(4);
                crc.writeUInt32BE(crc32(body) >>> 0);
                return Buffer.concat([length, body, crc]);
            };
            const ihdr = Buffer.alloc(13);
            ihdr.writeUInt32BE(20_000, 0);
            ihdr.writeUInt32BE(20_000, 4);
            ihdr[8] = 8; // bit depth
            ihdr[9] = 0; // greyscale
            return Buffer.concat([
                Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
                chunk('IHDR', ihdr),
                chunk('IDAT', deflateSync(Buffer.alloc(1))),
                chunk('IEND', Buffer.alloc(0)),
            ]);
        };

        it('AC-19: an oversized input fails with the same permanent error as optimizeImageToWebpFile', async () => {
            const input = file(oversizedPng(), 'png');

            const webpError = await service
                .optimizeImageToWebpFile(input, join(dir, 'out.webp'), 200 * 1024, 80)
                .then(() => null, (error: unknown) => error);
            const sampleError = await service
                .sampleStillFile(input, 2048)
                .then(() => null, (error: unknown) => error);

            expect(webpError).toBeInstanceOf(Error);
            expect(sampleError).toBeInstanceOf(Error);
            expect((sampleError as Error).message).toContain('Input image exceeds pixel limit');
            expect((sampleError as Error).message).toBe((webpError as Error).message);
            expect(isPermanentMediaError(sampleError)).toBe(true);
        });
    });
});
