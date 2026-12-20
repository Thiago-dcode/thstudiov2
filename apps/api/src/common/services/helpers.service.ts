import { HttpException, Inject, Injectable } from '@nestjs/common';
import { stat } from 'node:fs/promises';
import { RequestService } from './request.service';
import { Cache, CACHE_MANAGER } from '@nestjs/cache-manager';
import { ENUMS, EnumType } from '@repo/common-lib/constants/enums';
import { addMonths, addYears } from 'date-fns';
import { StorageService } from '@repo/backend-lib/services/storage-service';
import { s3StorageConfig } from '@repo/backend-lib/config/storage';
import { CompressService, type ImageFileOutput } from '@repo/media-compute/services/compress-service';

/**
 * `cacheRemember` misses currently being filled, by cache key. Module-level so it is shared across
 * requests even if `Helpers` is instantiated per request.
 */
const pendingCacheFills = new Map<string, Promise<string | undefined>>();

@Injectable()
export class Helpers {
  constructor(
    private readonly requestService: RequestService,
    private readonly storageService: StorageService,
    private readonly compressService: CompressService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
  ) { }

  public async cacheRemember<T>(
    key: string,
    /**
     * Value producer. Prefer a factory `() => Promise<T>` so the work only runs on a cache MISS;
     * an already-started `Promise<T>` is still accepted (legacy callers) but runs even on a hit.
     */
    toRemember: Promise<T> | (() => Promise<T> | T),
    options: {
      append_language?: boolean;
      ttl: number;
    } = {
        append_language: false,
        ttl: 1000 * 60 * 60 * 24,
      },
  ): Promise<T> {
    let _key = key;
    if (options?.append_language) {
      _key += `-${this.requestService.language}`;
    }
    const cached = await this.cacheManager.get(_key);
    if (cached) {
      return JSON.parse(cached as string);
    }
    // When a hot key expires, every concurrent request misses at once. Without this they each ran
    // the producer — each holding a database connection — which exhausted the pool on the dev box.
    let pending = pendingCacheFills.get(_key);
    if (!pending) {
      pending = (async () => {
        const result = await (typeof toRemember === 'function'
          ? (toRemember as () => Promise<T> | T)()
          : toRemember);
        const serialized = JSON.stringify(result);
        await this.cacheManager.set(_key, serialized, options.ttl);
        return serialized;
      })().finally(() => pendingCacheFills.delete(_key));
      pendingCacheFills.set(_key, pending);
    }
    // Each caller parses its own copy, as on a hit, so no two requests share a mutable object.
    const serialized = await pending;
    return serialized === undefined ? (undefined as T) : JSON.parse(serialized);
  }

  public async deleteCached(
    key: string,
    options?: {
      appended_language?: boolean;
    },
  ) {
    if (!options?.appended_language) {
      await this.cacheManager.del(key);
    } else {
      await Promise.all(
        ENUMS.LANGUAGE_CODE.map((lan) =>
          this.cacheManager.del(`${key}-${lan}`),
        ),
      );
    }
  }
  /** A JSON value stored with `setCached`, or `undefined` when missing or expired. */
  public async getCached<T>(key: string): Promise<T | undefined> {
    const cached = await this.cacheManager.get<string>(key);
    return cached ? (JSON.parse(cached) as T) : undefined;
  }

  /** Stores `value` as JSON for `ttl` ms, exactly under `key` (no language suffix). */
  public async setCached(key: string, value: unknown, ttl: number): Promise<void> {
    await this.cacheManager.set(key, JSON.stringify(value), ttl);
  }

  public async deleteManyCached(keys: string[]) {
    await Promise.all(keys.map((key) => this.cacheManager.del(key)));
  }

  /** Clears cached signed URL for a storage path without deleting the file. */
  public async invalidateAssetCache(path?: string | null): Promise<void> {
    if (!path) return;
    await this.cacheManager.del(path);
  }

  public getNextBillingDate(billingType: EnumType<'BILLING_TYPE'>) {
    const now = new Date();
    switch (billingType) {
      case 'LIFETIME':
        return addYears(now, 10);
      case 'YEARLY':
        return addYears(now, 1);
      case 'QUARTERLY':
        return addMonths(now, 3);
      case 'MONTHLY':
        return addMonths(now, 1);
    }
  }

  public async deleteAsset(path?: string) {
    if (!path) return;
    return await Promise.all([this.storageService.delete(path), this.cacheManager.del(path)]);
  }

  public async moveAsset(from: string, to: string): Promise<void> {
    const moved = await this.storageService.move(from, to);
    if (!moved) {
      throw new HttpException(
        `An error ocurred moving asset: <<${from}>> → <<${to}>>`,
        500,
      );
    }
    // Only invalidate the old key once the move is confirmed.
    await this.cacheManager.del(from);
  }
  /**
   * @param config.expireIn - Custom signed-URL expiration in **seconds**. Falls back to `s3StorageConfig.signedUrlExpiration`.
   */
  public async getAsset(path?: string, config?: { expireIn?: number }) {
    if (!path) return '';
    const expireIn = config?.expireIn ?? s3StorageConfig.signedUrlExpiration;

    let asset = (await this.cacheManager.get(path)) as string;
    if (!asset) {
      asset = await this.storageService.getUrl(path, { expireIn });
      await this.cacheManager.set(
        path,
        asset,
        expireIn * 950, //Substract 5% to avoid possible s3 404
      );
    }
    return asset;
  }
  /** Re-encodes an image to WebP under `targetSizeMb`. Throws when the bytes are not an image. */
  public async optimizeImage({
    asset,
    targetSizeMb,
    targetQuality,
  }: {
    /** A multer upload, or raw bytes. */
    asset: Express.Multer.File | Buffer;
    targetSizeMb: number;
    targetQuality?: number;
  }): Promise<Buffer> {
    const targetSize = (targetSizeMb > 0 ? targetSizeMb : 1) * 1024 * 1024;
    const assetSize = Buffer.isBuffer(asset) ? asset.length : asset.size;
    const resultCompress = await this.compressService.optimizeImageToWebp(
      asset,
      assetSize > targetSize ? targetSize : assetSize,
      targetQuality ?? 90,
    );
    return resultCompress.buffer;
  }

  public async setAsset({
    asset,
    targetSizeMb,
    path,
    targetQuality,
  }: {
    /** A multer upload, or raw bytes. */
    asset: Express.Multer.File | Buffer;
    path: string;
    targetSizeMb: number;
    targetQuality?: number;
  }) {
    const optimized = await this.optimizeImage({ asset, targetSizeMb, targetQuality });
    return await this.writeAsset(optimized, path);
  }

  /**
   * File version of {@link optimizeImage}: the image is never held whole in memory. Throws when
   * the file is not an image.
   */
  public async optimizeImageFile({
    inputPath,
    outputPath,
    targetSizeMb,
    maxEdgePx,
  }: {
    inputPath: string;
    outputPath: string;
    targetSizeMb: number;
    /** Longest edge kept; defaults to the compress service's full-media cap. */
    maxEdgePx?: number;
  }): Promise<ImageFileOutput> {
    const targetSize = (targetSizeMb > 0 ? targetSizeMb : 1) * 1024 * 1024;
    const { size } = await stat(inputPath);
    return await this.compressService.optimizeImageToWebpFile(
      inputPath,
      outputPath,
      Math.min(size, targetSize),
      90,
      maxEdgePx,
    );
  }

  /** Streams an already-optimized file to `path`. */
  public async writeAssetFile(filePath: string, path: string) {
    await Promise.all([
      this.storageService.uploadFile(filePath, path),
      this.cacheManager.del(path),
    ]);
    return path;
  }

  /** Stores already-optimized bytes at `path`. */
  public async writeAsset(buffer: Buffer, path: string) {
    const [result] = await Promise.all([
      this.storageService.write(buffer, path),
      this.cacheManager.del(path),
    ]);
    if (!result) {
      throw new HttpException(
        `An error ocurred during asset storage: <<${path}>>`,
        500,
      );
    }
    return path;
  }

}
