/**
 * Plan AC-53 and AC-56 (AC-10, AC-13, AC-23, AC-32 of the base plan): the worker's startup order and
 * its graceful exit, with every queue on the message service. No BullMQ: the messaging ports are
 * fakes recording what bootstrap did.
 */
import type { MockInstance } from 'vitest';
const order: string[] = vi.hoisted(() => ([]));

// The health server is plain node:http; only its close() matters to the shutdown order.
vi.mock('../core/health/health-server', () => ({
  startHealthServer: vi.fn(() => ({ close: vi.fn(() => order.push('server.close')) })),
}));
vi.mock('@repo/database', () => ({
  init: vi.fn(async () => void order.push('init')),
  getClient: vi.fn(),
  killClient: vi.fn(async () => {
    order.push('killClient');
  }),
}));
vi.mock('@repo/common-lib/config', () => ({
  config: () => ({ redis: { url: 'redis://localhost:6379' }, database: {}, backup: { cron: '0 0 * * *' } }),
}));
vi.mock('../jobs/schedules', () => ({
  workerSchedules: [
    async (scheduler: unknown) => void order.push(`schedule:backup:${scheduler === 'the-scheduler'}`),
    async (scheduler: unknown) => void order.push(`schedule:log-flush:${scheduler === 'the-scheduler'}`),
  ],
}));
const QUEUES = vi.hoisted(() => ['media', 'media-video', 'backup', 'log', 'media-thumbnails'].map((name) => ({ name })));
vi.mock('../jobs/message-consumers', () => ({
  messageConsumers: {
    queues: QUEUES,
    start: () => {
      order.push('consumers.start');
      return QUEUES.map(({ name }) => ({
        queue: name,
        isRunning: () => true,
        ping: async () => undefined,
        close: async () => void order.push(`consumer.close:${name}`),
      }));
    },
  },
}));
vi.mock('@repo/backend-lib/config/messaging', () => ({
  closeMessaging: async () => void order.push('closeMessaging'),
  jobScheduler: () => 'the-scheduler',
  queueAdmin: () => ({
    setGlobalConcurrency: async (queue: { name: string }, limit: number | undefined) =>
      void order.push(`setGlobalConcurrency:${queue.name}:${String(limit)}`),
  }),
}));

import { logBuffer } from '@repo/backend-lib/config/logging';

describe('worker main', () => {
  let handlers: Record<string, () => Promise<void>>;
  let settle: MockInstance;
  let flush: MockInstance;
  let exit: MockInstance;
  let startup: { order: string[]; listening: boolean };

  beforeAll(async () => {
    handlers = {};
    vi.spyOn(process, 'on').mockImplementation(((event: string, fn: () => Promise<void>) => {
      handlers[event] = fn;
      return process;
    }) as never);
    settle = vi.spyOn(logBuffer, 'settle').mockImplementation(async () => {
      order.push('settle');
    });
    flush = vi.spyOn(logBuffer, 'flush');
    exit = vi.spyOn(process, 'exit').mockImplementation((() => {
      order.push('exit');
    }) as never);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await import('../main');
    // bootstrap() is fire-and-forget; wait until it registered the handlers
    for (let i = 0; i < 50 && !handlers.SIGTERM; i++) await new Promise((r) => setTimeout(r, 10));
    // the Vitest base preset resets mocks between tests (clearMocks), so record what bootstrap did now
    startup = { order: [...order], listening: true };
  });

  it('AC-53: startup order is init -> global limits (all five, cleared) -> schedules in order with jobScheduler() -> consumers.start', () => {
    const o = startup.order;
    const limits = o.filter((e) => e.startsWith('setGlobalConcurrency:'));
    expect(limits).toEqual(QUEUES.map(({ name }) => `setGlobalConcurrency:${name}:undefined`));
    expect(o.slice(o.indexOf('init'), o.indexOf('consumers.start') + 1)).toEqual([
      'init',
      ...limits,
      'schedule:backup:true',
      'schedule:log-flush:true',
      'consumers.start',
    ]);
  });

  it('AC-13: SIGTERM closes the consumers, then settles the buffer, then exits; it never flushes', async () => {
    order.length = 0;
    expect(handlers.SIGTERM).toBeDefined();
    expect(handlers.SIGINT).toBeDefined();
    await handlers.SIGTERM();
    expect(order.indexOf('consumer.close:media')).toBeGreaterThan(-1);
    expect(order.indexOf('settle')).toBeGreaterThan(order.lastIndexOf('consumer.close:media-thumbnails'));
    expect(order.indexOf('exit')).toBeGreaterThan(order.indexOf('settle'));
    expect(settle).toHaveBeenCalledTimes(1);
    expect(flush).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('AC-56: SIGTERM order is all five consumers closed -> closeMessaging -> settle -> killClient -> server.close -> exit(0), never a flush', async () => {
    order.length = 0;
    settle.mockImplementation(async () => {
      order.push('settle');
    });
    await handlers.SIGTERM();
    const closes = QUEUES.map(({ name }) => order.lastIndexOf(`consumer.close:${name}`));
    closes.forEach((i) => expect(i).toBeGreaterThan(-1));
    const at = (e: string) => order.indexOf(e);
    expect(at('closeMessaging')).toBeGreaterThan(Math.max(...closes));
    expect(at('settle')).toBeGreaterThan(at('closeMessaging'));
    expect(at('killClient')).toBeGreaterThan(at('settle'));
    expect(at('server.close')).toBeGreaterThan(at('killClient'));
    expect(at('exit')).toBeGreaterThan(at('server.close'));
    expect(exit).toHaveBeenCalledWith(0);
    expect(flush).not.toHaveBeenCalled();
  });

  it('AC-13: a settle that never resolves is bounded (5 s timeout) and the worker still exits', async () => {
    order.length = 0;
    vi.useFakeTimers();
    settle.mockImplementation(() => new Promise<void>(() => undefined));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const done = handlers.SIGINT();
    await vi.advanceTimersByTimeAsync(5100);
    await done;
    vi.useRealTimers();
    expect(order).toContain('exit');
    expect(flush).not.toHaveBeenCalled();
  });
});
