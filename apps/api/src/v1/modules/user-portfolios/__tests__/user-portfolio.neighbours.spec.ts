import { UserPortfolioService } from '../user-portfolio.service';
import { PortfolioRepository } from '../../portfolios/portfolio.repository';
import { UserRepository } from '../../users/users.repository';
import { CollectionService } from '../../collections/collection.service';
import { Helpers } from 'src/common/services/helpers.service';
import { PublicViewerService } from 'src/common/services/public-viewer.service';

const portfolio = (over: Record<string, unknown> = {}) => ({
  id: 5,
  user_id: 7,
  slug: 'cur',
  title: 'Cur',
  thumbnail: null,
  position: 3,
  is_active: true,
  blocked_at: null,
  media: [],
  ...over,
});

const build = (opts: {
  user?: unknown;
  portfolio?: unknown;
  canSeeHidden?: boolean;
  neighbours?: { next: unknown; prev: unknown };
}) => {
  const portfolioRepository = {
    getPublicBySlug: vi.fn().mockResolvedValue(opts.portfolio ?? null),
    getNeighbours: vi.fn().mockResolvedValue(opts.neighbours ?? { next: null, prev: null }),
  };
  const helpers = { getAsset: vi.fn(async (p: string) => `signed:${p}`) };
  const svc = new UserPortfolioService(
    portfolioRepository as unknown as PortfolioRepository,
    {
      findByUsernameCompact: vi.fn().mockResolvedValue(opts.user === undefined ? { id: 7 } : opts.user),
    } as unknown as UserRepository,
    { findPortfolioCollections: vi.fn().mockResolvedValue([]) } as unknown as CollectionService,
    helpers as unknown as Helpers,
    { canSeeHidden: vi.fn().mockResolvedValue(opts.canSeeHidden ?? false) } as unknown as PublicViewerService,
  );
  return { svc, portfolioRepository, helpers };
};

describe('UserPortfolioService.getByUsername neighbours', () => {
  it('AC-1: a public portfolio carries signed next and prev', async () => {
    const { svc, portfolioRepository, helpers } = build({
      portfolio: portfolio(),
      neighbours: {
        next: { id: 6, slug: 'n', title: 'N', thumbnail: 'n.jpg' },
        prev: { id: 4, slug: 'p', title: 'P', thumbnail: 'p.jpg' },
      },
    });
    const res = await svc.getByUsername('ana', 'cur', { withNeighbours: true });
    expect(portfolioRepository.getNeighbours).toHaveBeenCalledWith(expect.objectContaining({ id: 5, user_id: 7, position: 3 }));
    expect(res.next).toEqual({ id: 6, slug: 'n', title: 'N', thumbnail: 'signed:n.jpg' });
    expect(res.prev).toEqual({ id: 4, slug: 'p', title: 'P', thumbnail: 'signed:p.jpg' });
    expect(helpers.getAsset).toHaveBeenCalledWith('n.jpg');
    expect(helpers.getAsset).toHaveBeenCalledWith('p.jpg');
  });

  it('AC-3: null at either end stays null; a neighbour without thumbnail passes through unsigned', async () => {
    const bare = { id: 6, slug: 'n', title: 'N', thumbnail: null };
    const { svc, helpers } = build({ portfolio: portfolio(), neighbours: { next: bare, prev: null } });
    const res = await svc.getByUsername('ana', 'cur', { withNeighbours: true });
    expect(res.next).toEqual(bare);
    expect(res.prev).toBeNull();
    expect(helpers.getAsset).not.toHaveBeenCalled();
  });

  it('AC-4: a lone portfolio yields next and prev both null', async () => {
    const { svc } = build({ portfolio: portfolio() });
    const res = await svc.getByUsername('ana', 'cur', { withNeighbours: true });
    expect(res.next).toBeNull();
    expect(res.prev).toBeNull();
  });

  it('AC-1: still returns the rest of the full portfolio', async () => {
    const { svc } = build({ portfolio: portfolio() });
    const res = await svc.getByUsername('ana', 'cur', { withNeighbours: true });
    expect(res).toMatchObject({ id: 5, slug: 'cur', collections: [] });
  });

  it('AC-2: flag off (default) returns today payload: no next/prev keys, neighbours never read or signed', async () => {
    const { svc, portfolioRepository, helpers } = build({
      portfolio: portfolio(),
      neighbours: { next: { id: 6, slug: 'n', title: 'N', thumbnail: 'n.jpg' }, prev: null },
    });
    const res = await svc.getByUsername('ana', 'cur');
    expect(res).toMatchObject({ id: 5, slug: 'cur', collections: [] });
    expect(res).not.toHaveProperty('next');
    expect(res).not.toHaveProperty('prev');
    expect(portfolioRepository.getNeighbours).not.toHaveBeenCalled();
    expect(helpers.getAsset).not.toHaveBeenCalled();
  });

  it('AC-2: an explicit withNeighbours false behaves like the default', async () => {
    const { svc, portfolioRepository } = build({ portfolio: portfolio() });
    const res = await svc.getByUsername('ana', 'cur', { withNeighbours: false });
    expect(res).not.toHaveProperty('next');
    expect(portfolioRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-7: unknown username returns null and never asks for neighbours', async () => {
    const { svc, portfolioRepository } = build({ user: null, portfolio: portfolio() });
    await expect(svc.getByUsername('ghost', 'cur')).resolves.toBeNull();
    expect(portfolioRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-7: unknown slug returns null and never asks for neighbours', async () => {
    const { svc, portfolioRepository } = build({ portfolio: null });
    await expect(svc.getByUsername('ana', 'nope')).resolves.toBeNull();
    expect(portfolioRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-7: an inactive portfolio for a non-owner returns null and never asks for neighbours', async () => {
    const { svc, portfolioRepository } = build({ portfolio: portfolio({ is_active: false }), canSeeHidden: false });
    await expect(svc.getByUsername('ana', 'cur')).resolves.toBeNull();
    expect(portfolioRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-5: a blocked portfolio for a non-owner returns null and never asks for neighbours', async () => {
    const { svc, portfolioRepository } = build({
      portfolio: portfolio({ blocked_at: new Date() }),
      canSeeHidden: false,
    });
    await expect(svc.getByUsername('ana', 'cur')).resolves.toBeNull();
    expect(portfolioRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-7: the owner previewing an inactive portfolio gets neighbours computed from that portfolio', async () => {
    const prev = { id: 4, slug: 'p', title: 'P', thumbnail: null };
    const { svc, portfolioRepository } = build({
      portfolio: portfolio({ is_active: false, id: 9, position: 12 }),
      canSeeHidden: true,
      neighbours: { next: null, prev },
    });
    const res = await svc.getByUsername('ana', 'cur', { withNeighbours: true });
    expect(portfolioRepository.getNeighbours).toHaveBeenCalledWith(expect.objectContaining({ id: 9, user_id: 7, position: 12 }));
    expect(res.prev).toEqual(prev);
    expect(res.next).toBeNull();
  });
});
