jest.mock('@repo/backend-lib/services/payment-service/stripe', () => ({
  stripe: {},
  stripeWebhookSecret: '',
}));

import type { PortfolioSchema } from '@repo/common-lib/schemas/portfolio';
import { RequestService } from 'src/common/services/request.service';
import { PortfolioRepository } from './portfolio.repository';

type Call = [method: string, ...args: unknown[]];

/** Chainable QueryBuilder stand-in: records calls, `first` resolves `row`. */
const recorder = (row: unknown) => {
  const calls: Call[] = [];
  const query: unknown = new Proxy(
    {},
    {
      get: (_t, method: string) => {
        if (method === 'then') return undefined;
        return (...args: unknown[]) => {
          calls.push([method, ...args]);
          return method === 'first' ? Promise.resolve(row) : query;
        };
      },
    },
  );
  return { query, calls };
};

/** next query is built first (getNeighbours calls getNext before getPrev). */
const build = (nextRow: unknown, prevRow: unknown) => {
  const repository = new PortfolioRepository({ pagination: undefined } as unknown as RequestService);
  const next = recorder(nextRow);
  const prev = recorder(prevRow);
  const queue = [next, prev];
  jest.spyOn(repository as unknown as { query: () => unknown }, 'query').mockImplementation(() => queue.shift()!.query);
  return { repository, next: next.calls, prev: prev.calls };
};

const find = (calls: Call[], method: string) => calls.filter(([m]) => m === method).map(([, ...a]) => a);
const orderBys = (calls: Call[]) => find(calls, 'orderBy').map(([c, d]) => `${c} ${d}`);

const current: Pick<PortfolioSchema, 'id' | 'user_id' | 'position'> = { id: 50, user_id: 7, position: 10 };

describe('PortfolioRepository.getNeighbours', () => {
  it('AC-5: both queries scope to the artist and apply the public predicate, selecting only id/slug/title/thumbnail', async () => {
    const { repository, next, prev } = build(undefined, undefined);
    await repository.getNeighbours(current);
    for (const calls of [next, prev]) {
      const wheres = find(calls, 'where');
      expect(wheres).toContainEqual(['user_id', 7]);
      expect(wheres).toContainEqual(['is_active', true]);
      expect(wheres).toContainEqual(['blocked_at', null]);
      expect(find(calls, 'select')[0][0]).toEqual([
        'portfolios.id',
        'portfolios.slug',
        'portfolios.title',
        'portfolios.thumbnail',
      ]);
      expect(find(calls, 'first')).toHaveLength(1);
    }
  });

  it('AC-6: next is the keyset after (position, id DESC): position >= p and (position > p or id < current.id), order position ASC, id DESC', async () => {
    const { repository, next } = build(undefined, undefined);
    await repository.getNeighbours(current);
    expect(find(next, 'where')).toContainEqual(['position', '>=', 10]);
    expect(find(next, 'whereGroup')[0][0]).toEqual([
      ['position', '>', 10, 'where'],
      ['id', '<', 50, 'orWhere'],
    ]);
    expect(orderBys(next)).toEqual(['position ASC', 'id DESC']);
  });

  it('AC-6: prev is the mirror: position <= p and (position < p or id > current.id), order position DESC, id ASC', async () => {
    const { repository, prev } = build(undefined, undefined);
    await repository.getNeighbours(current);
    expect(find(prev, 'where')).toContainEqual(['position', '<=', 10]);
    expect(find(prev, 'whereGroup')[0][0]).toEqual([
      ['position', '<', 10, 'where'],
      ['id', '>', 50, 'orWhere'],
    ]);
    expect(orderBys(prev)).toEqual(['position DESC', 'id ASC']);
  });

  it('AC-6: ties on equal position are resolved by id, never skipped (equal-position rows reachable via the id branch)', async () => {
    // Walk a list of 4 portfolios all at the default position 999, public order = id DESC: 40, 30, 20, 10.
    // Evaluate the generated keyset predicate in memory against that list.
    const rows = [10, 20, 30, 40].map((id) => ({ id, position: 999 }));
    const pick = (calls: Call[]) => {
      const [, op, p] = find(calls, 'where').find(([c]) => c === 'position')! as [string, string, number];
      const [group] = find(calls, 'whereGroup')[0] as [Array<[string, string, number, string]>];
      const ops: Record<string, (a: number, b: number) => boolean> = {
        '>': (a, b) => a > b,
        '<': (a, b) => a < b,
      };
      return rows.filter((r) => {
        const base = op === '>=' ? r.position >= p : r.position <= p;
        return base && group.some(([col, o, v]) => ops[o]((r as Record<string, number>)[col], v));
      });
    };

    const seen: number[] = [40];
    let cur = { id: 40, user_id: 7, position: 999 };
    for (let i = 0; i < 5; i++) {
      const { repository, next } = build(undefined, undefined);
      await repository.getNeighbours(cur);
      const candidates = pick(next).sort((a, b) => b.id - a.id); // position ASC, id DESC
      if (!candidates.length) break;
      cur = { ...candidates[0], user_id: 7 };
      seen.push(cur.id);
    }
    expect(seen).toEqual([40, 30, 20, 10]);
  });

  it('AC-1/AC-3: returns the found rows as next/prev', async () => {
    const n = { id: 1, slug: 'n', title: 'N', thumbnail: null };
    const p = { id: 2, slug: 'p', title: 'P', thumbnail: 'x' };
    const { repository } = build(n, p);
    await expect(repository.getNeighbours(current)).resolves.toEqual({ next: n, prev: p });
  });

  it('AC-3: maps an undefined row to null on each side independently', async () => {
    const p = { id: 2, slug: 'p', title: 'P', thumbnail: null };
    expect(await build(undefined, p).repository.getNeighbours(current)).toEqual({ next: null, prev: p });
    expect(await build(p, undefined).repository.getNeighbours(current)).toEqual({ next: p, prev: null });
    expect(await build(undefined, undefined).repository.getNeighbours(current)).toEqual({
      next: null,
      prev: null,
    });
  });

  it('AC-5: the current portfolio is excluded by the keyset (strict id comparison on ties, no id equality branch)', async () => {
    const { repository, next, prev } = build(undefined, undefined);
    await repository.getNeighbours(current);
    const ops = [...(find(next, 'whereGroup')[0][0] as string[][]), ...(find(prev, 'whereGroup')[0][0] as string[][])].map((g) => g[1]);
    expect(ops).toEqual(['>', '<', '<', '>']);
    expect(ops).not.toContain('>=');
    expect(ops).not.toContain('<=');
  });
});
