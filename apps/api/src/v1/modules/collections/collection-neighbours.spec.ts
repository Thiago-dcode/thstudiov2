import { Query } from '@repo/database/facades';
import { RequestService } from 'src/common/services/request.service';
import { CollectionRepository } from './collection.repository';

const flat = (sql: string) => sql.replace(/\s+/g, ' ').trim();

const repo = () => new CollectionRepository({ pagination: undefined } as unknown as RequestService);

/** The DB client is the only mock. `next` is queried first, then `prev` (Promise.all order). */
const mockRows = (nextRow: unknown, prevRow: unknown) =>
  jest.spyOn(Query, 'raw').mockImplementation((async (sql: string) => {
    const isNext = flat(sql).includes('c.position ASC');
    const row = isNext ? nextRow : prevRow;
    return { rows: row ? [row] : [] };
  }) as never);

describe('CollectionRepository.getNeighbours', () => {
  afterEach(() => jest.restoreAllMocks());

  it('AC-7: runs two queries, each with params [id] and the listed-collection predicate', async () => {
    const raw = mockRows(undefined, undefined);
    await repo().getNeighbours(42);
    expect(raw).toHaveBeenCalledTimes(2);
    for (const [sql, params] of raw.mock.calls as unknown as [string, unknown[]][]) {
      expect(params).toEqual([42]);
      expect(flat(sql)).toContain(flat(CollectionRepository.LISTED_COLLECTION_PREDICATE));
      expect(sql).not.toContain('$2');
    }
  });

  it('AC-5: the predicate hides collections with no visible media (never a neighbour)', async () => {
    const raw = mockRows(undefined, undefined);
    await repo().getNeighbours(1);
    for (const [sql] of raw.mock.calls as unknown as [string][]) {
      const s = flat(sql);
      expect(s).toContain('c.is_active = true');
      expect(s).toContain('c.blocked_at IS NULL');
      expect(s).toContain('EXISTS');
      expect(s).toContain('lc_m.thumbnail IS NOT NULL');
      expect(s).toContain('lc_m.blocked_at IS NULL AND lc_m.is_active = true');
    }
  });

  it('AC-1: selects only id, slug, title; table is collections', async () => {
    const raw = mockRows(undefined, undefined);
    await repo().getNeighbours(1);
    for (const [sql] of raw.mock.calls as unknown as [string][]) {
      const s = flat(sql);
      expect(s.startsWith('SELECT c.id, c.slug, c.title FROM collections c ')).toBe(true);
      expect(s).not.toContain('c.thumbnail');
    }
  });

  it('AC-4: one query is the next keyset and the other the prev keyset (list order)', async () => {
    const raw = mockRows(undefined, undefined);
    await repo().getNeighbours(1);
    const sqls = (raw.mock.calls as unknown as [string][]).map(([s]) => flat(s));
    expect(sqls.some((s) => s.includes('ORDER BY c.position ASC, c.created_at DESC, c.id DESC'))).toBe(true);
    expect(sqls.some((s) => s.includes('ORDER BY c.position DESC, c.created_at ASC, c.id ASC'))).toBe(true);
  });

  it('AC-1: returns the found rows as next/prev', async () => {
    const n = { id: 2, slug: 'n', title: 'N' };
    const p = { id: 3, slug: 'p', title: 'P' };
    mockRows(n, p);
    await expect(repo().getNeighbours(1)).resolves.toEqual({ next: n, prev: p });
  });

  it('AC-1: an empty result becomes null on each side independently', async () => {
    const p = { id: 3, slug: 'p', title: 'P' };
    mockRows(undefined, p);
    await expect(repo().getNeighbours(1)).resolves.toEqual({ next: null, prev: p });
    jest.restoreAllMocks();
    mockRows(p, undefined);
    await expect(repo().getNeighbours(1)).resolves.toEqual({ next: p, prev: null });
    jest.restoreAllMocks();
    mockRows(undefined, undefined);
    await expect(repo().getNeighbours(1)).resolves.toEqual({ next: null, prev: null });
  });

  it('AC-1: also parses the pg-style [rows] array result', async () => {
    const n = { id: 2, slug: 'n', title: 'N' };
    jest.spyOn(Query, 'raw').mockResolvedValue([[n]] as never);
    const res = await repo().getNeighbours(1);
    expect(res.next).toEqual(n);
  });
});
