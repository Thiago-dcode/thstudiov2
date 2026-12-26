import type { Mock } from 'vitest';
import type { PortfolioFullSchema } from '@repo/common-lib/schemas/portfolio';
import { RequestService } from 'src/common/services/request.service';
import { PortfolioRepository } from '../portfolio.repository';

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
 *
 * Media filters live in the media LEFT JOIN's ON clause, never in WHERE: a WHERE on `media.*` would
 * drop the portfolio row itself whenever it has no visible media.
 */
describe('PortfolioRepository full read — media is_active', () => {
  const setup = (rows: PortfolioFullSchema[]) => {
    const wheres: unknown[][] = [];
    const joins: unknown[][] = [];
    const query: Record<string, Mock> = {};
    query.where = vi.fn((...args: unknown[]) => {
      wheres.push(args);
      return query;
    });
    query.join = vi.fn((...args: unknown[]) => {
      joins.push(args);
      return query;
    });
    for (const method of ['rawSelect', 'groupBy', 'orderBy']) {
      query[method] = vi.fn(() => query);
    }
    query.get = vi.fn().mockResolvedValue(rows);
    const repository = new PortfolioRepository({ pagination: null, language: 'en' } as unknown as RequestService);
    vi.spyOn(repository as never, 'query').mockReturnValue(query as never);
    const mediaOn = () => String(joins.find(([, table]) => table === 'media')?.[4] ?? '');
    const mediaWheres = () => wheres.filter(([column]) => String(column).startsWith('media.'));
    return { repository, mediaOn, mediaWheres };
  };

  it('owner editor read returns private media with is_active false and does not filter them', async () => {
    const { repository, mediaOn, mediaWheres } = setup([ACTIVE, PRIVATE]);

    const portfolio = await repository.getBySlugForOwner('dusk', 7);

    expect(mediaWheres()).toEqual([]);
    expect(mediaOn()).not.toContain('media.is_active');
    expect(mediaOn()).toContain('media.requested_to_delete_at IS NULL');
    expect(portfolio?.media.map(({ id, is_active }) => ({ id, is_active }))).toEqual([
      { id: 11, is_active: true },
      { id: 12, is_active: false },
    ]);
  });

  it('public read by slug still filters inactive media and adds no is_active', async () => {
    const { repository, mediaOn, mediaWheres } = setup([ACTIVE]);

    const portfolio = await repository.getPublicBySlug('dusk', 7);

    expect(mediaWheres()).toEqual([]);
    expect(mediaOn()).toContain('media.is_active = true');
    expect(portfolio?.media).toHaveLength(1);
    expect(portfolio?.media[0]).not.toHaveProperty('is_active');
  });

  it('public full read by id and the featured read keep the filter and the shape', async () => {
    for (const read of ['getFullById', 'getFeatured'] as const) {
      const { repository, mediaOn, mediaWheres } = setup([ACTIVE]);

      const portfolio = read === 'getFullById' ? await repository.getFullById(3) : await repository.getFeatured();

      expect(mediaWheres()).toEqual([]);
      expect(mediaOn()).toContain('media.is_active = true');
      expect(portfolio?.media[0]).not.toHaveProperty('is_active');
    }
  });

  it('a portfolio whose media are all hidden still loads in the owner editor, with an empty gallery', async () => {
    const { repository } = setup([row({ m_id: null })]);

    const portfolio = await repository.getBySlugForOwner('dusk', 7);

    expect(portfolio).toMatchObject({ id: 3, slug: 'dusk' });
    expect(portfolio?.media).toEqual([]);
  });

  it('the featured read skips a featured portfolio with no visible media', async () => {
    const empty = row({ id: 9, slug: 'empty', m_id: null });
    const { repository } = setup([empty, ACTIVE]);

    const portfolio = await repository.getFeatured();

    expect(portfolio?.id).toBe(3);
  });

  it('the featured read is null when no featured portfolio has visible media', async () => {
    const { repository } = setup([row({ m_id: null })]);

    expect(await repository.getFeatured()).toBeNull();
  });
});
