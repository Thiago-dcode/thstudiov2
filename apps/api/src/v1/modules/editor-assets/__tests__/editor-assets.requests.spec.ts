import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateEditorAssetUploadUrlRequest } from '../requests/create-editor-asset-upload-url.request';
import { CreateEditorAssetRequest } from '../requests/create-editor-asset.request';

const errorsOf = async <T extends object>(cls: new () => T, plain: Record<string, unknown>) =>
  validate(plainToInstance(cls, plain) as object);

describe('Editor asset request DTOs (tiptap-image-upload)', () => {
  describe('CreateEditorAssetUploadUrlRequest', () => {
    it.each(['image/jpeg', 'image/png', 'image/webp'])('AC-1: accepts %s up to 10,485,760 bytes', async (type) => {
      expect(await errorsOf(CreateEditorAssetUploadUrlRequest, { content_type: type, size: 10_485_760 })).toHaveLength(0);
      expect(await errorsOf(CreateEditorAssetUploadUrlRequest, { content_type: type, size: 1 })).toHaveLength(0);
    });

    it.each([
      ['over 10 MB', 10_485_761],
      ['zero', 0],
      ['negative', -5],
      ['non-integer', 12.5],
      ['a non-numeric string', 'big'],
      ['missing', undefined],
    ])('AC-1: rejects size %s', async (_label, size) => {
      const errors = await errorsOf(CreateEditorAssetUploadUrlRequest, { content_type: 'image/png', size });
      expect(errors.map((e) => e.property)).toContain('size');
    });

    it.each(['image/gif', 'image/svg+xml', 'application/pdf', 'video/mp4', '', undefined])(
      'AC-1: rejects content_type %s',
      async (content_type) => {
        const errors = await errorsOf(CreateEditorAssetUploadUrlRequest, { content_type, size: 100 });
        expect(errors.map((e) => e.property)).toContain('content_type');
      },
    );
  });

  describe('CreateEditorAssetRequest', () => {
    it('AC-5: accepts a uuid v4 upload_id', async () => {
      expect(
        await errorsOf(CreateEditorAssetRequest, { upload_id: '3f1c2a4e-5b6d-4e7f-8a9b-0c1d2e3f4a5b' }),
      ).toHaveLength(0);
    });

    it.each(['not-a-uuid', '../../etc/passwd', 'uploads/x/y', '', 123, undefined])(
      'AC-5: rejects upload_id %s with 400',
      async (upload_id) => {
        const errors = await errorsOf(CreateEditorAssetRequest, { upload_id });
        expect(errors.map((e) => e.property)).toContain('upload_id');
      },
    );
  });
});
