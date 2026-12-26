import { PortfolioService } from '../portfolio.service';
import { RequestService } from 'src/common/services/request.service';

const OWNER = 7;

const build = () => {
  const repository = {
    getAll: vi.fn().mockResolvedValue([]),
    getAllForOwner: vi.fn().mockResolvedValue([
      { id: 1, thumbnail: 'a.jpg', has_visible_media: true },
      { id: 2, thumbnail: null, has_visible_media: false },
    ]),
  };
  const requestService = { log: () => new Proxy({}, { get: () => vi.fn() }), user: { id: OWNER } };
  const helpers = { getAsset: vi.fn(async (p: string) => `signed:${p}`) };
  const publicViewer = { canSeeHidden: vi.fn() };
  const service = new PortfolioService(
    repository as never,
    requestService as unknown as RequestService,
    {} as never,
    { emit: vi.fn() } as never,
    helpers as never,
    {} as never,
    {} as never,
    publicViewer as never,
    {} as never,
    { assertCategoriesAllowedForUser: vi.fn().mockResolvedValue([]) } as never,
  );
  return { service, repository, publicViewer };
};

describe('PortfolioService.findAllForOwner (GET /portfolios/mine)', () => {
  it('AC-11: reads the caller\'s portfolios through the owner read, never the public list', async () => {
    const { service, repository, publicViewer } = build();
    await service.findAllForOwner({} as never);
    expect(repository.getAllForOwner).toHaveBeenCalledWith(OWNER, expect.anything());
    expect(repository.getAll).not.toHaveBeenCalled();
    expect(publicViewer.canSeeHidden).not.toHaveBeenCalled();
  });

  it('AC-11: a user_id query param cannot retarget it', async () => {
    const { service, repository } = build();
    await service.findAllForOwner({ user_id: 99 } as never);
    const [userId] = repository.getAllForOwner.mock.calls[0];
    expect(userId).toBe(OWNER);
  });

  it('AC-11: returns empty portfolios with has_visible_media and signed thumbnails', async () => {
    const { service } = build();
    expect(await service.findAllForOwner({} as never)).toEqual([
      { id: 1, thumbnail: 'signed:a.jpg', has_visible_media: true },
      { id: 2, thumbnail: null, has_visible_media: false },
    ]);
  });
});
