import { getClient } from '@repo/database';
import { logBuffer } from '@repo/backend-lib/config/logging';
import { runHealthChecks } from '../health.js';
import { getRedis } from '../redis.js';

vi.mock('@repo/database', () => ({ getClient: vi.fn() }));
vi.mock('../redis.js', () => ({ getRedis: vi.fn() }));

const ping = vi.fn();
const query = vi.fn();

describe('runHealthChecks', () => {
  beforeEach(() => {
    vi.spyOn(logBuffer, 'add').mockImplementation(() => undefined);
    vi.mocked(getRedis).mockReturnValue({ ping } as never);
    vi.mocked(getClient).mockReturnValue({ query } as never);
    ping.mockResolvedValue('PONG');
    query.mockResolvedValue({});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is healthy when Redis and the database answer', async () => {
    expect(await runHealthChecks()).toEqual({
      healthy: true,
      checks: { redis: 'ok', database: 'ok' },
    });
  });

  it('fails only the check that is down, and logs it', async () => {
    query.mockRejectedValue(new Error('refused'));

    expect(await runHealthChecks()).toEqual({
      healthy: false,
      checks: { redis: 'ok', database: 'fail' },
    });
    expect(logBuffer.add).toHaveBeenCalledTimes(1);
  });

  it('fails the check, instead of throwing, when a client was never initialized', async () => {
    vi.mocked(getRedis).mockImplementation(() => {
      throw new Error('Redis is not initialized');
    });

    expect((await runHealthChecks()).checks.redis).toBe('fail');
  });

  it('gives up on a probe that hangs', async () => {
    vi.useFakeTimers();
    ping.mockReturnValue(new Promise(() => undefined));

    const result = runHealthChecks();
    await vi.advanceTimersByTimeAsync(3100);

    expect((await result).checks).toEqual({ redis: 'fail', database: 'ok' });
  });
});
