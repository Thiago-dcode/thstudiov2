import type { Mock } from 'vitest';
import {
  artistShareReadySql,
  PUBLIC_PROFILE_ROLE_NAMES,
} from '@repo/common-lib/utils/artist-share-ready';
import { UserRepository } from '../users.repository';

/**
 * The `/artists` directory lists only share-ready artists: the same rule as the profile's
 * `noindex`, the sitemap and the directory-open count. The rule is a WHERE on the one query the
 * page and its pagination count both read, so totals match the rows. Callers like header search
 * may pass `is_share_ready: false` to bypass the share-ready gate while keeping account-visibility
 * and public-role filters intact.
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

  it('AC-3: filters on artistShareReadySql for the users table when is_share_ready is omitted', async () => {
    const { repository, shareReadyWheres } = setup();

    await repository.findAllArtists({} as never);

    expect(shareReadyWheres()).toEqual([
      ['where', [`(${artistShareReadySql('users.id')})`, '=', true]],
    ]);
  });

  it('AC-3: filters on artistShareReadySql when is_share_ready is true', async () => {
    const { repository, shareReadyWheres } = setup();

    await repository.findAllArtists({ is_share_ready: true } as never);

    expect(shareReadyWheres()).toEqual([
      ['where', [`(${artistShareReadySql('users.id')})`, '=', true]],
    ]);
  });

  it('AC-4: omits artistShareReadySql when is_share_ready is false while keeping account visibility and role filters', async () => {
    const { repository, calls, shareReadyWheres } = setup();

    await repository.findAllArtists({ is_share_ready: false, search: 'ada' } as never);

    expect(shareReadyWheres()).toEqual([]);
    expect(calls).toContainEqual(['where', ['users.banned', '=', false]]);
    expect(calls).toContainEqual(['where', ['users.is_active', '=', true]]);
    expect(calls).toContainEqual(['where', ['users.deletion_requested_at', 'IS', null]]);
    expect(calls).toContainEqual(['whereIn', ['roles.name', [...PUBLIC_PROFILE_ROLE_NAMES]]]);
  });

  it.each([
    ['omitted', { search: 'ada' }],
    ['true', { search: 'ada', is_share_ready: true }],
  ])(
    'AC-3: applies the share-ready gate before the pagination count and the page read when is_share_ready is %s',
    async (_label, filters) => {
      const { repository, calls } = setup();

      await repository.findAllArtists(filters as never);

      const gate = calls.findIndex(([method, [column]]) => method === 'where' && String(column).includes('sr_u'));
      const count = calls.findIndex(([method]) => method === 'count');
      const get = calls.findIndex(([method]) => method === 'get');
      expect(gate).toBeGreaterThanOrEqual(0);
      expect(gate).toBeLessThan(count);
      expect(gate).toBeLessThan(get);
    },
  );

  it('AC-2: the share-ready rule requires a public, non-empty portfolio or collection and no addresses clause', () => {
    const sql = artistShareReadySql('users.id').replace(/\s+/g, ' ');
    expect(sql).toContain('sr_u.id = users.id');
    expect(sql).toContain('sr_p.is_indexable = true');
    expect(sql).toContain('sr_c.is_indexable = true');
    expect(sql).toContain('hv_pm_m.is_active = true');
    expect(sql).toContain('hv_cm_m.is_active = true');
    expect(sql).toMatch(/\) OR EXISTS \( SELECT 1 FROM collections sr_c/);
    expect(sql).not.toContain('addresses');
    expect(sql).not.toContain('sr_a');
  });
});
