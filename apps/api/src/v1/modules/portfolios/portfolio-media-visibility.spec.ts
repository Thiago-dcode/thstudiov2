import type { Mock } from 'vitest';
import type { PortfolioFullSchema } from '@repo/common-lib/schemas/portfolio';
import { RequestService } from 'src/common/services/request.service';
import { PortfolioRepository } from './portfolio.repository';

const row = (media: Partial<PortfolioFullSchema>): PortfolioFullSchema => ({
  id: 3,
  slug: 'dusk',
  title: 'Dusk',
  user_id: 7,
  u_id: 7,
  username: 'ana',
  pm_position: 0,
  ...media,
} as PortfolioFullSchema);

const ACTIVE = row({ m_id: 11, m_is_active: true });
const PRIVATE = row({ m_id: 12, m_is_active: false, pm_position: 1 });

/**
 * The owner's editor loads switched-off media too and needs `is_active` to mark them. Public full
 * reads keep filtering them in SQL and keep their media shape (no `is_active`).
 */
describe('PortfolioRepository full read — media is_active', () => {
  const setup = (rows: PortfolioFullSchema[]) => {
    const wheres: unknown[][] = [];
    const query: Record<string, Mock> = {};
    query.where = vi.fn((...args: unknown[]) => {
      wheres.push(args);
      return query;
    });
    for (const method of ['rawSelect', 'join', 'groupBy', 'orderBy']) {
      query[method] = vi.fn(() => query);
    }
    query.get = vi.fn().mockResolvedValue(rows);
    const repository = new PortfolioRepository({ pagination: null, language: 'en' } as unknown as RequestService);
    vi.spyOn(repository as never, 'query').mockReturnValue(query as never);
    const mediaActiveFilters = () => wheres.filter(([column]) => column === 'media.is_active');
    return { repository, mediaActiveFilters };
  };

  it('owner editor read returns private media with is_active false and does not filter them', async () => {
    const { repository, mediaActiveFilters } = setup([ACTIVE, PRIVATE]);

    const portfolio = await repository.getBySlug('dusk', 7, { includeInactive: true });

    expect(mediaActiveFilters()).toEqual([]);
    expect(portfolio?.media.map(({ id, is_active }) => ({ id, is_active }))).toEqual([
      { id: 11, is_active: true },
      { id: 12, is_active: false },
    ]);
  });

  it('public read by slug still filters inactive media and adds no is_active', async () => {
    const { repository, mediaActiveFilters } = setup([ACTIVE]);

    const portfolio = await repository.getBySlug('dusk', 7);

    expect(mediaActiveFilters()).toEqual([['media.is_active', '=', true]]);
    expect(portfolio?.media).toHaveLength(1);
    expect(portfolio?.media[0]).not.toHaveProperty('is_active');
  });

  it('public full read by id and the featured read keep the filter and the shape', async () => {
    for (const read of ['getFullById', 'getFeatured'] as const) {
      const { repository, mediaActiveFilters } = setup([ACTIVE]);

      const portfolio = read === 'getFullById' ? await repository.getFullById(3) : await repository.getFeatured();

      expect(mediaActiveFilters()).toEqual([['media.is_active', '=', true]]);
      expect(portfolio?.media[0]).not.toHaveProperty('is_active');
    }
  });
});
