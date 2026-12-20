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

const MERGES = [
  ['Process', 'Behind the Scenes'],
  ['Case Study', 'Behind the Scenes'],
  ['Gear & Tools', 'Behind the Scenes'],
  ['Opinion', 'Essay'],
  ['POV', 'Essay'],
  ['Travel & Location', 'Field Notes'],
];

const loadMigration = () =>
  import('../../migrations/2026-12-19-17-15-12-077-retire-redundant-journal-categories');

describe('retire-redundant-journal-categories migration (AC-8, AC-9, AC-10)', () => {
  beforeEach(() => {
    mockQuery.mockReset().mockResolvedValue({ rows: [] });
  });

  const run = async () => {
    const { up } = await loadMigration();
    await up();
    const calls = mockQuery.mock.calls;
    return calls.map(([sql, params]) => ({
      sql: collapse(String(sql)),
      params: params as unknown,
    }));
  };

  it('AC-8: up() emits a single statement (atomic) with the six merge pairs as parameters', async () => {
    const calls = await run();
    expect(calls).toHaveLength(1);
    const flat = (calls[0].params as unknown[]).flat();
    expect(flat).toEqual(MERGES.flat());
    for (let i = 1; i <= 12; i++) expect(calls[0].sql).toContain(`$${i}`);
    expect(calls[0].sql).not.toContain('$13');
  });

  it('AC-8: names are never inlined in SQL (parameterised only)', async () => {
    const [{ sql }] = await run();
    for (const [retired, target] of MERGES) {
      expect(sql).not.toContain(retired);
      expect(sql).not.toContain(target);
    }
  });

  it('AC-8: copies links to the target with ON CONFLICT DO NOTHING', async () => {
    const [{ sql }] = await run();
    expect(sql).toContain('INSERT INTO journal_categories (journal_id, category_id)');
    expect(sql).toContain('ON CONFLICT (journal_id, category_id) DO NOTHING');
  });

  it('AC-8: matches both ends by name and type JOURNAL, never by id', async () => {
    const [{ sql }] = await run();
    expect(sql).toContain("r.name = m.retired_name AND r.type = 'JOURNAL'");
    expect(sql).toContain("t.name = m.target_name AND t.type = 'JOURNAL'");
    // the only id literals allowed are joins from the computed pairs
    expect(sql).not.toMatch(/\bid\s*=\s*\d+/);
    expect(sql).not.toMatch(/\bid\s+IN\s*\(\s*\d/);
  });

  it('AC-8/AC-10: only pairs where both ends exist are processed (inner joins), never deletes without a target', async () => {
    const [{ sql }] = await run();
    expect(sql).toMatch(/FROM merge_map m JOIN categories r .* JOIN categories t /);
    expect(sql).not.toMatch(/LEFT JOIN/i);
    // every DELETE is driven by the pairs CTE
    const deletes = sql.match(/DELETE FROM \w+ WHERE \w+ (?:IN) \(SELECT retired_id FROM pairs\)/g);
    expect(deletes).toHaveLength(3);
  });

  it('AC-8: copy is defined before the deletes, and deletes links, translations, then categories', async () => {
    const [{ sql }] = await run();
    const copy = sql.indexOf('INSERT INTO journal_categories');
    const delLinks = sql.indexOf('DELETE FROM journal_categories');
    const delTr = sql.indexOf('DELETE FROM category_translations');
    const delCat = sql.indexOf('DELETE FROM categories');
    expect(copy).toBeGreaterThan(-1);
    expect(copy).toBeLessThan(delLinks);
    expect(delLinks).toBeLessThan(delTr);
    expect(delTr).toBeLessThan(delCat);
  });

  it('AC-9: never deletes journals and does not touch journals without a retired category', async () => {
    const [{ sql }] = await run();
    expect(sql).not.toMatch(/DELETE FROM journals\b/);
    expect(sql).not.toMatch(/UPDATE /);
    expect(sql).not.toMatch(/TRUNCATE|DROP /i);
    // link deletion is scoped to retired ids only
    expect(sql).toContain('DELETE FROM journal_categories WHERE category_id IN (SELECT retired_id FROM pairs)');
  });

  it('AC-10: kept categories and A11STUDIO are never in the merge map as retired', async () => {
    const [{ params }] = await run();
    const retired = (params as string[]).filter((_, i) => i % 2 === 0);
    for (const kept of ['Tutorial', 'Behind the Scenes', 'Essay', 'Interview', 'Exhibition & Review', 'Field Notes', 'Business & Practice', 'News & Updates', 'A11STUDIO']) {
      expect(retired).not.toContain(kept);
    }
  });

  it('AC-10: a second up() emits the same statement (idempotent by construction)', async () => {
    const first = await run();
    mockQuery.mockClear();
    const second = await run();
    expect(second).toEqual(first);
  });

  it('AC-10: down() is a no-op that emits no SQL', async () => {
    const { down } = await loadMigration();
    await down();
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
