import { UserServiceService } from './user-service.service';
import { ServiceRepository } from '../services/service.repository';
import { UserRepository } from '../users/users.repository';
import { Helpers } from 'src/common/services/helpers.service';
import { PublicViewerService } from 'src/common/services/public-viewer.service';

/** Same window as the service's own signing (24h, in seconds). */
const TTL = 60 * 60 * 24;

const service = (over: Record<string, unknown> = {}) => ({
  id: 5,
  user_id: 7,
  slug: 'cur',
  title: 'Cur',
  thumbnail: 'cur.jpg',
  is_active: true,
  blocked_at: null,
  ...over,
});

const build = (opts: {
  user?: unknown;
  service?: unknown;
  canSeeHidden?: boolean;
  neighbours?: { next: unknown; prev: unknown };
}) => {
  const serviceRepository = {
    getBySlug: jest.fn().mockResolvedValue(opts.service ?? null),
    getNeighbours: jest.fn().mockResolvedValue(opts.neighbours ?? { next: null, prev: null }),
  };
  const helpers = { getAsset: jest.fn(async (p: string) => `signed:${p}`) };
  const svc = new UserServiceService(
    serviceRepository as unknown as ServiceRepository,
    {
      findByUsernameCompact: jest.fn().mockResolvedValue(opts.user === undefined ? { id: 7, username: 'ana' } : opts.user),
    } as unknown as UserRepository,
    helpers as unknown as Helpers,
    { canSeeHidden: jest.fn().mockResolvedValue(opts.canSeeHidden ?? false) } as unknown as PublicViewerService,
  );
  return { svc, serviceRepository, helpers };
};

describe('UserServiceService.getByUsername neighbours', () => {
  it('AC-1: flag on signs both neighbour thumbnails with the 24h expiry', async () => {
    const { svc, serviceRepository, helpers } = build({
      service: service(),
      neighbours: {
        next: { id: 6, slug: 'n', title: 'N', thumbnail: 'n.jpg' },
        prev: { id: 4, slug: 'p', title: 'P', thumbnail: 'p.jpg' },
      },
    });
    const res = (await svc.getByUsername('ana', 'cur', { withNeighbours: true })) as Record<string, unknown>;
    expect(serviceRepository.getNeighbours).toHaveBeenCalledWith(5);
    expect(res.next).toEqual({ id: 6, slug: 'n', title: 'N', thumbnail: 'signed:n.jpg' });
    expect(res.prev).toEqual({ id: 4, slug: 'p', title: 'P', thumbnail: 'signed:p.jpg' });
    expect(helpers.getAsset).toHaveBeenCalledWith('n.jpg', { expireIn: TTL });
    expect(helpers.getAsset).toHaveBeenCalledWith('p.jpg', { expireIn: TTL });
  });

  it('AC-1: the service itself is still returned, with its own thumbnail signed', async () => {
    const { svc } = build({ service: service() });
    const res = await svc.getByUsername('ana', 'cur', { withNeighbours: true });
    expect(res).toMatchObject({ id: 5, slug: 'cur', thumbnail: 'signed:cur.jpg', next: null, prev: null });
  });

  it('AC-1: null sides stay null and a neighbour without a thumbnail passes through unsigned', async () => {
    const bare = { id: 6, slug: 'n', title: 'N', thumbnail: null };
    const { svc, helpers } = build({
      service: service({ thumbnail: null }),
      neighbours: { next: bare, prev: null },
    });
    const res = (await svc.getByUsername('ana', 'cur', { withNeighbours: true })) as Record<string, unknown>;
    expect(res.next).toEqual(bare);
    expect(res.prev).toBeNull();
    expect(helpers.getAsset).not.toHaveBeenCalled();
  });

  it('AC-2: flag off (default) returns today payload: no next/prev keys, repository not called', async () => {
    const { svc, serviceRepository } = build({ service: service() });
    const res = await svc.getByUsername('ana', 'cur');
    expect(res).not.toHaveProperty('next');
    expect(res).not.toHaveProperty('prev');
    expect(serviceRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-2: getById (the atelier editor path) never asks for neighbours', async () => {
    const { svc, serviceRepository } = build({ service: service() });
    const res = await svc.getById(7, 'cur');
    expect(res).not.toHaveProperty('next');
    expect(serviceRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-6: unknown username returns null and never asks for neighbours', async () => {
    const { svc, serviceRepository } = build({ user: null, service: service() });
    await expect(svc.getByUsername('ghost', 'cur', { withNeighbours: true })).resolves.toBeNull();
    expect(serviceRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-6: unknown slug returns null and never asks for neighbours', async () => {
    const { svc, serviceRepository } = build({ service: null });
    await expect(svc.getByUsername('ana', 'nope', { withNeighbours: true })).resolves.toBeNull();
    expect(serviceRepository.getNeighbours).not.toHaveBeenCalled();
  });

  it('AC-6: inactive and blocked services for a non-owner return null and never ask for neighbours', async () => {
    for (const over of [{ is_active: false }, { blocked_at: new Date() }]) {
      const { svc, serviceRepository } = build({ service: service(over), canSeeHidden: false });
      await expect(svc.getByUsername('ana', 'cur', { withNeighbours: true })).resolves.toBeNull();
      expect(serviceRepository.getNeighbours).not.toHaveBeenCalled();
    }
  });

  it('AC-6: the owner previewing an inactive service gets neighbours computed from that service id', async () => {
    const prev = { id: 4, slug: 'p', title: 'P', thumbnail: null };
    const { svc, serviceRepository } = build({
      service: service({ is_active: false, id: 9 }),
      canSeeHidden: true,
      neighbours: { next: null, prev },
    });
    const res = (await svc.getByUsername('ana', 'cur', { withNeighbours: true })) as Record<string, unknown>;
    expect(serviceRepository.getNeighbours).toHaveBeenCalledWith(9);
    expect(res.prev).toEqual(prev);
  });
});
