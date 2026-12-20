import type { Mock } from 'vitest';
import { Query } from '@repo/database/facades';
import { JournalAssetsRepository } from '../journal-assets.repository';

vi.mock('@repo/database/facades', () => ({
  Query: {
    table: vi.fn(),
    raw: vi.fn(),
  },
}));

const sql = (q: unknown) => String(q).replace(/\s+/g, ' ').trim();

describe('JournalAssetsRepository (tiptap-image-upload)', () => {
  let repository: JournalAssetsRepository;
  let builder: Record<string, Mock>;

  beforeEach(() => {
    builder = {
      insertAndGet: vi.fn().mockResolvedValue({ id: 1, journal_id: 12, editor_asset_id: 5 }),
      where: vi.fn().mockReturnThis(),
    };
    (Query.table as Mock).mockReset().mockReturnValue(builder);
    (Query.raw as Mock).mockReset().mockResolvedValue({ rows: [] });
    repository = new JournalAssetsRepository();
    vi.spyOn(repository as unknown as { query: () => unknown }, 'query').mockReturnValue(builder);
  });

  it('AC-9: link inserts (journal_id, editor_asset_id) into journal_assets', async () => {
    await repository.link(12, 5);
    expect((repository as unknown as { tableName: string }).tableName).toBe('journal_assets');
    expect(builder.insertAndGet).toHaveBeenCalledWith(['journal_id', 'editor_asset_id'], [12, 5]);
  });

  it('AC-9: a UNIQUE(editor_asset_id) violation from the DB propagates (no silent second link)', async () => {
    const unique = new Error('duplicate key value violates unique constraint "uq_journal_assets_editor_asset"');
    builder.insertAndGet.mockRejectedValueOnce(unique);
    await expect(repository.link(13, 5)).rejects.toBe(unique);
  });

  it('AC-2: countByJournal counts pivot rows of one journal', async () => {
    (Query.raw as Mock).mockResolvedValueOnce({ rows: [{ count: 60 }] });
    await expect(repository.countByJournal(12)).resolves.toBe(60);
    const [q, params] = (Query.raw as Mock).mock.calls[0];
    expect(sql(q)).toMatch(/FROM journal_assets WHERE journal_id = \$1/);
    expect(params).toEqual([12]);
  });

  it('AC-11: findByJournalAndPublicIds is ONE joined query scoped to the journal, columns qualified', async () => {
    const ids = ['a', 'b'];
    await repository.findByJournalAndPublicIds(12, ids);
    expect(Query.raw).toHaveBeenCalledTimes(1);
    const [q, params] = (Query.raw as Mock).mock.calls[0];
    const text = sql(q);
    expect(text).toMatch(/FROM journal_assets ja INNER JOIN editor_assets ea ON ea\.id = ja\.editor_asset_id/);
    expect(text).toMatch(/ja\.journal_id = \$1/);
    expect(text).toMatch(/ea\.public_id = ANY\(\$2/);
    // collision-prevention: id/public_id/created_at exist on both tables; none selected unqualified.
    const select = text.slice(text.indexOf('SELECT') + 6, text.indexOf('FROM')).split(',').map((c) => c.trim());
    for (const column of select) expect(column).toMatch(/^(ea|ja)\./);
    expect(select).not.toContain('ja.id');
    expect(select).not.toContain('ja.created_at');
    expect(params).toEqual([12, ids]);
  });

  it('AC-11: no ids means no query', async () => {
    await expect(repository.findByJournalAndPublicIds(12, [])).resolves.toEqual([]);
    expect(Query.raw).not.toHaveBeenCalled();
  });

  it('AC-13: findByJournal returns editor asset id, public id and stored path of the journal', async () => {
    (Query.raw as Mock).mockResolvedValueOnce({
      rows: [{ id: 5, public_id: 'p', path: 'users/u/journals/old-slug/assets/a.webp' }],
    });
    await expect(repository.findByJournal(12)).resolves.toEqual([
      { id: 5, public_id: 'p', path: 'users/u/journals/old-slug/assets/a.webp' },
    ]);
    const [q, params] = (Query.raw as Mock).mock.calls[0];
    expect(sql(q)).toMatch(/SELECT ea\.id, ea\.public_id, ea\.path FROM journal_assets ja INNER JOIN editor_assets ea/);
    expect(params).toEqual([12]);
  });

  it('AC-7: findByJournalAndPublicIdsWithAlt runs ONE joined query with COALESCE(t_req.alt_text, t_en.alt_text) AS alt_text and qualified columns', async () => {
    const ids = ['a', 'b'];
    await repository.findByJournalAndPublicIdsWithAlt(12, ids, 'ES');

    expect(Query.raw).toHaveBeenCalledTimes(1);
    const [q, params] = (Query.raw as Mock).mock.calls[0];
    const text = sql(q);
    expect(text).toMatch(/FROM journal_assets ja INNER JOIN editor_assets ea ON ea\.id = ja\.editor_asset_id/);
    expect(text).toMatch(/LEFT JOIN editor_asset_seo_translations t_req/i);
    expect(text).toMatch(/LEFT JOIN editor_asset_seo_translations t_en/i);
    expect(text).toMatch(/t_en\.lang = 'EN'/);
    expect(text).toMatch(/COALESCE\(t_req\.alt_text,\s*t_en\.alt_text\)\s+AS\s+alt_text/i);
    expect(text).toMatch(/ja\.journal_id = \$1/);
    expect(text).toMatch(/ea\.public_id = ANY\(\$2/);
    expect(params).toEqual([12, ids, 'ES']);
  });

  it('AC-7: findByJournalAndPublicIdsWithAlt normalizes lowercase/invalid language codes', async () => {
    await repository.findByJournalAndPublicIdsWithAlt(12, ['a'], 'pt');
    expect((Query.raw as Mock).mock.calls[0][1]).toEqual([12, ['a'], 'PT']);

    await repository.findByJournalAndPublicIdsWithAlt(12, ['a'], 'xx-invalid');
    expect((Query.raw as Mock).mock.calls[1][1]).toEqual([12, ['a'], 'EN']);
  });

  it('AC-7: findByJournalAndPublicIdsWithAlt with empty ids runs no query', async () => {
    await expect(repository.findByJournalAndPublicIdsWithAlt(12, [], 'ES')).resolves.toEqual([]);
    expect(Query.raw).not.toHaveBeenCalled();
  });
});
