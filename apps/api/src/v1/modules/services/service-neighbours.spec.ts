jest.mock('@repo/backend-lib/services/payment-service/stripe', () => ({
  stripe: {},
  stripeWebhookSecret: '',
}));

import { Query } from '@repo/database/facades';
import { RequestService } from 'src/common/services/request.service';
import { ServiceRepository } from './service.repository';

const flat = (sql: string) => sql.replace(/\s+/g, ' ').trim();

const repo = () => new ServiceRepository({ pagination: undefined } as unknown as RequestService);

/** The DB client is the only mock. */
const mockRows = (nextRow: unknown, prevRow: unknown) =>
  jest.spyOn(Query, 'raw').mockImplementation((async (sql: string) => {
    const row = flat(sql).includes('s.position ASC') ? nextRow : prevRow;
    return { rows: row ? [row] : [] };
  }) as never);

describe('ServiceRepository.getNeighbours', () => {
  afterEach(() => jest.restoreAllMocks());

  it('AC-7: runs two queries, each with params [id] and the listed-service predicate', async () => {
    const raw = mockRows(undefined, undefined);
    await repo().getNeighbours(42);
    expect(raw).toHaveBeenCalledTimes(2);
    for (const [sql, params] of raw.mock.calls as unknown as [string, unknown[]][]) {
      expect(params).toEqual([42]);
      expect(flat(sql)).toContain(ServiceRepository.LISTED_SERVICE_PREDICATE);
      expect(sql).not.toContain('$2');
    }
  });

  it('AC-5: only the active + unblocked predicate; no price, show_price or indexable rule', async () => {
    const raw = mockRows(undefined, undefined);
    await repo().getNeighbours(1);
    for (const [sql] of raw.mock.calls as unknown as [string][]) {
      const s = flat(sql);
      expect(s).toContain('s.blocked_at IS NULL AND s.is_active = true');
      expect(s).not.toContain('price');
      expect(s).not.toContain('is_indexable');
    }
  });

  it('AC-1: selects id, slug, title and thumbnail from services', async () => {
    const raw = mockRows(undefined, undefined);
    await repo().getNeighbours(1);
    for (const [sql] of raw.mock.calls as unknown as [string][]) {
      expect(flat(sql).startsWith('SELECT s.id, s.slug, s.title, s.thumbnail FROM services s ')).toBe(true);
    }
  });

  it('AC-4: one query is the next keyset and the other the prev keyset (list order)', async () => {
    const raw = mockRows(undefined, undefined);
    await repo().getNeighbours(1);
    const sqls = (raw.mock.calls as unknown as [string][]).map(([s]) => flat(s));
    expect(sqls.some((s) => s.includes('ORDER BY s.position ASC, s.created_at DESC, s.id DESC'))).toBe(true);
    expect(sqls.some((s) => s.includes('ORDER BY s.position DESC, s.created_at ASC, s.id ASC'))).toBe(true);
  });

  it('AC-1: returns the found rows (unsigned paths) as next/prev', async () => {
    const n = { id: 2, slug: 'n', title: 'N', thumbnail: 'a/n.jpg' };
    const p = { id: 3, slug: 'p', title: 'P', thumbnail: null };
    mockRows(n, p);
    await expect(repo().getNeighbours(1)).resolves.toEqual({ next: n, prev: p });
  });

  it('AC-1: an empty result becomes null on each side independently', async () => {
    const p = { id: 3, slug: 'p', title: 'P', thumbnail: null };
    mockRows(undefined, p);
    await expect(repo().getNeighbours(1)).resolves.toEqual({ next: null, prev: p });
    jest.restoreAllMocks();
    mockRows(p, undefined);
    await expect(repo().getNeighbours(1)).resolves.toEqual({ next: p, prev: null });
    jest.restoreAllMocks();
    mockRows(undefined, undefined);
    await expect(repo().getNeighbours(1)).resolves.toEqual({ next: null, prev: null });
  });
});
