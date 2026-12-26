import { ValidationPipe } from '@nestjs/common';
import { UserPortfolioService } from '../user-portfolio.service';
import { IndexPortfolioRequest } from '../requests/index-portfolio.request';
import { PortfolioRepository } from '../../portfolios/portfolio.repository';
import { UserRepository } from '../../users/users.repository';
import { CollectionService } from '../../collections/collection.service';
import { Helpers } from 'src/common/services/helpers.service';
import { PublicViewerService } from 'src/common/services/public-viewer.service';

const build = (canSeeHidden: boolean) => {
  const portfolioRepository = { getAll: vi.fn().mockResolvedValue([]) };
  const svc = new UserPortfolioService(
    portfolioRepository as unknown as PortfolioRepository,
    { findByUsernameCompact: vi.fn().mockResolvedValue({ id: 7, username: 'ana' }) } as unknown as UserRepository,
    {} as unknown as CollectionService,
    { getAsset: vi.fn() } as unknown as Helpers,
    { canSeeHidden: vi.fn().mockResolvedValue(canSeeHidden) } as unknown as PublicViewerService,
  );
  return { svc, portfolioRepository };
};

describe('UserPortfolioService by-username visibility', () => {
  it('AC-2: ignores a forged user_id for an anonymous viewer', async () => {
    const { svc, portfolioRepository } = build(false);
    await svc.getAllByUsername('ana', { user_id: 99 } as never);
    expect(portfolioRepository.getAll).toHaveBeenCalledWith(expect.objectContaining({ user_id: 7 }));
  });

  it('AC-2: ignores a forged user_id for the owner', async () => {
    const { svc, portfolioRepository } = build(true);
    await svc.getAllByUsername('ana', { user_id: 99 } as never);
    expect(portfolioRepository.getAll).toHaveBeenCalledWith(expect.objectContaining({ user_id: 7 }));
  });

  it('AC-3: anonymous viewers keep the public filters despite is_active/blocked/user_id filters', async () => {
    const { svc, portfolioRepository } = build(false);
    await svc.getAllByUsername('ana', { user_id: 99, is_active: false, blocked: true } as never);
    expect(portfolioRepository.getAll).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 7, is_active: true, blocked: false }),
    );
  });

  it('AC-4: the owner gets no public filters and only their own id', async () => {
    const { svc, portfolioRepository } = build(true);
    await svc.getAllByUsername('ana');
    expect(portfolioRepository.getAll).toHaveBeenCalledWith({ user_id: 7 });
  });

  it('AC-4: the owner may still narrow with their own filters', async () => {
    const { svc, portfolioRepository } = build(true);
    await svc.getAllByUsername('ana', { user_id: 99, is_active: false } as never);
    expect(portfolioRepository.getAll).toHaveBeenCalledWith({ user_id: 7, is_active: false });
  });

  it('AC-6: the request DTO strips user_id through the real ValidationPipe config', async () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true });
    const out = await pipe.transform(
      { user_id: '99', is_active: 'true' },
      { type: 'query', metatype: IndexPortfolioRequest },
    );
    expect(out).not.toHaveProperty('user_id');
    expect(out.is_active).toBe(true);
  });
});

/** The empty-media rule has no owner exception on public routes (D3); the owner edits through `getForOwner`. */
describe('UserPortfolioService empty portfolio: public read vs owner read', () => {
  const EMPTY = { id: 3, slug: 'dusk', user_id: 7, is_active: true, blocked_at: null, thumbnail: null, media: [], collections: [] };

  const buildSlug = (canSeeHidden: boolean) => {
    const portfolioRepository = {
      // What the repository answers for an empty portfolio: null on the public read, the row for the owner.
      getPublicBySlug: vi.fn().mockResolvedValue(null),
      getBySlugForOwner: vi.fn().mockResolvedValue({ ...EMPTY }),
      getNeighbours: vi.fn().mockResolvedValue({ next: null, prev: null }),
    };
    const collectionService = {
      findPortfolioCollections: vi.fn().mockResolvedValue([]),
      findPortfolioCollectionsForOwner: vi.fn().mockResolvedValue([{ id: 30, media: [] }]),
    };
    const publicViewer = { canSeeHidden: vi.fn().mockResolvedValue(canSeeHidden) };
    const svc = new UserPortfolioService(
      portfolioRepository as unknown as PortfolioRepository,
      { findByUsernameCompact: vi.fn().mockResolvedValue({ id: 7, username: 'ana' }) } as unknown as UserRepository,
      collectionService as unknown as CollectionService,
      { getAsset: vi.fn(async (p: string) => `signed:${p}`) } as unknown as Helpers,
      publicViewer as unknown as PublicViewerService,
    );
    return { svc, portfolioRepository, collectionService };
  };

  it.each([
    ['an anonymous visitor', false],
    ['the owner', true],
  ])('AC-2: the public slug read returns null for %s', async (_who, canSeeHidden) => {
    const { svc, portfolioRepository } = buildSlug(canSeeHidden);
    expect(await svc.getByUsername('ana', 'dusk')).toBeNull();
    expect(await svc.getByUsername('ana', 'dusk', { withNeighbours: true })).toBeNull();
    expect(portfolioRepository.getPublicBySlug).toHaveBeenCalledWith('dusk', 7);
    expect(portfolioRepository.getBySlugForOwner).not.toHaveBeenCalled();
    expect(portfolioRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-13: getForOwner returns the empty portfolio with every attached collection (owner variant)', async () => {
    const { svc, portfolioRepository, collectionService } = buildSlug(false);
    const portfolio = await svc.getForOwner(7, 'dusk');
    expect(portfolioRepository.getBySlugForOwner).toHaveBeenCalledWith('dusk', 7);
    expect(portfolioRepository.getPublicBySlug).not.toHaveBeenCalled();
    expect(collectionService.findPortfolioCollectionsForOwner).toHaveBeenCalledWith(3);
    expect(collectionService.findPortfolioCollections).not.toHaveBeenCalled();
    expect(portfolio).toMatchObject({ id: 3, media: [], collections: [{ id: 30, media: [] }] });
  });

  it('AC-2: a non-empty portfolio still comes back with its collections and neighbours', async () => {
    const { svc, portfolioRepository, collectionService } = buildSlug(false);
    portfolioRepository.getPublicBySlug.mockResolvedValue({ ...EMPTY, media: [{ id: 11, thumbnail: 't' }] });
    portfolioRepository.getNeighbours.mockResolvedValue({ next: { id: 4, slug: 'n', title: 'N', thumbnail: null }, prev: null });
    collectionService.findPortfolioCollections.mockResolvedValue([{ id: 31, media: [{ id: 1 }] }]);
    const portfolio = await svc.getByUsername('ana', 'dusk', { withNeighbours: true });
    expect(portfolio).toMatchObject({
      id: 3,
      media: [{ id: 11, thumbnail: 'signed:t' }],
      collections: [{ id: 31 }],
      next: { id: 4 },
      prev: null,
    });
  });
});
