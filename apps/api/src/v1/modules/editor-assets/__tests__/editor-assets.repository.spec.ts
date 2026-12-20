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
});
