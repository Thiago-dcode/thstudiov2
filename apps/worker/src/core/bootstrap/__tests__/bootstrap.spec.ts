/**
 * Plan AC-53: bootstrap's failure modes. Without REDIS_URL it rejects with the same text before
 * touching anything; a rejection before step 5 (init, the admin port, a schedule) rejects
 * `bootstrap` and nothing after it runs (no consumer, no health server, no signal handler).
 * Boundaries: config, database, messaging ports, the health server.
 */
const order: string[] = vi.hoisted(() => []);
const state = vi.hoisted(() => ({
  redisUrl: 'redis://localhost:6379' as string | undefined,
  initError: undefined as Error | undefined,
  adminError: undefined as Error | undefined,
}));

vi.mock('@repo/common-lib/config', () => ({
  config: () => ({ redis: { url: state.redisUrl }, database: {}, backup: { cron: '0 0 * * *' } }),
}));
vi.mock('@repo/database', () => ({
  init: vi.fn(async () => {
    order.push('init');
    if (state.initError) throw state.initError;
  }),
  killClient: vi.fn(),
  getClient: vi.fn(),
}));
vi.mock('@repo/backend-lib/config/messaging', () => ({
  closeMessaging: vi.fn(),
  jobScheduler: () => 'scheduler',
  queueAdmin: () => ({
    setGlobalConcurrency: async (queue: { name: string }) => {
      order.push(`limit:${queue.name}`);
      if (state.adminError) throw state.adminError;
    },
  }),
}));
vi.mock('../../health/health-server', () => ({
  startHealthServer: vi.fn(() => {
    order.push('health');
    return { close: vi.fn() };
  }),
}));

import { bootstrap } from '../bootstrap';

const consumers = {
  queues: [{ name: 'media' }, { name: 'log' }] as never,
  start: () => {
    order.push('consumers.start');
    return [];
  },
};

describe('bootstrap failure modes (AC-53)', () => {
  let signals: string[];
  beforeEach(() => {
    order.length = 0;
    state.redisUrl = 'redis://localhost:6379';
    state.initError = undefined;
    state.adminError = undefined;
    signals = [];
    vi.spyOn(process, 'on').mockImplementation(((event: string) => {
      signals.push(event);
      return process;
    }) as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it('AC-53: without REDIS_URL it rejects with "REDIS_URL is required to start the worker" and touches nothing', async () => {
    state.redisUrl = undefined;
    await expect(bootstrap({ consumers, schedules: [] })).rejects.toThrow('REDIS_URL is required to start the worker');
    expect(order).toEqual([]);
    expect(signals).toEqual([]);
  });

  it('AC-53: an init failure rejects bootstrap; no limits, schedules, consumers, health or signals', async () => {
    state.initError = new Error('db down');
    const schedule = vi.fn(async () => void order.push('schedule'));
    await expect(bootstrap({ consumers, schedules: [schedule] })).rejects.toBe(state.initError);
    expect(order).toEqual(['init']);
    expect(schedule).not.toHaveBeenCalled();
    expect(signals).toEqual([]);
  });

  it('AC-53: an admin (global limit) failure rejects bootstrap before any schedule or consumer starts', async () => {
    state.adminError = new Error('redis refused');
    const schedule = vi.fn(async () => void order.push('schedule'));
    await expect(bootstrap({ consumers, schedules: [schedule] })).rejects.toBe(state.adminError);
    expect(order).not.toContain('schedule');
    expect(order).not.toContain('consumers.start');
    expect(order).not.toContain('health');
    expect(signals).toEqual([]);
  });

  it('AC-53: a schedule failure rejects bootstrap; later schedules and the consumers never run', async () => {
    const failure = new Error('upsert failed');
    const second = vi.fn(async () => void order.push('schedule:2'));
    await expect(
      bootstrap({
        consumers,
        schedules: [async () => { order.push('schedule:1'); throw failure; }, second],
      }),
    ).rejects.toBe(failure);
    expect(second).not.toHaveBeenCalled();
    expect(order).not.toContain('consumers.start');
    expect(signals).toEqual([]);
  });

  it('AC-53: the happy path runs init -> limits -> schedules in order -> consumers -> health, then registers SIGTERM and SIGINT', async () => {
    await bootstrap({
      consumers,
      schedules: [async (s) => void order.push(`schedule:1:${String(s)}`), async (s) => void order.push(`schedule:2:${String(s)}`)],
    });
    expect(order).toEqual(['init', 'limit:media', 'limit:log', 'schedule:1:scheduler', 'schedule:2:scheduler', 'consumers.start', 'health']);
    expect(signals.sort()).toEqual(['SIGINT', 'SIGTERM']);
  });
});
