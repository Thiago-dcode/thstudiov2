import {
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JOURNAL_ASSET_MAX_PER_JOURNAL } from '@repo/common-lib/constants/limits';
import {
  OTHER_USER,
  USER,
  captureConsole,
  find,
  uuid,
  type Line,
} from '../../editor-assets/__tests__/editor-assets.harness';
import {
  FOREIGN_JOURNAL_ID,
  JOURNAL_ID,
  OTHER_JOURNAL_ID,
  buildJournalAssets,
} from './journal-assets.harness';

const imageDoc = (...assetIds: string[]) => ({
  type: 'doc',
  content: assetIds.map((asset_id) => ({ type: 'image', attrs: { asset_id } })),
});

/** Seeds N linked assets for a journal directly in the fake DB. */
const seedLinked = (h: ReturnType<typeof buildJournalAssets>, journalId: number, n: number) => {
  for (let i = 0; i < n; i += 1) {
    const id = ++h.db.seq;
    h.db.editorAssets.push({
      id,
      public_id: uuid(),
      user_id: USER.id,
      type: 'image',
      mime_type: 'image/webp',
      path: `users/${USER.public_id}/journals/my-slug/assets/x-${i}.webp`,
      size_bytes: 10,
      width: 10,
      height: 10,
    });
    h.db.journalAssets.push({ id: ++h.db.seq, journal_id: journalId, editor_asset_id: id });
  }
};

let output: Line[] = [];

describe('JournalAssetsService (tiptap-image-upload)', () => {
  beforeEach(() => {
    output = captureConsole();
  });
  afterEach(() => vi.restoreAllMocks());

  describe('createUploadUrl', () => {
    it("AC-1: returns { upload_url, upload_id, expires_in } for the caller's own journal", async () => {
      const h = buildJournalAssets();
      const result = await h.service.createUploadUrl(JOURNAL_ID, { content_type: 'image/png', size: 5000 });
      expect(result).toEqual({
        upload_url: expect.any(String),
        upload_id: expect.any(String),
        expires_in: 900,
      });
      expect(h.privateStorage.getUploadUrl).toHaveBeenCalledWith(
        `uploads/${USER.public_id}/${result.upload_id}`,
        expect.objectContaining({ contentLength: 5000 }),
      );
    });

    it.each([
      ['another user', FOREIGN_JOURNAL_ID],
      ['an unknown', 9999],
    ])('AC-1: %s journal returns 404 and never issues a URL', async (_label, journalId) => {
      const h = buildJournalAssets();
      await expect(
        h.service.createUploadUrl(journalId, { content_type: 'image/png', size: 5000 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(h.privateStorage.getUploadUrl).not.toHaveBeenCalled();
    });

    it('AC-1: a banned user is refused and gets no URL', async () => {
      const h = buildJournalAssets({ banned: true });
      await expect(
        h.service.createUploadUrl(JOURNAL_ID, { content_type: 'image/png', size: 5000 }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(h.privateStorage.getUploadUrl).not.toHaveBeenCalled();
    });

    it('AC-1: an unauthenticated request is refused (401)', async () => {
      const h = buildJournalAssets();
      h.setUser(null);
      await expect(
        h.service.createUploadUrl(JOURNAL_ID, { content_type: 'image/png', size: 5000 }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(h.privateStorage.getUploadUrl).not.toHaveBeenCalled();
    });

    it('AC-2: returns 409 when the journal already has 60 journal_assets rows', async () => {
      const h = buildJournalAssets();
      seedLinked(h, JOURNAL_ID, JOURNAL_ASSET_MAX_PER_JOURNAL);
      expect(JOURNAL_ASSET_MAX_PER_JOURNAL).toBe(60);

      await expect(
        h.service.createUploadUrl(JOURNAL_ID, { content_type: 'image/png', size: 5000 }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(h.privateStorage.getUploadUrl).not.toHaveBeenCalled();

      const warn = output.filter((l) => l.text.includes('Journal asset limit reached'));
      expect(warn).toHaveLength(1);
      expect(warn[0].level).toBe('WARN');
      expect(find(warn[0].entry, 'channel')).toBe('journal-assets');
      expect(find(warn[0].entry, 'asset_count')).toBe(60);
      expect(find(warn[0].entry, 'journal_id')).toBe(JOURNAL_ID);
    });

    it('AC-2: 59 rows still issue a URL; rows of another journal do not count', async () => {
      const h = buildJournalAssets();
      seedLinked(h, JOURNAL_ID, JOURNAL_ASSET_MAX_PER_JOURNAL - 1);
      seedLinked(h, OTHER_JOURNAL_ID, 10);
      await expect(
        h.service.createUploadUrl(JOURNAL_ID, { content_type: 'image/png', size: 5000 }),
      ).resolves.toEqual(expect.objectContaining({ expires_in: 900 }));
    });
  });

  describe('create (confirm + link)', () => {
    it('AC-3: returns 201 body { id, type, url, width, height } with one editor_assets row and one pivot row', async () => {
      const h = buildJournalAssets();
      const result = await h.upload(JOURNAL_ID);

      expect(h.db.editorAssets).toHaveLength(1);
      const row = h.db.editorAssets[0];
      expect(result).toEqual({
        id: row.public_id,
        type: 'image',
        url: `https://cdn.example.com/${row.path}`,
        width: 1600,
        height: 900,
      });
      expect(row).toMatchObject({ user_id: USER.id, type: 'image', mime_type: 'image/webp' });
      expect(row.path).toMatch(
        new RegExp(`^users/${USER.public_id}/journals/my-slug/assets/my-slug-image-[0-9a-f]{8}\\.webp$`),
      );
      expect(h.db.journalAssets).toEqual([
        expect.objectContaining({ journal_id: JOURNAL_ID, editor_asset_id: row.id }),
      ]);
      expect(h.publicStorage.objects.has(row.path)).toBe(true);
      expect(h.privateStorage.objects.size).toBe(0);
    });

    it("AC-3 / AC-24: the confirm lines carry the journal context (context_kind 'journal', context_id)", async () => {
      const h = buildJournalAssets();
      await h.upload(JOURNAL_ID);
      const started = output.find((l) => l.text.includes('Editor asset processing started'))!;
      expect(find(started.entry, 'context_kind')).toBe('journal');
      expect(find(started.entry, 'context_id')).toBe(JOURNAL_ID);
    });

    it('AC-2: confirm at 60 rows returns 409, stores nothing, never calls moderation, discards the private upload, logs the warn line', async () => {
      const h = buildJournalAssets();
      seedLinked(h, JOURNAL_ID, JOURNAL_ASSET_MAX_PER_JOURNAL);
      const rowsBefore = h.db.editorAssets.length;
      const pivotsBefore = h.db.journalAssets.length;
      const uploadId = h.putUpload(Buffer.from('IMG-x'));

      await expect(h.service.create(JOURNAL_ID, { upload_id: uploadId })).rejects.toBeInstanceOf(
        ConflictException,
      );

      expect(h.db.editorAssets).toHaveLength(rowsBefore);
      expect(h.db.journalAssets).toHaveLength(pivotsBefore);
      expect(h.publicStorage.uploadFile).not.toHaveBeenCalled();
      expect(h.publicStorage.objects.size).toBe(0);
      expect(h.compress.optimizeImageToWebpFile).not.toHaveBeenCalled();
      expect(h.moderation.moderateContent).not.toHaveBeenCalled();
      expect(h.privateStorage.downloadToFile).not.toHaveBeenCalled();
      // The private upload is discarded, not left for the lifecycle rule.
      expect(h.privateStorage.objects.has(`uploads/${USER.public_id}/${uploadId}`)).toBe(false);
      // No confirm pipeline lines: the refusal happens before EditorAssetsService.confirm.
      expect(output.some((l) => l.text.includes('Editor asset processing started'))).toBe(false);

      const warn = output.filter((l) => l.text.includes('Journal asset limit reached'));
      expect(warn).toHaveLength(1);
      expect(warn[0].level).toBe('WARN');
      expect(find(warn[0].entry, 'channel')).toBe('journal-assets');
      expect(find(warn[0].entry, 'user_id')).toBe(USER.id);
      expect(find(warn[0].entry, 'journal_id')).toBe(JOURNAL_ID);
      expect(find(warn[0].entry, 'asset_count')).toBe(JOURNAL_ASSET_MAX_PER_JOURNAL);
      expect(warn[0].text).not.toMatch(/https?:\/\/|uploads\//);
    });

    it('AC-2: confirm at 60 rows still answers 409 when discarding the upload fails', async () => {
      const h = buildJournalAssets();
      seedLinked(h, JOURNAL_ID, JOURNAL_ASSET_MAX_PER_JOURNAL);
      h.privateStorage.delete.mockRejectedValueOnce(new Error('s3 down'));
      await expect(
        h.service.create(JOURNAL_ID, { upload_id: h.putUpload(Buffer.from('IMG-x')) }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(h.moderation.moderateContent).not.toHaveBeenCalled();
    });

    it('AC-2: confirm at 59 rows still succeeds and links the 60th asset', async () => {
      const h = buildJournalAssets();
      seedLinked(h, JOURNAL_ID, JOURNAL_ASSET_MAX_PER_JOURNAL - 1);
      const result = await h.upload(JOURNAL_ID);
      expect(result.type).toBe('image');
      expect(h.db.journalAssets.filter((p) => p.journal_id === JOURNAL_ID)).toHaveLength(
        JOURNAL_ASSET_MAX_PER_JOURNAL,
      );
      expect(h.moderation.moderateContent).toHaveBeenCalledTimes(1);
    });

    it("AC-1: confirming into another user's journal returns 404 and consumes nothing", async () => {
      const h = buildJournalAssets();
      const uploadId = h.putUpload(Buffer.from('IMG-x'));
      await expect(h.service.create(FOREIGN_JOURNAL_ID, { upload_id: uploadId })).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(h.privateStorage.objects.size).toBe(1);
      expect(h.db.editorAssets).toHaveLength(0);
    });

    it('AC-9: if link fails after the asset was stored, the object and row are removed and the request fails', async () => {
      const h = buildJournalAssets();
      const linkError = new Error('link failed');
      linkError.name = 'DbUniqueViolationException';
      h.journalAssetsRepository.link.mockRejectedValueOnce(linkError);

      await expect(h.upload(JOURNAL_ID)).rejects.toBe(linkError);

      expect(h.db.editorAssets).toHaveLength(0);
      expect(h.db.journalAssets).toHaveLength(0);
      expect(h.publicStorage.objects.size).toBe(0);
      expect(h.privateStorage.objects.size).toBe(0);

      const lines = output.filter((l) => l.text.includes('Journal asset link failed'));
      expect(lines).toHaveLength(1);
      expect(lines[0].level).toBe('ERROR');
      expect(find(lines[0].entry, 'channel')).toBe('journal-assets');
      expect(find(lines[0].entry, 'operation')).toBe('journal-asset-link');
      expect(find(lines[0].entry, 'step')).toBe('link');
      expect(find(lines[0].entry, 'journal_id')).toBe(JOURNAL_ID);
      expect(find(lines[0].entry, 'object_cleanup')).toBe(true);
      expect(find(lines[0].entry, 'error_name')).toBe('DbUniqueViolationException');
      expect(lines[0].text).not.toMatch(/https?:\/\/|\.webp/);
    });

    it('AC-9: if the compensation also fails, the link error still propagates and object_cleanup is false', async () => {
      const h = buildJournalAssets();
      const linkError = new Error('link failed');
      h.journalAssetsRepository.link.mockRejectedValueOnce(linkError);
      h.publicStorage.delete.mockResolvedValueOnce(false);

      await expect(h.upload(JOURNAL_ID)).rejects.toBe(linkError);
      const line = output.find((l) => l.text.includes('Journal asset link failed'))!;
      expect(find(line.entry, 'object_cleanup')).toBe(false);
    });
  });

  describe('delete', () => {
    it('AC-8: an unreferenced asset returns { deleted: true }, removes object then row; pivot cascades', async () => {
      const h = buildJournalAssets();
      const asset = await h.upload(JOURNAL_ID);
      const path = h.db.editorAssets[0].path;

      await expect(h.service.delete(JOURNAL_ID, asset.id)).resolves.toEqual({ deleted: true });

      expect(h.publicStorage.objects.has(path)).toBe(false);
      expect(h.db.editorAssets).toHaveLength(0);
      expect(h.db.journalAssets).toHaveLength(0);
    });

    it('AC-8: an unknown asset returns 404 Image not found', async () => {
      const h = buildJournalAssets();
      const error = await h.service.delete(JOURNAL_ID, uuid()).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as Error).message).toBe('Image not found');
    });

    it('AC-8: an asset of another journal (same owner) returns 404 Image not found and deletes nothing', async () => {
      const h = buildJournalAssets();
      const asset = await h.upload(OTHER_JOURNAL_ID);

      const error = await h.service.delete(JOURNAL_ID, asset.id).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as Error).message).toBe('Image not found');
      expect(h.db.editorAssets).toHaveLength(1);
      expect(h.publicStorage.objects.size).toBe(1);
    });

    it("AC-8: another user's asset returns 404 Image not found", async () => {
      const h = buildJournalAssets();
      // An asset owned by OTHER_USER, linked (by a bad row) to the caller's journal.
      const id = ++h.db.seq;
      const publicId = uuid();
      h.db.editorAssets.push({
        id,
        public_id: publicId,
        user_id: OTHER_USER.id,
        type: 'image',
        mime_type: 'image/webp',
        path: `users/${OTHER_USER.public_id}/journals/theirs/assets/a.webp`,
        size_bytes: 1,
        width: 1,
        height: 1,
      });
      h.db.journalAssets.push({ id: ++h.db.seq, journal_id: JOURNAL_ID, editor_asset_id: id });

      const error = await h.service.delete(JOURNAL_ID, publicId).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as Error).message).toBe('Image not found');
      expect(h.db.editorAssets).toHaveLength(1);
    });

    it("AC-8: another user's journal returns 404", async () => {
      const h = buildJournalAssets();
      await expect(h.service.delete(FOREIGN_JOURNAL_ID, uuid())).rejects.toBeInstanceOf(NotFoundException);
    });

    it('AC-8: an asset referenced by the saved content returns 409 and deletes nothing', async () => {
      const h = buildJournalAssets();
      const asset = await h.upload(JOURNAL_ID);
      h.db.journals.find((j) => j.id === JOURNAL_ID)!.content = imageDoc(asset.id);

      await expect(h.service.delete(JOURNAL_ID, asset.id)).rejects.toBeInstanceOf(ConflictException);
      expect(h.db.editorAssets).toHaveLength(1);
      expect(h.db.journalAssets).toHaveLength(1);
      expect(h.publicStorage.objects.size).toBe(1);
      expect(h.publicStorage.delete).not.toHaveBeenCalled();
    });

    it('AC-8: a storage failure keeps the row and returns 500', async () => {
      const h = buildJournalAssets();
      const asset = await h.upload(JOURNAL_ID);
      h.publicStorage.delete.mockResolvedValueOnce(false);

      await expect(h.service.delete(JOURNAL_ID, asset.id)).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
      expect(h.db.editorAssets).toHaveLength(1);
      expect(h.db.journalAssets).toHaveLength(1);
      const line = output.find((l) => l.text.includes('Editor asset delete failed'))!;
      expect(line.level).toBe('ERROR');
      expect(find(line.entry, 'step')).toBe('storage_delete');
    });
  });
});
