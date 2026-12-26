import { UserCollectionService } from '../user-collection.service';
import { CollectionRepository } from '../../collections/collection.repository';
import { UserRepository } from '../../users/users.repository';
import { Helpers } from 'src/common/services/helpers.service';
import { PublicViewerService } from 'src/common/services/public-viewer.service';

const collection = (over: Record<string, unknown> = {}) => ({
  id: 5,
  user_id: 7,
  slug: 'cur',
  title: 'Cur',
  is_active: true,
  blocked_at: null,
  media: [],
  ...over,
});

const next = { id: 6, slug: 'n', title: 'N' };
const prev = { id: 4, slug: 'p', title: 'P' };

const build = (opts: {
  user?: unknown;
  collection?: unknown;
  canSeeHidden?: boolean;
  neighbours?: { next: unknown; prev: unknown };
}) => {
  const collectionRepository = {
    getPublicBySlug: vi.fn().mockResolvedValue(opts.collection ?? null),
    getTagsByCollectionId: vi.fn().mockResolvedValue([]),
    getNeighbours: vi.fn().mockResolvedValue(opts.neighbours ?? { next, prev }),
  };
  const svc = new UserCollectionService(
    collectionRepository as unknown as CollectionRepository,
    {
      findByUsernameCompact: vi.fn().mockResolvedValue(opts.user === undefined ? { id: 7, username: 'ana' } : opts.user),
    } as unknown as UserRepository,
    { getAsset: vi.fn(async (p: string) => `signed:${p}`) } as unknown as Helpers,
    { canSeeHidden: vi.fn().mockResolvedValue(opts.canSeeHidden ?? false) } as unknown as PublicViewerService,
  );
  return { svc, collectionRepository };
};

describe('UserCollectionService.getByUsername neighbours', () => {
  it('AC-1: flag on merges next and prev into the full collection', async () => {
    const { svc, collectionRepository } = build({ collection: collection() });
    const res = (await svc.getByUsername('ana', 'cur', { withNeighbours: true })) as Record<string, unknown>;
    expect(collectionRepository.getNeighbours).toHaveBeenCalledWith(5);
    expect(res.next).toEqual(next);
    expect(res.prev).toEqual(prev);
    expect(res).toMatchObject({ id: 5, slug: 'cur', media: [], tags: [] });
  });

  it('AC-1: a null side stays null', async () => {
    const { svc } = build({ collection: collection(), neighbours: { next: null, prev } });
    const res = (await svc.getByUsername('ana', 'cur', { withNeighbours: true })) as Record<string, unknown>;
    expect(res.next).toBeNull();
    expect(res.prev).toEqual(prev);
  });

  it('AC-2: flag off (default) returns today payload: no next/prev keys, repository not called', async () => {
    const { svc, collectionRepository } = build({ collection: collection() });
    const res = await svc.getByUsername('ana', 'cur');
    expect(res).not.toHaveProperty('next');
    expect(res).not.toHaveProperty('prev');
    expect(collectionRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-2: an explicit withNeighbours false behaves like the default', async () => {
    const { svc, collectionRepository } = build({ collection: collection() });
    const res = await svc.getByUsername('ana', 'cur', { withNeighbours: false });
    expect(res).not.toHaveProperty('next');
    expect(collectionRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-6: unknown username returns null and never asks for neighbours', async () => {
    const { svc, collectionRepository } = build({ user: null, collection: collection() });
    await expect(svc.getByUsername('ghost', 'cur', { withNeighbours: true })).resolves.toBeNull();
    expect(collectionRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-6: unknown slug returns null and never asks for neighbours', async () => {
    const { svc, collectionRepository } = build({ collection: null });
    await expect(svc.getByUsername('ana', 'nope', { withNeighbours: true })).resolves.toBeNull();
    expect(collectionRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-6: an inactive collection for a non-owner returns null and never asks for neighbours', async () => {
    const { svc, collectionRepository } = build({ collection: collection({ is_active: false }), canSeeHidden: false });
    await expect(svc.getByUsername('ana', 'cur', { withNeighbours: true })).resolves.toBeNull();
    expect(collectionRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-6: a blocked collection for a non-owner returns null and never asks for neighbours', async () => {
    const { svc, collectionRepository } = build({
      collection: collection({ blocked_at: new Date() }),
      canSeeHidden: false,
    });
    await expect(svc.getByUsername('ana', 'cur', { withNeighbours: true })).resolves.toBeNull();
    expect(collectionRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-6: the owner previewing an inactive collection gets neighbours computed from that collection id', async () => {
    const { svc, collectionRepository } = build({
      collection: collection({ is_active: false, id: 9 }),
      canSeeHidden: true,
    });
    const res = (await svc.getByUsername('ana', 'cur', { withNeighbours: true })) as Record<string, unknown>;
    expect(collectionRepository.getNeighbours).toHaveBeenCalledWith(9);
    expect(res.prev).toEqual(prev);
  });
});
