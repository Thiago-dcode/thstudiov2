import { BadRequestException } from '@nestjs/common';

const privateStorage = {
  getUploadUrl: vi.fn(),
  head: vi.fn(),
  downloadToFile: vi.fn(),
  delete: vi.fn(),
  deleteDirectory: vi.fn(),
  promoteFrom: vi.fn(),
};

vi.mock('@repo/backend-lib/config/storage', () => ({
  s3PrivateStorageConfig: () => ({ driver: 's3', bucket: 'private-bucket' }),
}));
vi.mock('@repo/backend-lib/services/storage-service', async () => {
  // Patch the real class so backend-lib's internal imports see the mock too.
  const actual = (await vi.importActual<any>('@repo/backend-lib/services/storage-service'));
  Object.assign(actual.FactoryStorageService, { create: () => privateStorage });
  return actual;
});
vi.mock('@repo/common-lib/utils/uuid', () => ({
  generateUUID: async () => '11111111-1111-4111-8111-111111111111',
}));

import { TempUploadService } from '../temp-upload.service';

const USER = '22222222-2222-4222-8222-222222222222';
const U1 = '33333333-3333-4333-8333-333333333333';
const MEDIA = '44444444-4444-4444-8444-444444444444';

describe('TempUploadService', () => {
  let service: TempUploadService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new TempUploadService();
  });

  it('signs the upload under the caller’s own uploads/ prefix in the private bucket', async () => {
    privateStorage.getUploadUrl.mockResolvedValue('https://signed');

    await expect(service.createUploadUrl(USER, 1234)).resolves.toEqual({
      upload_url: 'https://signed',
      upload_id: '11111111-1111-4111-8111-111111111111',
      expires_in: 900,
    });
    expect(privateStorage.getUploadUrl).toHaveBeenCalledWith(`uploads/${USER}/11111111-1111-4111-8111-111111111111`, {
      contentLength: 1234,
      expireIn: 900,
    });
  });

  describe('downloadToFile', () => {
    it('streams the upload to the file and deletes it', async () => {
      privateStorage.head.mockResolvedValue({ size: 3 });

      await service.downloadToFile(USER, U1, '/tmp/source', 10);
      expect(privateStorage.downloadToFile).toHaveBeenCalledWith(`uploads/${USER}/${U1}`, '/tmp/source');
      expect(privateStorage.delete).toHaveBeenCalledWith(`uploads/${USER}/${U1}`);
    });

    it.each([null, { size: 0 }])('rejects a missing or empty upload (%p)', async (head) => {
      privateStorage.head.mockResolvedValue(head);

      await expect(service.downloadToFile(USER, U1, '/tmp/source', 10)).rejects.toBeInstanceOf(BadRequestException);
      expect(privateStorage.downloadToFile).not.toHaveBeenCalled();
    });

    it('rejects and deletes an upload over the cap without reading it', async () => {
      privateStorage.head.mockResolvedValue({ size: 11 });

      await expect(service.downloadToFile(USER, U1, '/tmp/source', 10)).rejects.toBeInstanceOf(BadRequestException);
      expect(privateStorage.downloadToFile).not.toHaveBeenCalled();
      expect(privateStorage.delete).toHaveBeenCalledWith(`uploads/${USER}/${U1}`);
    });
  });

  it('claims the upload into the media’s originals/ prefix, in the private bucket', async () => {
    privateStorage.promoteFrom.mockResolvedValue(true);

    await expect(service.claimOriginal(USER, U1, MEDIA)).resolves.toBe(`originals/${USER}/${MEDIA}/${U1}`);
    expect(privateStorage.promoteFrom).toHaveBeenCalledWith(
      privateStorage,
      `uploads/${USER}/${U1}`,
      `originals/${USER}/${MEDIA}/${U1}`,
    );
  });

  it('returns null when the claim could not copy', async () => {
    privateStorage.promoteFrom.mockResolvedValue(false);

    await expect(service.claimOriginal(USER, U1, MEDIA)).resolves.toBeNull();
  });

  it.each(['', '../internal', 'not-a-uuid'])('refuses a key segment that is not a uuid (%p)', async (bad) => {
    await expect(service.downloadToFile(USER, bad, '/tmp/source', 10)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.deleteUser(bad)).rejects.toBeInstanceOf(BadRequestException);
    expect(privateStorage.head).not.toHaveBeenCalled();
    expect(privateStorage.deleteDirectory).not.toHaveBeenCalled();
  });

  it('deletes every pending upload of a user by its prefix', async () => {
    privateStorage.deleteDirectory.mockResolvedValue(true);

    await service.deleteUser(USER);
    expect(privateStorage.deleteDirectory).toHaveBeenCalledWith(`uploads/${USER}/`);
  });

  describe('private originals (plan private-originals-until-moderated)', () => {
    it('AC-23: builds the original key under originals/{user}/{media}/{upload}', () => {
      expect(service.originalKey(USER, MEDIA, U1)).toBe(`originals/${USER}/${MEDIA}/${U1}`);
    });

    it.each(['', '../internal', 'not-a-uuid', `${USER}/x`])('AC-23: every originals key builder refuses a non-uuid segment (%p)', async (bad) => {
      expect(() => service.originalKey(bad, MEDIA, U1)).toThrow(BadRequestException);
      expect(() => service.originalKey(USER, bad, U1)).toThrow(BadRequestException);
      expect(() => service.originalKey(USER, MEDIA, bad)).toThrow(BadRequestException);
      await expect(service.claimOriginal(bad, U1, MEDIA)).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.claimOriginal(USER, bad, MEDIA)).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.claimOriginal(USER, U1, bad)).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.deleteMediaOriginals(bad, MEDIA)).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.deleteMediaOriginals(USER, bad)).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.deleteUserOriginals(bad)).rejects.toBeInstanceOf(BadRequestException);
      expect(privateStorage.promoteFrom).not.toHaveBeenCalled();
      expect(privateStorage.deleteDirectory).not.toHaveBeenCalled();
    });

    it('AC-23: deletes one media’s originals by its prefix, with a trailing slash', async () => {
      privateStorage.deleteDirectory.mockResolvedValue(true);

      await expect(service.deleteMediaOriginals(USER, MEDIA)).resolves.toBe(true);
      expect(privateStorage.deleteDirectory).toHaveBeenCalledWith(`originals/${USER}/${MEDIA}/`);
    });

    it('AC-23: deletes every original of a user by its prefix, with a trailing slash', async () => {
      privateStorage.deleteDirectory.mockResolvedValue(true);

      await expect(service.deleteUserOriginals(USER)).resolves.toBe(true);
      expect(privateStorage.deleteDirectory).toHaveBeenCalledWith(`originals/${USER}/`);
    });

    it('AC-23: passes a failed prefix delete back to the caller', async () => {
      privateStorage.deleteDirectory.mockResolvedValue(false);

      await expect(service.deleteMediaOriginals(USER, MEDIA)).resolves.toBe(false);
      await expect(service.deleteUserOriginals(USER)).resolves.toBe(false);
    });

    it('deviation: deleteOriginal deletes a key under originals/', async () => {
      privateStorage.delete.mockResolvedValue(true);

      await expect(service.deleteOriginal(`originals/${USER}/${MEDIA}/${U1}`)).resolves.toBe(true);
      expect(privateStorage.delete).toHaveBeenCalledWith(`originals/${USER}/${MEDIA}/${U1}`);
    });

    it.each([
      `uploads/${USER}/${U1}`,
      'internal/backups/db.sql.gz',
      `originalsX/${USER}`,
      'originals',
      '',
    ])('deviation: deleteOriginal refuses a key outside originals/ (%p)', async (key) => {
      await expect(service.deleteOriginal(key)).rejects.toBeInstanceOf(BadRequestException);
      expect(privateStorage.delete).not.toHaveBeenCalled();
    });
  });
});
