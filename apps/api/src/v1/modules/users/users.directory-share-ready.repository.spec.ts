import type { Mock } from 'vitest';
import { artistShareReadySql } from '@repo/common-lib/utils/artist-share-ready';
import { UserRepository } from './users.repository';

/**
 * The `/artists` directory lists only share-ready artists: the same rule as the profile's
 * `noindex`, the sitemap and the directory-open count. The rule is a WHERE on the one query the
 * page and its pagination count both read, so totals match the rows.
 */
describe('UserRepository.findAllArtists share-ready gate', () => {
  const setup = () => {
    const calls: [string, unknown[]][] = [];
    const query: Record<string, Mock> = {};
    for (const method of [
      'select',
      'where',
      'whereIn',
      'whereGroup',
      'join',
      'orderBy',
      'limit',
      'offset',
      'withinRadius',
      'orderByDistance',
    ]) {
      query[method] = vi.fn((...args: unknown[]) => {
        calls.push([method, args]);
        return query;
      });
    }
    query.count = vi.fn(async (...args: unknown[]) => {
      calls.push(['count', args]);
      return 0;
    });
    query.get = vi.fn(async () => {
      calls.push(['get', []]);
      return [];
    });
    const repository = new UserRepository({ language: 'EN', pagination: null } as never);
    vi.spyOn(repository as never, 'query').mockReturnValue(query as never);
    const shareReadyWheres = () =>
      calls.filter(([method, [column]]) => method === 'where' && String(column).includes('sr_u'));
    return { repository, calls, shareReadyWheres };
  };

  it('filters on artistShareReadySql for the users table', async () => {
    const { repository, shareReadyWheres } = setup();

    await repository.findAllArtists({} as never);

    expect(shareReadyWheres()).toEqual([
      ['where', [`(${artistShareReadySql('users.id')})`, '=', true]],
    ]);
  });

  it('applies the gate before the pagination count and the page read', async () => {
    const { repository, calls } = setup();

    await repository.findAllArtists({ search: 'ada' } as never);

    const gate = calls.findIndex(([method, [column]]) => method === 'where' && String(column).includes('sr_u'));
    const count = calls.findIndex(([method]) => method === 'count');
    const get = calls.findIndex(([method]) => method === 'get');
    expect(gate).toBeGreaterThanOrEqual(0);
    expect(gate).toBeLessThan(count);
    expect(gate).toBeLessThan(get);
  });

  it('the share-ready rule requires a public, non-empty portfolio or collection', () => {
    const sql = artistShareReadySql('users.id').replace(/\s+/g, ' ');
    expect(sql).toContain('sr_u.id = users.id');
    expect(sql).toContain('sr_p.is_indexable = true');
    expect(sql).toContain('sr_c.is_indexable = true');
    expect(sql).toContain('hv_pm_m.is_active = true');
    expect(sql).toContain('hv_cm_m.is_active = true');
    expect(sql).toMatch(/\) OR EXISTS \( SELECT 1 FROM collections sr_c/);
  });
});
