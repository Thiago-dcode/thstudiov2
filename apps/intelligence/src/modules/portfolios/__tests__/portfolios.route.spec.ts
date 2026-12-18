import { authHeaders, TEST_JWT_SECRET } from '../../../__tests__/auth-token.js';
import { createApp } from '../../../core/app.js';
import { portfoliosService } from '../portfolios.service.js';

vi.mock('@repo/database/repositories/user-sessions', () => ({
  UserSessionsRepository: class {
    hasActiveSession = async () => true;
  },
}));

describe('portfolios routes', () => {
  beforeEach(() => {
    vi.stubEnv('JWT_SECRET', TEST_JWT_SECRET);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('serves GET /api/v1/portfolios/:id through the app', async () => {
    const findById = vi
      .spyOn(portfoliosService, 'findById')
      .mockResolvedValue({ id: 'p1' });

    const res = await createApp().request('/api/v1/portfolios/p1', {
      headers: await authHeaders(),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { id: 'p1' } });
    expect(findById).toHaveBeenCalledWith('p1');
  });

  it('serves POST /api/v1/portfolios/:id/translate through the app', async () => {
    const translate = vi
      .spyOn(portfoliosService, 'translate')
      .mockResolvedValue({ id: 'p1' });

    const res = await createApp().request('/api/v1/portfolios/p1/translate', {
      method: 'POST',
      headers: await authHeaders(),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { id: 'p1' } });
    expect(translate).toHaveBeenCalledWith('p1');
  });
});
