import { ValidationPipe } from '@nestjs/common';
import { UserCollectionService } from '../user-collection.service';
import { IndexUserCollectionRequest } from '../requests/index-user-collection.request';
import { CollectionRepository } from '../../collections/collection.repository';
import { UserRepository } from '../../users/users.repository';
import { Helpers } from 'src/common/services/helpers.service';
import { PublicViewerService } from 'src/common/services/public-viewer.service';

const build = (canSeeHidden: boolean) => {
  const collectionRepository = { getAll: vi.fn().mockResolvedValue([]) };
  const svc = new UserCollectionService(
    collectionRepository as unknown as CollectionRepository,
    { findByUsernameCompact: vi.fn().mockResolvedValue({ id: 7, username: 'ana' }) } as unknown as UserRepository,
    { getAsset: vi.fn() } as unknown as Helpers,
    { canSeeHidden: vi.fn().mockResolvedValue(canSeeHidden) } as unknown as PublicViewerService,
  );
  return { svc, collectionRepository };
};

describe('UserCollectionService by-username visibility', () => {
  it('AC-1: ignores a forged user_id for an anonymous viewer', async () => {
    const { svc, collectionRepository } = build(false);
    await svc.getAllByUsername('ana', { user_id: 99 } as never);
    expect(collectionRepository.getAll).toHaveBeenCalledWith(expect.objectContaining({ user_id: 7 }));
  });

  it('AC-1: ignores a forged user_id for the owner', async () => {
    const { svc, collectionRepository } = build(true);
    await svc.getAllByUsername('ana', { user_id: 99 } as never);
    expect(collectionRepository.getAll).toHaveBeenCalledWith(expect.objectContaining({ user_id: 7 }));
  });

  it('AC-3: anonymous viewers keep the public filters despite is_active/blocked/user_id filters', async () => {
    const { svc, collectionRepository } = build(false);
    await svc.getAllByUsername('ana', { user_id: 99, is_active: false, blocked: true } as never);
    expect(collectionRepository.getAll).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 7, is_active: true, blocked: false }),
    );
  });

  it('AC-4: the owner gets no public filters and only their own id', async () => {
    const { svc, collectionRepository } = build(true);
    await svc.getAllByUsername('ana');
    expect(collectionRepository.getAll).toHaveBeenCalledWith({ user_id: 7 });
  });

  it('AC-4: the owner may still narrow with their own filters', async () => {
    const { svc, collectionRepository } = build(true);
    await svc.getAllByUsername('ana', { user_id: 99, is_active: false } as never);
    expect(collectionRepository.getAll).toHaveBeenCalledWith({ user_id: 7, is_active: false });
  });

  it('AC-6: the request DTO strips user_id through the real ValidationPipe config', async () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true });
    const out = await pipe.transform(
      { user_id: '99', is_active: 'true' },
      { type: 'query', metatype: IndexUserCollectionRequest },
    );
    expect(out).not.toHaveProperty('user_id');
    expect(out.is_active).toBe(true);
  });
});

/** The empty-media rule has no owner exception on public routes (D3); the owner edits through `getForOwner`. */
describe('UserCollectionService empty collection: public read vs owner read', () => {
  const EMPTY = { id: 4, slug: 'dusk', user_id: 7, is_active: true, blocked_at: null, media: [] };

  const buildSlug = (canSeeHidden: boolean) => {
    const collectionRepository = {
      getPublicBySlug: vi.fn().mockResolvedValue(null),
      getBySlugForOwner: vi.fn().mockResolvedValue({ ...EMPTY }),
      getNeighbours: vi.fn().mockResolvedValue({ next: null, prev: null }),
      getTagsByCollectionId: vi.fn().mockResolvedValue([]),
    };
    const svc = new UserCollectionService(
      collectionRepository as unknown as CollectionRepository,
      { findByUsernameCompact: vi.fn().mockResolvedValue({ id: 7, username: 'ana' }) } as unknown as UserRepository,
      { getAsset: vi.fn(async (p: string) => `signed:${p}`) } as unknown as Helpers,
      { canSeeHidden: vi.fn().mockResolvedValue(canSeeHidden) } as unknown as PublicViewerService,
    );
    return { svc, collectionRepository };
  };

  it.each([
    ['an anonymous visitor', false],
    ['the owner', true],
  ])('AC-3: both public slug reads (by username and by user id) return null for %s', async (_who, canSeeHidden) => {
    const { svc, collectionRepository } = buildSlug(canSeeHidden);
    expect(await svc.getByUsername('ana', 'dusk')).toBeNull();
    expect(await svc.getByUsername('ana', 'dusk', { withNeighbours: true })).toBeNull();
    expect(await svc.getById(7, 'dusk')).toBeNull();
    expect(collectionRepository.getPublicBySlug).toHaveBeenCalledWith('dusk', 7);
    expect(collectionRepository.getBySlugForOwner).not.toHaveBeenCalled();
    expect(collectionRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-14: getForOwner returns the empty collection through the owner read', async () => {
    const { svc, collectionRepository } = buildSlug(false);
    const collection = await svc.getForOwner(7, 'dusk');
    expect(collectionRepository.getBySlugForOwner).toHaveBeenCalledWith('dusk', 7);
    expect(collectionRepository.getPublicBySlug).not.toHaveBeenCalled();
    expect(collection).toMatchObject({ id: 4, media: [] });
  });
});
