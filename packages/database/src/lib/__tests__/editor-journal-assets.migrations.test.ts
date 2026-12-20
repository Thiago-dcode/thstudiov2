/**
 * tiptap-image-upload: SQL emitted by the two new migrations (`editor_assets`, then the
 * `journal_assets` pivot). Proves the data-model invariants AC-9, AC-13 and AC-14 rely on.
 */
const mockQuery = vi.hoisted(() => vi.fn());

vi.mock('../client', () => ({
  __esModule: true,
  getClient: () => ({
    query: (...args: unknown[]) => mockQuery(...args),
    raw: (...args: unknown[]) => mockQuery(...args),
    config: { client: 'postgres', settings: { allowDrop: true, allowTruncate: false } },
  }),
  getClientConfig: () => 'postgres',
}));

const collapse = (sql: string) => sql.replace(/\s+/g, ' ').trim();
const emitted = () => mockQuery.mock.calls.map(([sql]) => collapse(String(sql)));

const loadEditorAssets = () =>
  import('../../migrations/2026-12-19-20-13-13-079-create-editor-assets-table');
const loadJournalAssets = () =>
  import('../../migrations/2026-12-19-20-13-17-889-create-journal-assets-table');

describe('editor_assets + journal_assets migrations (tiptap-image-upload)', () => {
  beforeEach(() => {
    mockQuery.mockReset().mockResolvedValue({ rows: [] });
  });

  describe('create-editor-assets-table', () => {
    it('AC-14: editor_assets.user_id references users ON DELETE CASCADE and is NOT NULL', async () => {
      const { up } = await loadEditorAssets();
      await up();
      const create = emitted().find((s) => /CREATE TABLE.*editor_assets/i.test(s))!;
      expect(create).toBeDefined();
      expect(create).toMatch(/"?user_id"?[^,]*NOT NULL/i);
      expect(create).toMatch(/REFERENCES "?users"?\s*\("?id"?\)[^,]*ON DELETE CASCADE/i);
    });

    it('AC-3: has public_id (unique uuid), type, mime_type, path, size_bytes, width, height and no status column', async () => {
      const { up } = await loadEditorAssets();
      await up();
      const all = emitted().join(' ; ');
      const create = emitted().find((s) => /CREATE TABLE.*editor_assets/i.test(s))!;
      for (const col of ['public_id', 'type', 'mime_type', 'path', 'size_bytes', 'width', 'height']) {
        expect(create).toMatch(new RegExp(`"?${col}"?\\s`, 'i'));
      }
      expect(create).not.toMatch(/\bstatus\b/i);
      // Repo convention for uuids (Column.uuid): varchar(36), generated, unique, not null.
      expect(create).toMatch(/public_id varchar\(36\) DEFAULT gen_random_uuid\(\) UNIQUE NOT NULL/i);
      expect(all).toMatch(/public_id[^,]*UNIQUE/i);
    });

    it('indexes user_id', async () => {
      const { up } = await loadEditorAssets();
      await up();
      expect(emitted().some((s) => /CREATE INDEX.*idx_editor_assets_user.*editor_assets.*user_id/i.test(s))).toBe(true);
    });

    it('exports gen entity editor-asset', async () => {
      const { gen } = await loadEditorAssets();
      expect(gen).toEqual({ entity: 'editor-asset' });
    });
  });

  describe('create-journal-assets-table (pivot)', () => {
    it('AC-9: UNIQUE(editor_asset_id): an asset can be linked to one journal only', async () => {
      const { up } = await loadJournalAssets();
      await up();
      const all = emitted().join(' ; ');
      expect(all).toMatch(/UNIQUE\s*\(\s*"?editor_asset_id"?\s*\)/i);
      // Not a composite (journal_id, editor_asset_id) unique, which would allow a second journal.
      expect(all).not.toMatch(/UNIQUE\s*\([^)]*journal_id[^)]*editor_asset_id[^)]*\)/i);
      expect(all).not.toMatch(/UNIQUE\s*\([^)]*editor_asset_id[^)]*journal_id[^)]*\)/i);
    });

    it('AC-13: journal_id references journals ON DELETE CASCADE (pivot only) and editor_asset_id cascades from editor_assets', async () => {
      const { up } = await loadJournalAssets();
      await up();
      const create = emitted().find((s) => /CREATE TABLE.*journal_assets/i.test(s))!;
      expect(create).toBeDefined();
      expect(create).toMatch(/REFERENCES "?journals"?\s*\("?id"?\)[^,]*ON DELETE CASCADE/i);
      expect(create).toMatch(/REFERENCES "?editor_assets"?\s*\("?id"?\)[^,]*ON DELETE CASCADE/i);
      expect(create).toMatch(/"?journal_id"?[^,]*NOT NULL/i);
      expect(create).toMatch(/"?editor_asset_id"?[^,]*NOT NULL/i);
      // The pivot carries no user_id (ownership lives on editor_assets / journals).
      expect(create).not.toMatch(/\buser_id\b/i);
    });

    it('indexes journal_id', async () => {
      const { up } = await loadJournalAssets();
      await up();
      expect(emitted().some((s) => /CREATE INDEX.*idx_journal_assets_journal.*journal_assets.*journal_id/i.test(s))).toBe(true);
    });

    it('down drops only journal_assets', async () => {
      const { down } = await loadJournalAssets();
      await down();
      const sql = emitted();
      expect(sql.some((s) => /DROP TABLE.*journal_assets/i.test(s))).toBe(true);
      expect(sql.some((s) => /DROP TABLE.*editor_assets/i.test(s))).toBe(false);
    });
  });
});
