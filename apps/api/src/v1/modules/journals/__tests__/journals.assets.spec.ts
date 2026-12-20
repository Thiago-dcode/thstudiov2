import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MAX_JOURNAL_IMAGES } from '@repo/common-lib/constants/limits';
import { journalExcerpt } from '@repo/common-lib/utils/journal-excerpt';
import { JournalsService } from '../journals.service';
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
} from '../../journal-assets/__tests__/journal-assets.harness';

type Node = { type: string; attrs?: Record<string, unknown>; content?: Node[]; text?: string };
type Doc = { type: 'doc'; content: Node[] };

const img = (attrs: Record<string, unknown>): Node => ({ type: 'image', attrs });
const para = (text: string): Node => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...content: Node[]): Doc => ({ type: 'doc', content });

const imagesOf = (content: unknown): Node[] => {
  const out: Node[] = [];
  const walk = (n: Node) => {
    if (n.type === 'image') out.push(n);
    n.content?.forEach(walk);
  };
  walk(content as Node);
  return out;
};

/** Real JournalsService -> JournalAssetsService -> EditorAssetsService; DB/buckets/moderation faked. */
const build = () => {
  const h = buildJournalAssets();
  const journalRow = (id: number) => h.db.journals.find((j) => j.id === id);
  const full = (id: number) => {
    const j = journalRow(id);
    if (!j) return null;
    return {
      id: j.id,
      user_id: j.user_id,
      slug: j.slug,
      title: 'T',
      content: structuredClone(j.content),
      cover_image: null,
      is_active: true,
      is_official: false,
      categories: [],
      author: { avatar: null },
    };
  };

  const journalsRepository = {
    findById: vi.fn(async (id: number) => {
      const j = journalRow(id);
      return j ? { ...j, cover_image: null, is_official: false, published_at: null } : null;
    }),
    slugExists: vi.fn(async () => false),
    createJournal: vi.fn(async (data: { user_id: number; slug: string; content: unknown }) => {
      const row = { id: ++h.db.seq, user_id: data.user_id, slug: data.slug, content: data.content };
      h.db.journals.push(row);
      return { id: row.id, slug: row.slug };
    }),
    updateForOwner: vi.fn(async (id: number, userId: number, data: { content?: unknown }) => {
      const j = journalRow(id);
      if (!j || j.user_id !== userId) return null;
      if (data.content !== undefined) j.content = data.content;
      return { id };
    }),
    syncCategories: vi.fn(async () => undefined),
    findFullById: vi.fn(async (id: number) => full(id)),
    deleteByIdForOwner: vi.fn(async (id: number, userId: number) => {
      const j = journalRow(id);
      if (!j || j.user_id !== userId) return false;
      h.db.journals = h.db.journals.filter((x) => x.id !== id);
      // ON DELETE CASCADE journals -> journal_assets only; editor_assets rows are NOT cascaded.
      h.db.journalAssets = h.db.journalAssets.filter((p) => p.journal_id !== id);
      return true;
    }),
    findByOwnerAndSlug: vi.fn(async (userId: number, slug: string) => {
      const j = h.db.journals.find((x) => x.user_id === userId && x.slug === slug);
      return j ? full(j.id) : null;
    }),
    findPublicBySlug: vi.fn(async (slug: string) => {
      const j = h.db.journals.find((x) => x.slug === slug);
      return j ? full(j.id) : null;
    }),
    findByUsernameAndSlug: vi.fn(async (_username: string, slug: string) => {
      const j = h.db.journals.find((x) => x.slug === slug);
      return j ? full(j.id) : null;
    }),
    // The pipe/service ownership lookup used by JournalAssetsService.
    findOwnedBasics: h.journalsRepository.findOwnedBasics,
  };
  const userRepository = {
    findByUsernameCompact: vi.fn(async () => ({ id: USER.id, username: 'artist' })),
  };
  const publicViewer = {
    get: vi.fn(async () => null),
    isAdmin: vi.fn(() => false),
    canSeeHidden: vi.fn(async () => true),
  };
  let currentLanguage = 'EN';
  Object.defineProperty(h.requestService, 'language', { get: () => currentLanguage, configurable: true });

  const service = new JournalsService(
    journalsRepository as never,
    userRepository as never,
    h.requestService,
    publicViewer as never,
    h.helpers,
    h.moderation as never,
    { assertCategoriesAllowedForUser: vi.fn(async (ids: number[]) => ids) } as never,
    h.service,
  );

  return {
    ...h,
    journals: service,
    journalsRepository,
    journalRow,
    setLanguage: (lang: string) => {
      currentLanguage = lang;
    },
  };
};

let output: Line[] = [];

describe('JournalsService with body images (tiptap-image-upload)', () => {
  beforeEach(() => {
    output = captureConsole();
  });
  afterEach(() => vi.restoreAllMocks());

  describe('AC-10: content validation on create/update', () => {
    it('AC-10: any image node on create returns 400 and creates nothing', async () => {
      const t = build();
      const asset = await t.upload(JOURNAL_ID);
      await expect(
        t.journals.create({ title: 'New', content: doc(img({ asset_id: asset.id })) } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(t.journalsRepository.createJournal).not.toHaveBeenCalled();
    });

    it('AC-10: create without image nodes still works', async () => {
      const t = build();
      await expect(t.journals.create({ title: 'New', content: doc(para('hi')) } as never)).resolves.toEqual(
        expect.objectContaining({ content: doc(para('hi')) }),
      );
    });

    const invalidCases: [string, (t: ReturnType<typeof build>) => Promise<Record<string, unknown>>][] = [
      ['missing asset_id', async () => ({ alt: 'x', src: 'https://cdn.example.com/a.webp' })],
      ['a non-uuid asset_id', async () => ({ asset_id: 'abc' })],
      ['an unknown asset_id', async () => ({ asset_id: uuid() })],
      [
        'a deleted asset',
        async (t) => {
          const a = await t.upload(JOURNAL_ID);
          await t.service.delete(JOURNAL_ID, a.id);
          return { asset_id: a.id };
        },
      ],
      ['an asset linked to another journal of the same user', async (t) => ({ asset_id: (await t.upload(OTHER_JOURNAL_ID)).id })],
      [
        "another user's asset",
        async (t) => {
          t.setUser(OTHER_USER);
          const a = await t.upload(FOREIGN_JOURNAL_ID);
          t.setUser(USER);
          return { asset_id: a.id };
        },
      ],
    ];

    it.each(invalidCases)('AC-10: update with %s returns 400 and persists nothing', async (_label, makeAttrs) => {
      const t = build();
      const before = structuredClone(t.journalRow(JOURNAL_ID)!.content);
      const attrs = await makeAttrs(t);

      await expect(
        t.journals.update(JOURNAL_ID, { content: doc(para('x'), img(attrs)) } as never),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(t.journalsRepository.updateForOwner).not.toHaveBeenCalled();
      expect(t.journalRow(JOURNAL_ID)!.content).toEqual(before);
    });

    it('AC-10: an invalid image nested in a blockquote is also rejected', async () => {
      const t = build();
      await expect(
        t.journals.update(JOURNAL_ID, {
          content: doc({ type: 'blockquote', content: [img({ asset_id: uuid() })] }),
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(t.journalsRepository.updateForOwner).not.toHaveBeenCalled();
    });

    it('AC-10: client src / alt / data-* / extra attrs are not stored; only asset_id, title, valid width/height', async () => {
      const t = build();
      const a = await t.upload(JOURNAL_ID);
      const b = await t.upload(JOURNAL_ID);

      await t.journals.update(JOURNAL_ID, {
        content: doc(
          img({
            asset_id: a.id,
            alt: 'A cat',
            title: 'Cat',
            width: 640,
            height: 480,
            src: 'https://evil.example/x.png',
            'data-foo': 'bar',
            onerror: 'alert(1)',
            class: 'x',
          }),
          img({
            asset_id: b.id,
            src: 'data:image/png;base64,AAAA',
            width: 5000,
            height: 0,
          }),
        ),
      } as never);

      const stored = imagesOf(t.journalRow(JOURNAL_ID)!.content);
      expect(stored).toHaveLength(2);
      expect(stored[0]).toEqual({
        type: 'image',
        attrs: { asset_id: a.id, title: 'Cat', width: 640, height: 480 },
      });
      const allowed = ['asset_id', 'title', 'width', 'height', 'align'];
      for (const node of stored) {
        expect(Object.keys(node.attrs!).every((k) => allowed.includes(k))).toBe(true);
        expect(node.attrs).not.toHaveProperty('src');
      }
      // Out-of-range display sizes are dropped.
      expect(stored[1].attrs).not.toHaveProperty('width');
      expect(stored[1].attrs).not.toHaveProperty('height');
      expect(stored[1].attrs!.asset_id).toBe(b.id);
    });

    it('image align: center/right are stored; left (the default) and unknown values are dropped', async () => {
      const t = build();
      const ids: string[] = [];
      for (let i = 0; i < 4; i += 1) ids.push((await t.upload(JOURNAL_ID)).id);

      await t.journals.update(JOURNAL_ID, {
        content: doc(
          img({ asset_id: ids[0], align: 'center' }),
          img({ asset_id: ids[1], align: 'right' }),
          img({ asset_id: ids[2], align: 'left' }),
          img({ asset_id: ids[3], align: 'justify; background:url(x)' }),
        ),
      } as never);

      const stored = imagesOf(t.journalRow(JOURNAL_ID)!.content);
      expect(stored.map((node) => node.attrs!.align)).toEqual(['center', 'right', undefined, undefined]);
      expect(stored[2].attrs).not.toHaveProperty('align');
      expect(stored[3].attrs).not.toHaveProperty('align');
    });

    it(`AC-10: more than ${MAX_JOURNAL_IMAGES} image nodes returns 400`, async () => {
      const t = build();
      const ids: string[] = [];
      for (let i = 0; i < MAX_JOURNAL_IMAGES + 1; i += 1) ids.push((await t.upload(JOURNAL_ID)).id);

      const error = await t.journals
        .update(JOURNAL_ID, { content: doc(...ids.map((asset_id) => img({ asset_id }))) } as never)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toContain(String(MAX_JOURNAL_IMAGES));
      expect(t.journalsRepository.updateForOwner).not.toHaveBeenCalled();
    });

    it(`AC-10: exactly ${MAX_JOURNAL_IMAGES} image nodes is accepted`, async () => {
      const t = build();
      const ids: string[] = [];
      for (let i = 0; i < MAX_JOURNAL_IMAGES; i += 1) ids.push((await t.upload(JOURNAL_ID)).id);
      await t.journals.update(JOURNAL_ID, { content: doc(...ids.map((asset_id) => img({ asset_id }))) } as never);
      expect(imagesOf(t.journalRow(JOURNAL_ID)!.content)).toHaveLength(MAX_JOURNAL_IMAGES);
    });
  });

  describe('AC-11: read-time resolution', () => {
    const seedSaved = async (t: ReturnType<typeof build>) => {
      const a = await t.upload(JOURNAL_ID);
      const b = await t.upload(JOURNAL_ID);
      t.journalRow(JOURNAL_ID)!.content = doc(
        para('intro'),
        img({ asset_id: a.id, alt: 'display', title: null, width: 300, height: 200, align: 'center' }),
        img({ asset_id: b.id, alt: '', title: null }),
      );
      return { a, b };
    };

    const expectResolved = (content: unknown, t: ReturnType<typeof build>, a: { id: string }, b: { id: string }) => {
      const nodes = imagesOf(content);
      expect(nodes).toHaveLength(2);
      const pathOf = (id: string) => t.db.editorAssets.find((r) => r.public_id === id)!.path;
      // A legacy `alt` in stored content is not returned; with no translation yet, `alt` is `null`.
      expect(nodes[0].attrs).toEqual({
        asset_id: a.id,
        title: null,
        src: `https://cdn.example.com/${pathOf(a.id)}`,
        alt: null,
        width: 300,
        height: 200,
        align: 'center',
      });
      // No display size: intrinsic size of the stored image. No alignment: `null` (left).
      expect(nodes[1].attrs).toEqual(
        expect.objectContaining({
          asset_id: b.id,
          src: `https://cdn.example.com/${pathOf(b.id)}`,
          alt: null,
          width: 1600,
          height: 900,
          align: null,
        }),
      );
    };

    it.each([
      ['findOneForOwner', (t: ReturnType<typeof build>) => t.journals.findOneForOwner('my-slug')],
      ['findPublicBySlug', (t: ReturnType<typeof build>) => t.journals.findPublicBySlug('my-slug')],
      ['findByUsernameAndSlug', (t: ReturnType<typeof build>) => t.journals.findByUsernameAndSlug('artist', 'my-slug')],
    ])('AC-11: %s returns image nodes with src and size using ONE asset query', async (_label, read) => {
      const t = build();
      const { a, b } = await seedSaved(t);
      t.journalAssetsRepository.findByJournalAndPublicIdsWithAlt.mockClear();

      const result = await read(t);

      expectResolved((result as { content: unknown }).content, t, a, b);
      expect(t.journalAssetsRepository.findByJournalAndPublicIdsWithAlt).toHaveBeenCalledTimes(1);
      expect(t.journalAssetsRepository.findByJournalAndPublicIdsWithAlt).toHaveBeenCalledWith(
        JOURNAL_ID,
        expect.arrayContaining([a.id, b.id]),
        'EN',
      );
    });

    it('AC-11: the update response returns resolved image nodes', async () => {
      const t = build();
      const a = await t.upload(JOURNAL_ID);
      const result = await t.journals.update(JOURNAL_ID, {
        content: doc(img({ asset_id: a.id, alt: 'x' })),
      } as never);
      const [node] = imagesOf(result.content);
      expect(node.attrs!.src).toMatch(/^https:\/\/cdn\.example\.com\/users\//);
      expect(node.attrs!.width).toBe(1600);
      // The stored node still has no src.
      expect(imagesOf(t.journalRow(JOURNAL_ID)!.content)[0].attrs).not.toHaveProperty('src');
    });

    it('AC-11: a node whose asset no longer exists is dropped, the read succeeds and one warn is logged', async () => {
      const t = build();
      const { a, b } = await seedSaved(t);
      // Asset b disappears behind the content's back (e.g. deleted by a sweep).
      const row = t.db.editorAssets.find((r) => r.public_id === b.id)!;
      t.db.editorAssets = t.db.editorAssets.filter((r) => r !== row);
      t.db.journalAssets = t.db.journalAssets.filter((p) => p.editor_asset_id !== row.id);
      // And one node references an id that never existed.
      (t.journalRow(JOURNAL_ID)!.content as Doc).content.push(img({ asset_id: uuid() }));

      const result = await t.journals.findOneForOwner('my-slug');

      const nodes = imagesOf(result.content);
      expect(nodes.map((n) => n.attrs!.asset_id)).toEqual([a.id]);
      const warns = output.filter((l) => l.text.includes('Journal asset dropped on read'));
      expect(warns).toHaveLength(1);
      expect(warns[0].level).toBe('WARN');
      expect(find(warns[0].entry, 'count')).toBe(2);
      expect(find(warns[0].entry, 'journal_id')).toBe(JOURNAL_ID);
    });

    it('AC-11: a body without images runs no asset query', async () => {
      const t = build();
      t.journalRow(JOURNAL_ID)!.content = doc(para('only text'));
      await t.journals.findOneForOwner('my-slug');
      expect(t.journalAssetsRepository.findByJournalAndPublicIds).not.toHaveBeenCalled();
      expect(t.journalAssetsRepository.findByJournalAndPublicIdsWithAlt).not.toHaveBeenCalled();
    });
  });

  describe('AC-12: post-update sync', () => {
    it('AC-12: after a successful update, unreferenced assets lose object and row; pivot cascades', async () => {
      const t = build();
      const keep = await t.upload(JOURNAL_ID);
      const drop = await t.upload(JOURNAL_ID);
      const dropPath = t.db.editorAssets.find((r) => r.public_id === drop.id)!.path;
      const keepPath = t.db.editorAssets.find((r) => r.public_id === keep.id)!.path;

      await t.journals.update(JOURNAL_ID, { content: doc(img({ asset_id: keep.id })) } as never);

      expect(t.publicStorage.objects.has(dropPath)).toBe(false);
      expect(t.db.editorAssets.map((r) => r.public_id)).toEqual([keep.id]);
      expect(t.db.journalAssets).toHaveLength(1);
      expect(t.publicStorage.objects.has(keepPath)).toBe(true);
    });

    it('AC-12: cleanup happens only after the update committed', async () => {
      const t = build();
      await t.upload(JOURNAL_ID);
      await t.journals.update(JOURNAL_ID, { content: doc(para('no images')) } as never);
      expect(t.publicStorage.delete.mock.invocationCallOrder[0]).toBeGreaterThan(
        t.journalsRepository.updateForOwner.mock.invocationCallOrder[0],
      );
    });

    it('AC-12: nothing is deleted when the update fails', async () => {
      const t = build();
      await t.upload(JOURNAL_ID);
      t.journalsRepository.updateForOwner.mockRejectedValueOnce(new Error('db down'));

      await expect(t.journals.update(JOURNAL_ID, { content: doc(para('x')) } as never)).rejects.toThrow('db down');

      expect(t.db.editorAssets).toHaveLength(1);
      expect(t.publicStorage.objects.size).toBe(1);
      expect(t.publicStorage.delete).not.toHaveBeenCalled();
    });

    it('AC-12: nothing is deleted when the update returns not found', async () => {
      const t = build();
      await t.upload(JOURNAL_ID);
      t.journalsRepository.updateForOwner.mockResolvedValueOnce(null);
      await expect(t.journals.update(JOURNAL_ID, { content: doc() } as never)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(t.db.editorAssets).toHaveLength(1);
    });

    it('AC-12: an update without content never cleans assets', async () => {
      const t = build();
      await t.upload(JOURNAL_ID);
      await t.journals.update(JOURNAL_ID, { title: 'New title' } as never);
      expect(t.db.editorAssets).toHaveLength(1);
      expect(t.publicStorage.delete).not.toHaveBeenCalled();
    });

    it('AC-12: an image uploaded while the save is in flight is not deleted by that save', async () => {
      const t = build();
      let concurrentId = '';
      t.journalsRepository.updateForOwner.mockImplementationOnce(async (id: number, userId: number, data: { content?: unknown }) => {
        concurrentId = (await t.upload(JOURNAL_ID)).id;
        t.journalRow(id)!.content = data.content;
        return { id, userId };
      });
      await t.journals.update(JOURNAL_ID, { content: doc(para('x')) } as never);
      expect(t.db.editorAssets.map((r) => r.public_id)).toEqual([concurrentId]);
    });

    it('AC-12: a cleanup failure is logged at error and does not fail the save', async () => {
      const t = build();
      const drop = await t.upload(JOURNAL_ID);
      t.publicStorage.delete.mockResolvedValueOnce(false);

      const result = await t.journals.update(JOURNAL_ID, { content: doc(para('x')) } as never);

      expect(result.content).toEqual(doc(para('x')));
      expect(t.db.editorAssets).toHaveLength(1); // the row stays for a retry/sweep
      const lines = output.filter(
        (l) => l.text.includes('Journal asset cleanup failed') && find(l.entry, 'operation') === 'journal-assets-sync',
      );
      expect(lines).toHaveLength(1);
      expect(lines[0].level).toBe('ERROR');
      expect(find(lines[0].entry, 'channel')).toBe('journals');
      expect(find(lines[0].entry, 'step')).toBe('asset_cleanup');
      expect(find(lines[0].entry, 'journal_id')).toBe(JOURNAL_ID);
      expect(find(lines[0].entry, 'editor_asset_id')).toBe(drop.id);
      expect(lines[0].text).not.toMatch(/https?:\/\/|\.webp/);
    });
  });

  describe('AC-13: journal delete cleanup', () => {
    it('AC-13: deletes every object by stored key (old slug path included) and every editor_assets row', async () => {
      const t = build();
      await t.upload(JOURNAL_ID);
      // Slug changes after the first upload: the next asset lives under the new slug folder.
      t.journalRow(JOURNAL_ID)!.slug = 'renamed';
      await t.upload(JOURNAL_ID);
      const other = await t.upload(OTHER_JOURNAL_ID);
      const paths = t.db.editorAssets
        .filter((r) => r.public_id !== other.id)
        .map((r) => r.path);
      expect(paths.some((p) => p.includes('/journals/my-slug/assets/'))).toBe(true);
      expect(paths.some((p) => p.includes('/journals/renamed/assets/'))).toBe(true);

      await expect(t.journals.delete(JOURNAL_ID)).resolves.toEqual({ deleted: true });

      for (const p of paths) expect(t.publicStorage.objects.has(p)).toBe(false);
      const deletedKeys = t.publicStorage.delete.mock.calls.map((c) => c[0]);
      expect(deletedKeys.sort()).toEqual([...paths].sort());
      // Only exact keys, never a folder prefix.
      for (const key of deletedKeys) expect(key).toMatch(/\.webp$/);
      expect(t.db.editorAssets.map((r) => r.public_id)).toEqual([other.id]);
      expect(t.db.journalAssets.every((p) => p.journal_id === OTHER_JOURNAL_ID)).toBe(true);
    });

    it('AC-13: the linked assets are read before the journal row is deleted', async () => {
      const t = build();
      await t.upload(JOURNAL_ID);
      t.journalAssetsRepository.findByJournal.mockClear();
      await t.journals.delete(JOURNAL_ID);
      expect(t.journalAssetsRepository.findByJournal.mock.invocationCallOrder[0]).toBeLessThan(
        t.journalsRepository.deleteByIdForOwner.mock.invocationCallOrder[0],
      );
    });

    it('AC-13: a cleanup failure is logged and does not fail the delete', async () => {
      const t = build();
      const a = await t.upload(JOURNAL_ID);
      t.publicStorage.delete.mockRejectedValueOnce(new Error('s3 down'));

      await expect(t.journals.delete(JOURNAL_ID)).resolves.toEqual({ deleted: true });

      const lines = output.filter((l) => l.text.includes('Journal asset cleanup failed'));
      expect(lines).toHaveLength(1);
      expect(lines[0].level).toBe('ERROR');
      expect(find(lines[0].entry, 'step')).toBe('journal_delete_cleanup');
      expect(find(lines[0].entry, 'editor_asset_id')).toBe(a.id);
    });

    it("AC-13: deleting another user's journal deletes no asset", async () => {
      const t = build();
      t.setUser(OTHER_USER);
      await t.upload(FOREIGN_JOURNAL_ID);
      t.setUser(USER);
      await expect(t.journals.delete(FOREIGN_JOURNAL_ID)).rejects.toBeInstanceOf(NotFoundException);
      expect(t.db.editorAssets).toHaveLength(1);
      expect(t.publicStorage.delete).not.toHaveBeenCalled();
    });
  });

  describe('AC-14: account deletion prefix', () => {
    it('AC-14: every stored asset key lives under users/{public_id}/journals/ (wiped by the account prefix delete)', async () => {
      const t = build();
      await t.upload(JOURNAL_ID);
      await t.upload(OTHER_JOURNAL_ID);
      for (const row of t.db.editorAssets) {
        expect(row.path.startsWith(`users/${USER.public_id}/journals/`)).toBe(true);
      }
    });
  });

  describe('AC-17: excerpt with image nodes', () => {
    it('AC-17: image nodes (stored or resolved) contribute no text to the excerpt', async () => {
      const t = build();
      const a = await t.upload(JOURNAL_ID);
      const result = await t.journals.update(JOURNAL_ID, {
        content: doc(para('Hello'), img({ asset_id: a.id, alt: 'ALT TEXT', title: 'TITLE' }), para('world')),
      } as never);
      expect(journalExcerpt(result.content as never)).toBe('Hello world');
      expect(journalExcerpt(t.journalRow(JOURNAL_ID)!.content as never)).toBe('Hello world');
    });
  });

  describe('AC-7: localized alt text hydration on journal reads', () => {
    const seedWithTranslations = async (t: ReturnType<typeof build>) => {
      const a = await t.upload(JOURNAL_ID);
      const b = await t.upload(JOURNAL_ID);
      const c = await t.upload(JOURNAL_ID);
      const rowA = t.db.editorAssets.find((r) => r.public_id === a.id)!;
      const rowB = t.db.editorAssets.find((r) => r.public_id === b.id)!;

      t.db.editorAssetSeoTranslations.push(
        { editor_asset_id: rowA.id, lang: 'EN', alt_text: 'English alt for A' },
        { editor_asset_id: rowA.id, lang: 'ES', alt_text: 'Texto alternativo en español para A' },
        { editor_asset_id: rowA.id, lang: 'PT', alt_text: 'Texto alternativo em português para A' },
        // Asset B has only EN translation (tests EN fallback when ES/PT is missing)
        { editor_asset_id: rowB.id, lang: 'EN', alt_text: 'English-only fallback for B' },
      );
      // Asset C has no translations at all, and carries a legacy `alt` in stored JSON

      t.journalRow(JOURNAL_ID)!.content = doc(
        img({ asset_id: a.id, alt: 'legacy-a' }),
        img({ asset_id: b.id, alt: 'legacy-b' }),
        img({ asset_id: c.id, alt: 'legacy-c' }),
      );
      return { a, b, c };
    };

    it.each([
      ['findOneForOwner', (t: ReturnType<typeof build>) => t.journals.findOneForOwner('my-slug')],
      ['findPublicBySlug', (t: ReturnType<typeof build>) => t.journals.findPublicBySlug('my-slug')],
      ['findByUsernameAndSlug', (t: ReturnType<typeof build>) => t.journals.findByUsernameAndSlug('artist', 'my-slug')],
    ])(
      'AC-7: %s resolves ES, PT, EN localized alt with EN fallback, null when missing, ignores legacy alt, in ONE query',
      async (_label, read) => {
        const t = build();
        await seedWithTranslations(t);

        for (const [lang, expected] of [
          ['ES', ['Texto alternativo en español para A', 'English-only fallback for B', null]],
          ['PT', ['Texto alternativo em português para A', 'English-only fallback for B', null]],
          ['EN', ['English alt for A', 'English-only fallback for B', null]],
        ] as const) {
          t.setLanguage(lang);
          t.journalAssetsRepository.findByJournalAndPublicIdsWithAlt.mockClear();

          const result = await read(t);
          const alts = imagesOf((result as { content: unknown }).content).map((n) => n.attrs!.alt);
          expect(alts).toEqual(expected);
          expect(t.journalAssetsRepository.findByJournalAndPublicIdsWithAlt).toHaveBeenCalledTimes(1);
          expect(t.journalAssetsRepository.findByJournalAndPublicIdsWithAlt).toHaveBeenCalledWith(
            JOURNAL_ID,
            expect.any(Array),
            lang,
          );
        }
      },
    );

    it('AC-7: update response resolves localized alt for the request language', async () => {
      const t = build();
      const { a, b, c } = await seedWithTranslations(t);
      t.setLanguage('ES');
      t.journalAssetsRepository.findByJournalAndPublicIdsWithAlt.mockClear();

      const result = await t.journals.update(JOURNAL_ID, {
        content: doc(
          img({ asset_id: a.id, alt: 'client-supplied' }),
          img({ asset_id: b.id }),
          img({ asset_id: c.id }),
        ),
      } as never);

      expect(imagesOf(result.content).map((n) => n.attrs!.alt)).toEqual([
        'Texto alternativo en español para A',
        'English-only fallback for B',
        null,
      ]);
      expect(t.journalAssetsRepository.findByJournalAndPublicIdsWithAlt).toHaveBeenCalledTimes(1);
    });
  });
});
