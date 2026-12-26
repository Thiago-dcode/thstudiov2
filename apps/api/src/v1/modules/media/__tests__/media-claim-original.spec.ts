/**
 * Plan `private-originals-until-moderated`, API side: the claim (AC-1 to AC-5, AC-25) and the
 * cleanup paths (AC-20, AC-21).
 *
 * Both buckets are in-memory fakes (the S3 boundary). `TempUploadService` is the real one, so the
 * keys asserted here are the keys it actually builds.
 */
type Obj = { size: number };

const mockQueue = {
  createOrUpdateUserNotificationJob: vi.fn(),
  createProcessMediaJob: vi.fn(),
  createComputeUserMetricsJob: vi.fn(),
};
vi.mock('@repo/messaging/job-dispatcher', () => ({
  JobDispatcher: {
    createOrUpdateUserNotificationJob: (...args: unknown[]) => mockQueue.createOrUpdateUserNotificationJob(...args),
    createProcessMediaJob: (...args: unknown[]) => mockQueue.createProcessMediaJob(...args),
    createComputeUserMetricsJob: (...args: unknown[]) => mockQueue.createComputeUserMetricsJob(...args),
  },
}));

/** One shared call log across both buckets, so order and "which bucket" are both checkable. */
const ops: { store: 'private' | 'public'; op: string; key: string }[] = [];
const makeBucket = (store: 'private' | 'public') => {
  const objects = new Map<string, Obj>();
  const bucket = {
    objects,
    head: vi.fn(async (key: string) => objects.get(key) ?? null),
    promoteFrom: vi.fn(async (from: { objects: Map<string, Obj> }, fromKey: string, toKey: string) => {
      ops.push({ store, op: 'promoteFrom', key: `${fromKey} -> ${toKey}` });
      const object = from.objects.get(fromKey);
      if (!object) return false;
      objects.set(toKey, { ...object });
      from.objects.delete(fromKey);
      return true;
    }),
    write: vi.fn(async (_data: unknown, key: string) => {
      ops.push({ store, op: 'write', key });
      objects.set(key, { size: 1 });
      return true;
    }),
    uploadFile: vi.fn(async (_path: string, key: string) => {
      ops.push({ store, op: 'uploadFile', key });
      objects.set(key, { size: 1 });
    }),
    delete: vi.fn(async (key: string) => {
      ops.push({ store, op: 'delete', key });
      objects.delete(key);
      return true;
    }),
    deleteDirectory: vi.fn(async (prefix: string) => {
      ops.push({ store, op: 'deleteDirectory', key: prefix });
      for (const key of [...objects.keys()]) if (key.startsWith(prefix)) objects.delete(key);
      return true;
    }),
    getUrl: vi.fn(async (key: string) => `https://${store}.test/${key}?X-Amz-Signature=sig`),
    getUploadUrl: vi.fn(),
    getBuffer: vi.fn(),
  };
  return bucket;
};
// Rebuilt per test (see beforeEach), so no implementation leaks from one test to the next.
let privateBucket = makeBucket('private');
let publicBucket = makeBucket('public');

vi.mock('@repo/backend-lib/config/storage', async () => ({
  ...(await vi.importActual<any>('@repo/backend-lib/config/storage')),
  s3PrivateStorageConfig: () => ({ driver: 's3', bucket: 'private-bucket' }),
}));
vi.mock('@repo/backend-lib/services/storage-service', async () => {
  const actual = await vi.importActual<any>('@repo/backend-lib/services/storage-service');
  Object.assign(actual.FactoryStorageService, { create: () => privateBucket });
  return actual;
});

import { StorageService } from '@repo/backend-lib/services/storage-service';
import { MediaHelper } from '@repo/common-lib/utils/media';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { TempUploadService } from 'src/common/services/temp-upload.service';
import { MediaService } from '../media.service';

const U = '0b8d5d0e-3c0f-4a43-9b62-7f3f0a6a1c11';
const M = '5f0c1a7e-9d0b-4c58-8a3e-2b1f6d4e9a22';
const UPLOAD = '7a2e4c1d-6b3f-4e8a-9c5d-1f0e2d3c4b33';
const UPLOAD_KEY = `uploads/${U}/${UPLOAD}`;
const ORIGINAL_KEY = `originals/${U}/${M}/${UPLOAD}`;

type Line = { level: string; text: string; entry: Record<string, unknown> };
let output: Line[] = [];
const captureConsole = () => {
  output = [];
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      const text = args.map(String).join(' ');
      let entry: Record<string, unknown> = {};
      try {
        entry = JSON.parse(text);
      } catch {
        // kept for the leak checks
      }
      output.push({ level: String(entry.level ?? ''), text, entry });
    });
  }
};
const findDeep = (value: unknown, key: string): unknown => {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (key in record) return record[key];
  for (const child of Object.values(record)) {
    const found = findDeep(child, key);
    if (found !== undefined) return found;
  }
  return undefined;
};
const linesWith = (message: string) => output.filter((line) => line.text.includes(message));

const repository = {
  updateById: vi.fn(),
  getAll: vi.fn(),
  incrementDeleteTries: vi.fn(),
  deleteTombstoneById: vi.fn(),
  deleteIfStaleProcessing: vi.fn(),
  hasLiveMedia: vi.fn(),
};
const helpers = { getAsset: vi.fn(), deleteCached: vi.fn() };
const userService = { getPublicId: vi.fn() };
const events = { emit: vi.fn() };

const build = () => {
  const tempUploads = new TempUploadService();
  const service = new MediaService(
    repository as never,
    userService as never,
    consoleRequestService(),
    publicBucket as unknown as StorageService,
    helpers as never,
    events as never,
    {} as never,
    tempUploads,
  );
  return { service, tempUploads };
};

const placeholder = (media_type: 'IMAGE' | 'GIF' | 'VIDEO' = 'IMAGE') => ({
  id: 5,
  user_id: 2,
  public_id: M,
  media_type,
  status: 'UPLOADING',
  url: null,
  extension: null,
  completed_at: null,
});

const claim = (
  service: MediaService,
  {
    media_type = 'IMAGE',
    contentType = 'image/jpeg',
    originalName = 'My Photo.JPG',
    generate_metadata = true,
  }: { media_type?: 'IMAGE' | 'GIF' | 'VIDEO'; contentType?: string; originalName?: string; generate_metadata?: boolean } = {},
) =>
  (service as any).writeOriginalAndEnqueue({
    media: placeholder(media_type),
    uploadId: UPLOAD,
    originalName,
    contentType,
    userPublicId: U,
    generate_metadata,
  }) as Promise<void>;

const failedUpdate = () =>
  repository.updateById.mock.calls.find(([, data]) => data.status === 'FAILED')?.[1];

beforeEach(() => {
  vi.restoreAllMocks();
  ops.length = 0;
  privateBucket = makeBucket('private');
  publicBucket = makeBucket('public');
  for (const fn of Object.values(mockQueue)) fn.mockReset().mockResolvedValue(undefined);
  for (const fn of Object.values(repository)) fn.mockReset();
  repository.updateById.mockImplementation(async (id: number, data: Record<string, unknown>) => ({
    ...placeholder(),
    id,
    ...data,
  }));
  helpers.getAsset.mockReset().mockImplementation(async (key: string) => `https://cdn.test/${key}`);
  helpers.deleteCached.mockReset().mockResolvedValue(undefined);
  userService.getPublicId.mockReset();
  events.emit.mockReset();
  captureConsole();
});

describe('MediaService.writeOriginalAndEnqueue: claim into private originals/', () => {
  it('AC-1: a successful claim leaves only originals/{u}/{m}/{uploadId} in the private bucket and nothing in the public one', async () => {
    privateBucket.objects.set(UPLOAD_KEY, { size: 1000 });
    const { service } = build();

    await claim(service);

    expect([...privateBucket.objects.keys()]).toEqual([ORIGINAL_KEY]);
    expect(privateBucket.objects.has(UPLOAD_KEY)).toBe(false);
    expect(publicBucket.objects.size).toBe(0);
    expect(ops.filter((op) => op.store === 'public')).toEqual([]);
    expect(privateBucket.promoteFrom).toHaveBeenCalledWith(privateBucket, UPLOAD_KEY, ORIGINAL_KEY);
    // The row: extension set, url never written (stays NULL), status untouched (UPLOADING).
    expect(repository.updateById).toHaveBeenCalledTimes(1);
    expect(repository.updateById).toHaveBeenCalledWith(5, { extension: 'webp' });
    expect(failedUpdate()).toBeUndefined();
  });

  it('AC-2: the process-media payload names the original and the public media_path', async () => {
    privateBucket.objects.set(UPLOAD_KEY, { size: 1000 });
    const { service } = build();

    await claim(service);

    expect(mockQueue.createProcessMediaJob).toHaveBeenCalledTimes(1);
    const [payload] = mockQueue.createProcessMediaJob.mock.calls[0]!;
    const filename = MediaHelper.storageFilename('My Photo', M);
    expect(payload).toEqual({
      media: expect.objectContaining({ id: 5, public_id: M, extension: 'webp', url: null, status: 'UPLOADING' }),
      generate_metadata: true,
      source: {
        original_key: ORIGINAL_KEY,
        media_path: `users/${U}/media/${M}/${filename}.webp`,
      },
    });
    expect(Object.keys(payload as Record<string, unknown>).sort()).toEqual(['generate_metadata', 'media', 'source']);
  });

  it.each([
    ['VIDEO', 'video/mp4', 'clip.mov', 'mp4'],
    ['GIF', 'image/gif', 'anim.gif', 'gif'],
  ] as const)('AC-2: a %s gets media_path ending in .%s, and no .source. key is computed or written', async (type, contentType, name, ext) => {
    privateBucket.objects.set(UPLOAD_KEY, { size: 1000 });
    const { service } = build();

    await claim(service, { media_type: type, contentType, originalName: name });

    const [payload] = mockQueue.createProcessMediaJob.mock.calls[0]!;
    expect(payload.source.original_key).toBe(ORIGINAL_KEY);
    expect(payload.source.media_path).toMatch(new RegExp(`^users/${U}/media/${M}/[^/]+\\.${ext}$`));
    expect(JSON.stringify(payload)).not.toContain('.source.');
    expect(JSON.stringify(ops)).not.toContain('.source.');
    expect(publicBucket.objects.size).toBe(0);
    expect(repository.updateById).toHaveBeenCalledWith(5, { extension: ext });
  });

  describe('AC-3: failure branches', () => {
    it('AC-3: a failed promote marks FAILED "Storage write could not complete" and deletes the originals/ key, not the upload', async () => {
      privateBucket.objects.set(UPLOAD_KEY, { size: 1000 });
      privateBucket.promoteFrom.mockResolvedValueOnce(false as never);
      const { service } = build();

      await claim(service);

      expect(failedUpdate()).toMatchObject({ status: 'FAILED', failed_reason: 'Storage write could not complete', completed_at: null });
      expect(privateBucket.delete).toHaveBeenCalledWith(ORIGINAL_KEY);
      expect(privateBucket.delete).not.toHaveBeenCalledWith(UPLOAD_KEY);
      expect(mockQueue.createProcessMediaJob).not.toHaveBeenCalled();
      expect(publicBucket.objects.size).toBe(0);
    });

    it('AC-3: a failed promote still marks FAILED and notifies when the originals/ delete throws', async () => {
      privateBucket.objects.set(UPLOAD_KEY, { size: 1000 });
      privateBucket.promoteFrom.mockResolvedValueOnce(false as never);
      privateBucket.delete.mockRejectedValueOnce(new Error('S3 down') as never);
      const { service } = build();

      await expect(claim(service)).resolves.toBeUndefined();

      expect(failedUpdate()).toMatchObject({ failed_reason: 'Storage write could not complete' });
      expect(mockQueue.createOrUpdateUserNotificationJob).toHaveBeenCalled();
    });

    it.each([
      ['the row update', () => repository.updateById.mockRejectedValueOnce(new Error('db down'))],
      ['the notification', () => mockQueue.createOrUpdateUserNotificationJob.mockRejectedValueOnce(new Error('redis down'))],
      ['the enqueue', () => mockQueue.createProcessMediaJob.mockRejectedValueOnce(new Error('redis down'))],
    ])('AC-3: when %s throws after a successful promote, the row is FAILED and both the originals/ and uploads/ keys are deleted', async (_label, arrange) => {
      privateBucket.objects.set(UPLOAD_KEY, { size: 1000 });
      arrange();
      const { service } = build();

      await expect(claim(service)).resolves.toBeUndefined();

      expect(failedUpdate()).toMatchObject({ status: 'FAILED', failed_reason: 'Something went wrong during creation' });
      expect(privateBucket.delete).toHaveBeenCalledWith(ORIGINAL_KEY);
      expect(privateBucket.delete).toHaveBeenCalledWith(UPLOAD_KEY);
      expect(privateBucket.objects.size).toBe(0);
      expect(publicBucket.objects.size).toBe(0);
    });

    it('AC-3: one failing delete does not keep the other from running', async () => {
      privateBucket.objects.set(UPLOAD_KEY, { size: 1000 });
      mockQueue.createProcessMediaJob.mockRejectedValueOnce(new Error('redis down'));
      privateBucket.delete.mockImplementation(async (key: string) => {
        ops.push({ store: 'private', op: 'delete', key });
        if (key.startsWith('uploads/')) throw new Error('S3 down');
        privateBucket.objects.delete(key);
        return true;
      });
      const { service } = build();

      await claim(service);

      expect(privateBucket.delete).toHaveBeenCalledWith(ORIGINAL_KEY);
      expect(privateBucket.objects.has(ORIGINAL_KEY)).toBe(false);
      expect(mockQueue.createOrUpdateUserNotificationJob).toHaveBeenCalled();
    });
  });

  describe('AC-4: pre-claim checks are unchanged', () => {
    it('AC-4: a missing upload fails with "Upload could not be found" and claims nothing', async () => {
      const { service } = build();

      await claim(service);

      expect(failedUpdate()).toMatchObject({ failed_reason: 'Upload could not be found' });
      expect(privateBucket.promoteFrom).not.toHaveBeenCalled();
      expect(privateBucket.delete).not.toHaveBeenCalled();
      expect(mockQueue.createProcessMediaJob).not.toHaveBeenCalled();
    });

    it('AC-4: an empty upload fails with "Uploaded file is empty" and the upload is deleted', async () => {
      privateBucket.objects.set(UPLOAD_KEY, { size: 0 });
      const { service } = build();

      await claim(service);

      expect(failedUpdate()).toMatchObject({ failed_reason: 'Uploaded file is empty' });
      expect(privateBucket.promoteFrom).not.toHaveBeenCalled();
      expect(privateBucket.delete).toHaveBeenCalledWith(UPLOAD_KEY);
      expect(mockQueue.createProcessMediaJob).not.toHaveBeenCalled();
    });

    it('AC-4: an upload over the per-type cap fails with "File exceeds the allowed size limit" and is deleted', async () => {
      const cap = MediaHelper.maxUploadBytes('image/jpeg')!;
      privateBucket.objects.set(UPLOAD_KEY, { size: cap + 1 });
      const { service } = build();

      await claim(service);

      expect(failedUpdate()).toMatchObject({ failed_reason: 'File exceeds the allowed size limit' });
      expect(privateBucket.promoteFrom).not.toHaveBeenCalled();
      expect(privateBucket.delete).toHaveBeenCalledWith(UPLOAD_KEY);
      expect(mockQueue.createProcessMediaJob).not.toHaveBeenCalled();
    });
  });

  describe('AC-5: no asset URL for an unprocessed upload', () => {
    it('AC-5: the CREATE_UPDATE_MEDIA notification and the enqueued row carry no URL', async () => {
      privateBucket.objects.set(UPLOAD_KEY, { size: 1000 });
      const { service } = build();

      await claim(service);

      const [notification] = mockQueue.createOrUpdateUserNotificationJob.mock.calls[0]!;
      expect(notification).toEqual({ type: 'CREATE_UPDATE_MEDIA', user_id: 2, entity_id: 5, read_at: null });
      const [payload] = mockQueue.createProcessMediaJob.mock.calls[0]!;
      expect(payload.media.url ?? null).toBeNull();
      expect(JSON.stringify(mockQueue.createOrUpdateUserNotificationJob.mock.calls)).not.toMatch(/https?:\/\//);
      expect(helpers.getAsset).not.toHaveBeenCalled();
      expect(privateBucket.getUrl).not.toHaveBeenCalled();
      expect(publicBucket.getUrl).not.toHaveBeenCalled();
    });

    it('AC-5: findAll issues no asset URL for UPLOADING or FAILED media with url NULL', async () => {
      repository.getAll.mockResolvedValue([
        { ...placeholder(), status: 'UPLOADING', url: null, thumbnail: null, previews: null, video_preview: null },
        { ...placeholder('VIDEO'), id: 6, status: 'FAILED', url: null, thumbnail: null, previews: null, video_preview: null },
      ]);
      const { service } = build();

      const result = await service.findAll({ user_id: 2 } as never);

      expect(result.map((media) => media.url ?? null)).toEqual([null, null]);
      expect(helpers.getAsset).not.toHaveBeenCalled();
      expect(JSON.stringify(result)).not.toMatch(/https?:\/\//);
    });
  });

  describe('AC-25: logging of a failed promote', () => {
    it('AC-25: one "Storage promote returned false" line at error with step, media_id, upload_id, and no URL or key', async () => {
      privateBucket.objects.set(UPLOAD_KEY, { size: 1000 });
      privateBucket.promoteFrom.mockResolvedValueOnce(false as never);
      const { service } = build();

      await claim(service);

      const lines = linesWith('Storage promote returned false');
      expect(lines).toHaveLength(1);
      const [line] = lines;
      expect(line!.level).toBe('ERROR');
      expect(findDeep(line!.entry, 'step')).toBe('claim-original');
      expect(findDeep(line!.entry, 'media_id')).toBe(5);
      expect(findDeep(line!.entry, 'upload_id')).toBe(UPLOAD);
      expect(findDeep(line!.entry, 'channel')).toBe('media');
      expect(findDeep(line!.entry, 'operation')).toBe('create');
      expect(line!.text).not.toMatch(/https?:\/\//);
      expect(line!.text).not.toContain('X-Amz-Signature');
      expect(line!.text).not.toContain('originals/');
      expect(line!.text).not.toContain('uploads/');
    });

    it('AC-25: the claim milestones carry no storage key or URL', async () => {
      privateBucket.objects.set(UPLOAD_KEY, { size: 1000 });
      const { service } = build();

      await claim(service);

      const claiming = linesWith('Claiming presigned upload into storage');
      const claimed = linesWith('Original claimed into private storage');
      const enqueued = linesWith('Enqueued process-media job');
      expect(claiming).toHaveLength(1);
      expect(claimed).toHaveLength(1);
      expect(enqueued).toHaveLength(1);
      expect(findDeep(claiming[0]!.entry, 'step')).toBe('claim-original');
      expect(findDeep(claimed[0]!.entry, 'step')).toBe('claim-original');
      expect(findDeep(enqueued[0]!.entry, 'source_store')).toBe('private');
      const text = [...claiming, ...claimed, ...enqueued].map((line) => line.text).join('\n');
      expect(text).not.toMatch(/https?:\/\//);
      expect(text).not.toContain('originals/');
      expect(text).not.toContain('uploads/');
      expect(text).not.toContain(`users/${U}`);
    });
  });
});

describe('MediaService cleanup paths delete private originals', () => {
  const candidate = {
    id: 9,
    user_id: 2,
    user_public_id: U,
    public_id: M,
    delete_tries: 0,
  };

  describe('AC-20: hardDeleteTombstone', () => {
    beforeEach(() => {
      repository.deleteTombstoneById.mockResolvedValue(true);
      repository.incrementDeleteTries.mockResolvedValue({ delete_tries: 1, threshold_reached: false });
      mockQueue.createComputeUserMetricsJob.mockResolvedValue(undefined);
    });

    it('AC-20: deletes the public directory and the private originals/{u}/{m}/ prefix, then the row', async () => {
      privateBucket.objects.set(`originals/${U}/${M}/${UPLOAD}`, { size: 1 });
      privateBucket.objects.set(`originals/${U}/${M}-other/${UPLOAD}`, { size: 1 });
      const { service } = build();

      await expect(service.hardDeleteTombstone(candidate as never)).resolves.toBe('deleted');

      expect(publicBucket.deleteDirectory).toHaveBeenCalledWith(`users/${U}/media/${M}`);
      expect(privateBucket.deleteDirectory).toHaveBeenCalledWith(`originals/${U}/${M}/`);
      expect(privateBucket.objects.has(`originals/${U}/${M}/${UPLOAD}`)).toBe(false);
      // The trailing slash keeps a sibling media id that starts the same out of the delete.
      expect(privateBucket.objects.has(`originals/${U}/${M}-other/${UPLOAD}`)).toBe(true);
      expect(repository.deleteTombstoneById).toHaveBeenCalledWith(9);
      const removed = linesWith('Media originals removed');
      expect(removed).toHaveLength(1);
      expect(findDeep(removed[0]!.entry, 'step')).toBe('originals-delete');
      expect(findDeep(removed[0]!.entry, 'operation')).toBe('media-delete-cleanup');
    });

    it.each([
      ['returns false', () => privateBucket.deleteDirectory.mockResolvedValueOnce(false as never), 'StorageDeleteReturnedFalse'],
      ['throws', () => privateBucket.deleteDirectory.mockRejectedValueOnce(Object.assign(new Error('AccessDenied originals/x'), { name: 'AccessDenied' }) as never), 'AccessDenied'],
    ])('AC-20: when the private delete %s the result is failed at step originals-delete and the row is kept', async (_label, arrange, errorName) => {
      arrange();
      const { service } = build();

      await expect(service.hardDeleteTombstone(candidate as never)).resolves.toBe('failed');

      expect(repository.incrementDeleteTries).toHaveBeenCalledWith(9);
      expect(repository.deleteTombstoneById).not.toHaveBeenCalled();
      const errors = linesWith('Media delete cleanup failed');
      expect(errors).toHaveLength(1);
      expect(errors[0]!.level).toBe('ERROR');
      expect(findDeep(errors[0]!.entry, 'step')).toBe('originals-delete');
      expect(findDeep(errors[0]!.entry, 'error_name')).toBe(errorName);
      expect(errors[0]!.text).not.toContain('originals/');
    });
  });

  describe('AC-21: deleteStaleProcessing', () => {
    beforeEach(() => {
      userService.getPublicId.mockResolvedValue({ public_id: U });
      repository.deleteIfStaleProcessing.mockResolvedValue({ id: 9, user_id: 2, content_hash: null });
      repository.hasLiveMedia.mockResolvedValue(false);
    });

    it('AC-21: deletes the private originals/{u}/{m}/ prefix along with the public folder', async () => {
      privateBucket.objects.set(ORIGINAL_KEY, { size: 1 });
      const { service } = build();

      await expect(service.deleteStaleProcessing({ id: 9, user_id: 2, public_id: M }, 24)).resolves.toBe(true);

      expect(publicBucket.deleteDirectory).toHaveBeenCalledWith(`users/${U}/media/${M}`);
      expect(privateBucket.deleteDirectory).toHaveBeenCalledWith(`originals/${U}/${M}/`);
      expect(privateBucket.objects.size).toBe(0);
    });

    it.each([
      ['returns false', () => privateBucket.deleteDirectory.mockResolvedValueOnce(false as never)],
      ['throws', () => privateBucket.deleteDirectory.mockRejectedValueOnce(new Error('S3 down') as never)],
    ])('AC-21: when the private delete %s, one error line is written and the row delete stands', async (_label, arrange) => {
      arrange();
      const { service } = build();

      await expect(service.deleteStaleProcessing({ id: 9, user_id: 2, public_id: M }, 24)).resolves.toBe(true);

      const lines = linesWith('Could not remove private originals for stale media');
      expect(lines).toHaveLength(1);
      expect(lines[0]!.level).toBe('ERROR');
      expect(findDeep(lines[0]!.entry, 'media_id')).toBe(9);
      expect(findDeep(lines[0]!.entry, 'user_id')).toBe(2);
      expect(lines[0]!.text).not.toContain('originals/');
      // The deletion is still announced.
      expect(mockQueue.createOrUpdateUserNotificationJob).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'DELETE_MEDIA', entity_id: 9 }),
        expect.anything(),
      );
    });
  });
});
