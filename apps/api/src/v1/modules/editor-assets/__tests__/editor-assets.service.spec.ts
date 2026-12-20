import { BadRequestException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { API_ERRORS } from '@repo/common-lib/constants/api-errors';
import { EDITOR_IMAGE_MAX_BYTES } from '@repo/common-lib/constants/limits';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MediaModerationException } from 'src/common/exceptions/media-moderation-exception';
import {
  IMAGE_BYTES,
  NOT_IMAGE_BYTES,
  OTHER_USER,
  USER,
  buildEditorAssets,
  captureConsole,
  uuid,
} from './editor-assets.harness';

const PREFIX = `users/${USER.public_id}/journals/my-slug/assets`;
const KEY_PATTERN = new RegExp(
  `^users/${USER.public_id}/journals/my-slug/assets/my-slug-image-[0-9a-f]{8}\\.webp$`,
);

const confirmInput = (uploadId: string, overrides: Record<string, unknown> = {}) => ({
  user: USER,
  uploadId,
  pathPrefix: PREFIX,
  nameParts: ['my-slug'],
  logContext: { context_kind: 'journal', context_id: 12 },
  ...overrides,
});

/** No `editor_assets` row, no public object; the private upload is gone. */
const expectNoLeftovers = (h: ReturnType<typeof buildEditorAssets>, uploadId?: string) => {
  expect(h.db.editorAssets).toHaveLength(0);
  expect(h.db.journalAssets).toHaveLength(0);
  expect(h.publicStorage.objects.size).toBe(0);
  if (uploadId) {
    expect(h.privateStorage.objects.has(`uploads/${USER.public_id}/${uploadId}`)).toBe(false);
  }
};

describe('EditorAssetsService (tiptap-image-upload)', () => {
  beforeEach(() => {
    captureConsole();
  });
  afterEach(() => vi.restoreAllMocks());

  describe('createUploadUrl', () => {
    it('AC-1: issues a presigned private PUT bound to the size, under the caller prefix', async () => {
      const h = buildEditorAssets();
      const result = await h.service.createUploadUrl(USER.public_id, 1234);
      expect(result).toEqual({
        upload_url: expect.any(String),
        upload_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        expires_in: 900,
      });
      expect(h.privateStorage.getUploadUrl).toHaveBeenCalledWith(
        `uploads/${USER.public_id}/${result.upload_id}`,
        expect.objectContaining({ contentLength: 1234 }),
      );
    });
  });

  describe('confirm', () => {
    it('AC-3: a valid image becomes one approved editor_assets row and one public object', async () => {
      const h = buildEditorAssets();
      const uploadId = h.putUpload(IMAGE_BYTES);

      const { row, url } = await h.service.confirm(confirmInput(uploadId));

      expect(h.db.editorAssets).toHaveLength(1);
      const stored = h.db.editorAssets[0];
      expect(stored).toMatchObject({
        user_id: USER.id,
        type: 'image',
        mime_type: 'image/webp',
        width: 1600,
        height: 900,
      });
      expect(stored.path).toMatch(KEY_PATTERN);
      expect(row.public_id).toBe(stored.public_id);
      expect(h.publicStorage.objects.has(stored.path)).toBe(true);
      expect(h.privateStorage.objects.has(`uploads/${USER.public_id}/${uploadId}`)).toBe(false);
      expect(url).toBe(`https://cdn.example.com/${stored.path}`);
      // WebP re-encode with the long edge capped at 2400.
      expect(h.compress.optimizeImageToWebpFile).toHaveBeenCalledTimes(1);
      expect(h.compress.optimizeImageToWebpFile.mock.calls[0][4]).toBe(2400);
    });

    it('AC-3: the stored key is versioned per upload (never overwrites an earlier asset)', async () => {
      const h = buildEditorAssets();
      await h.service.confirm(confirmInput(h.putUpload(IMAGE_BYTES)));
      await h.service.confirm(confirmInput(h.putUpload(IMAGE_BYTES)));
      const [a, b] = h.db.editorAssets;
      expect(a.path).not.toBe(b.path);
      expect(h.publicStorage.objects.size).toBe(2);
    });

    it('AC-4: a real object over 10 MB returns 400 and leaves no row, no public object, no upload', async () => {
      const h = buildEditorAssets();
      const big = Buffer.concat([IMAGE_BYTES, Buffer.alloc(EDITOR_IMAGE_MAX_BYTES)]);
      const uploadId = h.putUpload(big);

      const error = await h.service.confirm(confirmInput(uploadId)).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe('File exceeds the allowed size limit');
      expectNoLeftovers(h, uploadId);
      expect(h.moderation.moderateContent).not.toHaveBeenCalled();
    });

    it('AC-4: exactly 10 MB is accepted', async () => {
      const h = buildEditorAssets();
      const exact = Buffer.concat([IMAGE_BYTES, Buffer.alloc(EDITOR_IMAGE_MAX_BYTES - IMAGE_BYTES.length)]);
      await h.service.confirm(confirmInput(h.putUpload(exact)));
      expect(h.db.editorAssets).toHaveLength(1);
    });

    it('AC-5: non-image bytes return 400 "Uploaded file is not a valid image" with no leftovers', async () => {
      const h = buildEditorAssets();
      const uploadId = h.putUpload(NOT_IMAGE_BYTES);

      const error = await h.service.confirm(confirmInput(uploadId)).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe('Uploaded file is not a valid image');
      expectNoLeftovers(h, uploadId);
      expect(h.moderation.moderateContent).not.toHaveBeenCalled();
    });

    it('AC-5: an unknown upload_id returns 400 "Upload could not be found" with no leftovers', async () => {
      const h = buildEditorAssets();
      const error = await h.service.confirm(confirmInput(uuid())).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe('Upload could not be found');
      expectNoLeftovers(h);
    });

    it('AC-6: a moderation rejection returns 403 CONTENT_MODERATION_NOT_ALLOWED with the reason and no leftovers', async () => {
      const h = buildEditorAssets();
      h.moderation.moderateContent.mockResolvedValueOnce({
        moderation: { is_allowed: false, reason: 'Nudity is not allowed' },
      });
      const uploadId = h.putUpload(IMAGE_BYTES);

      const error = await h.service.confirm(confirmInput(uploadId)).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(MediaModerationException);
      const ex = error as MediaModerationException;
      expect(ex.getStatus()).toBe(403);
      expect(JSON.stringify(ex.getResponse())).toContain(API_ERRORS.CONTENT_MODERATION_NOT_ALLOWED);
      expect(ex.message).toContain('Nudity is not allowed');
      expectNoLeftovers(h, uploadId);
    });

    it('AC-6: moderation sees inline WebP bytes (never a public URL) and gets the trace carrier', async () => {
      const h = buildEditorAssets();
      await h.service.confirm(confirmInput(h.putUpload(IMAGE_BYTES)));
      const [content, ctx, carrier] = h.moderation.moderateContent.mock.calls[0];
      expect(content.startsWith('data:image/webp;base64,')).toBe(true);
      expect(ctx).toEqual({ user_id: USER.id, moderated_for: 'editor_asset_journal_12' });
      expect(carrier).toEqual(expect.objectContaining({ service: 'api' }));
      // Nothing public existed while moderation ran: the store happens after.
      expect(h.publicStorage.uploadFile.mock.invocationCallOrder[0]).toBeGreaterThan(
        h.moderation.moderateContent.mock.invocationCallOrder[0],
      );
    });

    it('AC-6: a moderation provider failure propagates the provider error and leaves no row/object', async () => {
      const h = buildEditorAssets();
      const providerError = new Error('provider down');
      h.moderation.moderateContent.mockRejectedValueOnce(providerError);
      const uploadId = h.putUpload(IMAGE_BYTES);

      await expect(h.service.confirm(confirmInput(uploadId))).rejects.toBe(providerError);
      expectNoLeftovers(h, uploadId);
    });

    it("AC-7: another user's upload_id resolves under the caller's prefix and returns 400 not found", async () => {
      const h = buildEditorAssets();
      const foreignId = h.putUpload(IMAGE_BYTES, OTHER_USER.public_id);

      const error = await h.service.confirm(confirmInput(foreignId)).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe('Upload could not be found');
      expect(h.privateStorage.head).toHaveBeenCalledWith(`uploads/${USER.public_id}/${foreignId}`);
      // The other user's upload is untouched.
      expect(h.privateStorage.objects.has(`uploads/${OTHER_USER.public_id}/${foreignId}`)).toBe(true);
      expectNoLeftovers(h);
    });

    it('insert failure: the public object is deleted and the error propagates (no row, no object)', async () => {
      const h = buildEditorAssets();
      const dbError = new Error('db down');
      h.editorAssetsRepository.create.mockRejectedValueOnce(dbError);
      const uploadId = h.putUpload(IMAGE_BYTES);

      await expect(h.service.confirm(confirmInput(uploadId))).rejects.toBe(dbError);

      expect(h.publicStorage.uploadFile).toHaveBeenCalledTimes(1);
      const writtenPath = h.publicStorage.uploadFile.mock.calls[0][1];
      expect(h.publicStorage.delete).toHaveBeenCalledWith(writtenPath);
      expectNoLeftovers(h, uploadId);
    });

    it('insert failure: when the object cleanup also fails the original error still propagates', async () => {
      const h = buildEditorAssets();
      const dbError = new Error('db down');
      h.editorAssetsRepository.create.mockRejectedValueOnce(dbError);
      h.publicStorage.delete.mockResolvedValueOnce(false);

      await expect(h.service.confirm(confirmInput(h.putUpload(IMAGE_BYTES)))).rejects.toBe(dbError);
      expect(h.db.editorAssets).toHaveLength(0);
    });

    it('store failure: no row is inserted', async () => {
      const h = buildEditorAssets();
      h.publicStorage.uploadFile.mockRejectedValueOnce(new Error('s3 down'));
      await expect(h.service.confirm(confirmInput(h.putUpload(IMAGE_BYTES)))).rejects.toThrow('s3 down');
      expect(h.db.editorAssets).toHaveLength(0);
      expect(h.editorAssetsRepository.create).not.toHaveBeenCalled();
    });

    it('AC-5: enqueues generate-editor-asset-alt-text right after inserting the editor_assets row with trace carrier', async () => {
      const h = buildEditorAssets();
      const uploadId = h.putUpload(IMAGE_BYTES);

      const { row } = await h.service.confirm(confirmInput(uploadId));

      expect(h.enqueueAltTextJob).toHaveBeenCalledTimes(1);
      expect(h.enqueueAltTextJob).toHaveBeenCalledWith(
        { editor_asset_id: row.id, user_id: USER.id },
        expect.objectContaining({ service: 'api' }),
      );
      expect(h.enqueueAltTextJob.mock.invocationCallOrder[0]).toBeGreaterThan(
        h.editorAssetsRepository.create.mock.invocationCallOrder[0],
      );
    });

    it('AC-5: if enqueueing the alt-text job throws, confirm still succeeds and returns { row, url }', async () => {
      const h = buildEditorAssets();
      const redisErr = new Error('redis unavailable');
      redisErr.name = 'RedisConnectionError';
      h.enqueueAltTextJob.mockRejectedValueOnce(redisErr);
      const uploadId = h.putUpload(IMAGE_BYTES);

      const { row, url } = await h.service.confirm(confirmInput(uploadId));

      expect(h.db.editorAssets).toHaveLength(1);
      expect(row.id).toBe(h.db.editorAssets[0].id);
      expect(url).toBe(`https://cdn.example.com/${h.db.editorAssets[0].path}`);
      expect(h.publicStorage.objects.has(h.db.editorAssets[0].path)).toBe(true);
    });
  });

  describe('AC-15: pathPrefix guard and module independence', () => {
    it.each([
      ['another user prefix', `users/${OTHER_USER.public_id}/journals/x/assets`],
      ['no users prefix', 'journals/x/assets'],
      ['public root', 'assets'],
      ['prefix without the trailing slash boundary', `users/${USER.public_id}-evil/journals/x`],
      ['path traversal', `users/${USER.public_id}/../${OTHER_USER.public_id}/journals/x`],
    ])('AC-15: confirm throws for %s and touches no storage', async (_label, pathPrefix) => {
      const h = buildEditorAssets();
      const uploadId = h.putUpload(IMAGE_BYTES);

      await expect(h.service.confirm(confirmInput(uploadId, { pathPrefix }))).rejects.toThrow();

      expect(h.privateStorage.head).not.toHaveBeenCalled();
      expect(h.publicStorage.uploadFile).not.toHaveBeenCalled();
      expect(h.db.editorAssets).toHaveLength(0);
      // The upload was not consumed.
      expect(h.privateStorage.objects.has(`uploads/${USER.public_id}/${uploadId}`)).toBe(true);
    });

    it('AC-15: no file of the editor-assets module imports journals or journal-assets', () => {
      const root = join(__dirname, '..');
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          if (name === '__tests__') continue;
          const full = join(dir, name);
          if (statSync(full).isDirectory()) walk(full);
          else if (name.endsWith('.ts')) files.push(full);
        }
      };
      walk(root);
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const imports = readFileSync(file, 'utf8')
          .split(/\r?\n/)
          .filter((line) => /\bfrom\s+['"]|import\s*\(|require\(/.test(line));
        for (const line of imports) {
          expect(line, `${file}: ${line}`).not.toMatch(/journals?[-/']|journal-assets/);
        }
      }
    });
  });

  describe('remove (owner-scoped)', () => {
    const seed = async (h: ReturnType<typeof buildEditorAssets>) => {
      const { row } = await h.service.confirm(confirmInput(h.putUpload(IMAGE_BYTES)));
      const stored = h.db.editorAssets[0];
      h.db.journalAssets.push({ id: 999, journal_id: 12, editor_asset_id: stored.id });
      return { row, stored };
    };

    it('AC-8: the owner deletes the object, then the row; the pivot row cascades', async () => {
      const h = buildEditorAssets();
      const { row, stored } = await seed(h);

      await expect(h.service.remove(USER.id, row.public_id)).resolves.toEqual({ deleted: true });

      expect(h.publicStorage.objects.has(stored.path)).toBe(false);
      expect(h.db.editorAssets).toHaveLength(0);
      expect(h.db.journalAssets).toHaveLength(0);
      expect(h.publicStorage.delete.mock.invocationCallOrder[0]).toBeLessThan(
        h.editorAssetsRepository.deleteByIds.mock.invocationCallOrder[0],
      );
    });

    it("AC-8: another user's asset returns 404 Image not found and deletes nothing", async () => {
      const h = buildEditorAssets();
      const { row, stored } = await seed(h);

      const error = await h.service.remove(OTHER_USER.id, row.public_id).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).message).toBe('Image not found');
      expect(h.publicStorage.objects.has(stored.path)).toBe(true);
      expect(h.db.editorAssets).toHaveLength(1);
    });

    it('AC-8: an unknown asset returns 404 Image not found', async () => {
      const h = buildEditorAssets();
      await expect(h.service.remove(USER.id, uuid())).rejects.toBeInstanceOf(NotFoundException);
    });

    it('AC-8: a storage failure keeps the row and returns 500', async () => {
      const h = buildEditorAssets();
      const { row } = await seed(h);
      h.publicStorage.delete.mockResolvedValueOnce(false);

      await expect(h.service.remove(USER.id, row.public_id)).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
      expect(h.db.editorAssets).toHaveLength(1);
      expect(h.db.journalAssets).toHaveLength(1);
      expect(h.editorAssetsRepository.deleteByIds).not.toHaveBeenCalled();
    });
  });

  describe('best-effort helpers', () => {
    it('deleteStoredObjects returns failures instead of throwing', async () => {
      const h = buildEditorAssets();
      h.publicStorage.delete.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('boom'));
      const result = await h.service.deleteStoredObjects(['a.webp', 'b.webp']);
      expect(result.removed).toBe(1);
      expect(result.failures).toEqual([{ path: 'b.webp', error_name: 'Error' }]);
    });
  });
});
