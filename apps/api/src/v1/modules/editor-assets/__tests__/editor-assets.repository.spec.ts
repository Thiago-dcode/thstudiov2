import type { Mock } from 'vitest';
import { Query } from '@repo/database/facades';
import { EditorAssetsRepository } from '../editor-assets.repository';

vi.mock('@repo/database/facades', () => ({
  Query: {
    table: vi.fn(),
    raw: vi.fn(),
  },
}));

const sql = (q: unknown) => String(q).replace(/\s+/g, ' ').trim();

describe('EditorAssetsRepository (tiptap-image-upload)', () => {
  let repository: EditorAssetsRepository;

  beforeEach(() => {
    (Query.raw as Mock).mockReset().mockResolvedValue({ rows: [] });
    repository = new EditorAssetsRepository();
  });

  it('AC-8: findOwnedByPublicId is scoped by public_id AND user_id', async () => {
    (Query.raw as Mock).mockResolvedValueOnce({ rows: [{ id: 1, public_id: 'p', path: 'k' }] });
    await expect(repository.findOwnedByPublicId(7, 'p')).resolves.toEqual({ id: 1, public_id: 'p', path: 'k' });
    const [q, params] = (Query.raw as Mock).mock.calls[0];
    expect(sql(q)).toMatch(/FROM editor_assets WHERE public_id = \$1 AND user_id = \$2/);
    expect(params).toEqual(['p', 7]);
  });

  it('AC-8: findOwnedByPublicId returns null when nothing matches', async () => {
    await expect(repository.findOwnedByPublicId(7, 'p')).resolves.toBeNull();
  });

  it('AC-13: deleteByIds deletes editor_assets rows by id and returns the count', async () => {
    (Query.raw as Mock).mockResolvedValueOnce({ rows: [{ id: 1 }, { id: 2 }] });
    await expect(repository.deleteByIds([1, 2])).resolves.toBe(2);
    const [q, params] = (Query.raw as Mock).mock.calls[0];
    expect(sql(q)).toMatch(/DELETE FROM editor_assets WHERE id = ANY\(\$1/);
    expect(params).toEqual([[1, 2]]);
  });

  it('deleteByIds with no ids runs no query', async () => {
    await expect(repository.deleteByIds([])).resolves.toBe(0);
    expect(Query.raw).not.toHaveBeenCalled();
  });

  it('AC-6: upsertSeoTranslations runs a parameterized INSERT ... ON CONFLICT (editor_asset_id, lang) DO UPDATE', async () => {
    await repository.upsertSeoTranslations(42, [
      { lang: 'EN', alt_text: 'A ceramic vase' },
      { lang: 'ES', alt_text: 'Un jarrón de cerámica' },
    ]);

    expect(Query.raw).toHaveBeenCalledTimes(1);
    const [q, params] = (Query.raw as Mock).mock.calls[0];
    const text = sql(q);
    expect(text).toMatch(/INSERT INTO editor_asset_seo_translations/i);
    expect(text).toMatch(/ON CONFLICT\s*\(\s*editor_asset_id\s*,\s*lang\s*\)\s*DO UPDATE/i);
    expect(text).toMatch(/alt_text\s*=\s*EXCLUDED\.alt_text/i);
    expect(text).toMatch(/updated_at\s*=\s*NOW\(\)/i);
    // Ensure values are parameterized rather than interpolated into SQL
    expect(text).not.toContain('A ceramic vase');
    expect(text).not.toContain('Un jarrón de cerámica');
    expect(params).toEqual([42, 'EN', 'A ceramic vase', 42, 'ES', 'Un jarrón de cerámica']);
  });

  it('AC-6: upsertSeoTranslations with an empty array is a no-op', async () => {
    await repository.upsertSeoTranslations(42, []);
    expect(Query.raw).not.toHaveBeenCalled();
  });
});
