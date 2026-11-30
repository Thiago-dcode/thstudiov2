import { UserServiceService } from './user-service.service';
import { ServiceRepository } from '../services/service.repository';
import { UserRepository } from '../users/users.repository';
import { Helpers } from 'src/common/services/helpers.service';
import { PublicViewerService } from 'src/common/services/public-viewer.service';

const portfolio = (over: Record<string, unknown> = {}) => ({
  id: 9,
  slug: 'p',
  title: 'P',
  is_active: true,
  blocked_at: null,
  ...over,
});

const service = (over: Record<string, unknown> = {}) => ({
  id: 5,
  user_id: 7,
  slug: 'cur',
  title: 'Cur',
  thumbnail: null,
  is_active: true,
  blocked_at: null,
  portfolio: portfolio(),
  ...over,
});

const build = (opts: { service: unknown; canSeeHidden?: boolean }) => {
  const canSeeHidden = jest.fn().mockResolvedValue(opts.canSeeHidden ?? false);
  const svc = new UserServiceService(
    { getBySlug: jest.fn().mockResolvedValue(opts.service) } as unknown as ServiceRepository,
    { findByUsernameCompact: jest.fn().mockResolvedValue({ id: 7, username: 'ana' }) } as unknown as UserRepository,
    { getAsset: jest.fn(async (p: string) => `signed:${p}`) } as unknown as Helpers,
    { canSeeHidden } as unknown as PublicViewerService,
  );
  return { svc, canSeeHidden };
};

describe('UserServiceService: related portfolio visibility', () => {
  it('keeps a public related portfolio without asking who the viewer is', async () => {
    const { svc, canSeeHidden } = build({ service: service() });
    const res = await svc.getByUsername('ana', 'cur');
    expect(res?.portfolio).toMatchObject({ id: 9, slug: 'p' });
    expect(canSeeHidden).not.toHaveBeenCalled();
  });

  const hiddenCases: [string, Record<string, unknown>][] = [
    ['inactive', { is_active: false }],
    ['blocked', { blocked_at: new Date('2026-11-01') }],
  ];
  for (const [label, over] of hiddenCases) {
    it(`drops a ${label} related portfolio for a visitor, but still returns the service`, async () => {
      const { svc } = build({ service: service({ portfolio: portfolio(over) }) });
      const res = await svc.getByUsername('ana', 'cur');
      expect(res).toMatchObject({ id: 5, slug: 'cur' });
      expect(res?.portfolio).toBeUndefined();
    });
  }

  it('keeps a hidden related portfolio for the owner or an admin (the editor needs it)', async () => {
    const { svc } = build({ service: service({ portfolio: portfolio({ is_active: false }) }), canSeeHidden: true });
    expect((await svc.getById(7, 'cur'))?.portfolio).toMatchObject({ id: 9, is_active: false });
  });

  it('a service with no related portfolio is unaffected', async () => {
    const { svc, canSeeHidden } = build({ service: service({ portfolio: undefined }) });
    const res = await svc.getByUsername('ana', 'cur');
    expect(res).toMatchObject({ id: 5 });
    expect(res?.portfolio).toBeUndefined();
    expect(canSeeHidden).not.toHaveBeenCalled();
  });

  it('a hidden service is still a 404 for a visitor (checked once, before the portfolio rule)', async () => {
    const { svc, canSeeHidden } = build({
      service: service({ is_active: false, portfolio: portfolio({ is_active: false }) }),
    });
    expect(await svc.getByUsername('ana', 'cur')).toBeNull();
    expect(canSeeHidden).toHaveBeenCalledTimes(1);
  });
});
