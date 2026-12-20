import 'reflect-metadata';
import type { Mock } from 'vitest';
import { NotFoundException, ParseIntPipe, ParseUUIDPipe, RequestMethod } from '@nestjs/common';
import { Query } from '@repo/database/facades';
import { METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { JournalAssetsController } from '../journal-assets.controller';

type ArgMeta = { index: number; data?: string; pipes: unknown[] };

const args = (method: keyof JournalAssetsController): ArgMeta[] =>
  Object.values(
    (Reflect.getMetadata(ROUTE_ARGS_METADATA, JournalAssetsController, method as string) ?? {}) as Record<
      string,
      ArgMeta
    >,
  );

const param = (method: keyof JournalAssetsController, name: string) =>
  args(method).find((a) => a.data === name);

vi.mock('@repo/database/facades', () => ({
  Query: { table: vi.fn(), raw: vi.fn() },
}));

/**
 * The owner pipe is a Nest mixin (renamed class), so it is recognised by behaviour: for a caller
 * who does not own the row in `journals`, `transform` answers 404.
 */
const ownerPipeChecksJournals = async (pipes: unknown[]) => {
  const candidates = pipes.filter((p) => typeof p === 'function' && p !== ParseIntPipe) as (new (
    rs: unknown,
  ) => { transform: (v: unknown) => Promise<unknown> })[];
  for (const Pipe of candidates) {
    const where = vi.fn().mockReturnThis();
    const builder = { where, exists: vi.fn().mockResolvedValue(false) };
    (Query.table as Mock).mockReset().mockReturnValue(builder);
    const pipe = new Pipe({ user: { id: 7 } });
    const error = await pipe.transform(12).catch((e: unknown) => e);
    if (
      error instanceof NotFoundException &&
      (Query.table as Mock).mock.calls[0]?.[0] === 'journals' &&
      where.mock.calls.some((c) => c[0] === 'user_id' && c[2] === 7)
    ) {
      return true;
    }
  }
  return false;
};

describe('JournalAssetsController wiring (tiptap-image-upload)', () => {
  const service = {
    createUploadUrl: vi.fn().mockResolvedValue({ upload_url: 'u', upload_id: 'i', expires_in: 900 }),
    create: vi.fn().mockResolvedValue({ id: 'x', type: 'image', url: 'u', width: 1, height: 1 }),
    delete: vi.fn().mockResolvedValue({ deleted: true }),
  };
  const controller = new JournalAssetsController(service as never);

  it('routes are under /journals with the planned paths and verbs', () => {
    expect(Reflect.getMetadata(PATH_METADATA, JournalAssetsController)).toBe('journals');
    const proto = JournalAssetsController.prototype;
    expect(Reflect.getMetadata(PATH_METADATA, proto.createUploadUrl)).toBe(':journalId/assets/upload-url');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.createUploadUrl)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PATH_METADATA, proto.create)).toBe(':journalId/assets');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.create)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PATH_METADATA, proto.delete)).toBe(':journalId/assets/:assetId');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.delete)).toBe(RequestMethod.DELETE);
  });

  it.each(['createUploadUrl', 'create', 'delete'] as const)(
    'AC-1 / AC-8: %s guards journalId with ParseIntPipe + IsUserOwnerPipe (owner 404)',
    async (method) => {
      const meta = param(method, 'journalId');
      expect(meta).toBeDefined();
      expect(meta!.pipes).toContain(ParseIntPipe);
      expect(await ownerPipeChecksJournals(meta!.pipes)).toBe(true);
    },
  );

  it('AC-8: assetId is validated with ParseUUIDPipe', () => {
    expect(param('delete', 'assetId')!.pipes).toContain(ParseUUIDPipe);
  });

  it('delegates to the service', async () => {
    await controller.createUploadUrl(12, { content_type: 'image/png', size: 10 } as never);
    expect(service.createUploadUrl).toHaveBeenCalledWith(12, { content_type: 'image/png', size: 10 });
    await controller.create(12, { upload_id: 'u' } as never);
    expect(service.create).toHaveBeenCalledWith(12, { upload_id: 'u' });
    await expect(controller.delete(12, 'a')).resolves.toEqual({ deleted: true });
  });
});
