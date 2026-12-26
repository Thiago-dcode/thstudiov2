import { CollectionService } from '../collection.service';
import { RequestService } from 'src/common/services/request.service';

const OWNER = 7;

const build = () => {
  const repository = {
    getAll: vi.fn().mockResolvedValue([]),
    getAllForOwner: vi.fn().mockResolvedValue([
      { id: 5, has_visible_media: true, media: [{ id: 27, thumbnail: 'a.jpg' }] },
      { id: 4, has_visible_media: false, media: [] },
    ]),
    getPortfolioCollections: vi.fn().mockResolvedValue([]),
    getPortfolioCollectionsForOwner: vi.fn().mockResolvedValue([{ id: 3, media: [] }]),
  };
  const requestService = { log: () => new Proxy({}, { get: () => vi.fn() }), user: { id: OWNER } };
  const helpers = { getAsset: vi.fn(async (p: string) => `signed:${p}`) };
  const publicViewer = { canSeeHidden: vi.fn() };
  const service = new CollectionService(
    repository as never,
    requestService as unknown as RequestService,
    {} as never,
    helpers as never,
    publicViewer as never,
    { emit: vi.fn() } as never,
    {} as never,
  );
  return { service, repository, publicViewer };
};

describe('CollectionService owner reads', () => {
  it('AC-12: findAllForOwner reads the caller\'s collections through the owner read, never the public list', async () => {
    const { service, repository, publicViewer } = build();
    await service.findAllForOwner({ paginated: true, page: 2, per_page: 10, is_active: true, blocked: false, is_highlight: true } as never);
    expect(repository.getAllForOwner).toHaveBeenCalledWith(
      OWNER,
      expect.objectContaining({ paginated: true, page: 2, per_page: 10, is_active: true, blocked: false, is_highlight: true }),
    );
    expect(repository.getAll).not.toHaveBeenCalled();
    expect(publicViewer.canSeeHidden).not.toHaveBeenCalled();
  });

  it('AC-12: a user_id query param cannot retarget it', async () => {
    const { service, repository } = build();
    await service.findAllForOwner({ user_id: 99 } as never);
    expect(repository.getAllForOwner.mock.calls[0][0]).toBe(OWNER);
  });

  it('AC-12: returns empty collections (media []) with has_visible_media, covers signed', async () => {
    const { service } = build();
    expect(await service.findAllForOwner({} as never)).toEqual([
      { id: 5, has_visible_media: true, media: [{ id: 27, thumbnail: 'signed:a.jpg' }] },
      { id: 4, has_visible_media: false, media: [] },
    ]);
  });

  it('AC-13: findPortfolioCollectionsForOwner uses the owner variant (empty attached collections kept)', async () => {
    const { service, repository } = build();
    expect(await service.findPortfolioCollectionsForOwner(1)).toEqual([{ id: 3, media: [] }]);
    expect(repository.getPortfolioCollectionsForOwner).toHaveBeenCalledWith(1);
    expect(repository.getPortfolioCollections).not.toHaveBeenCalled();
  });
});
