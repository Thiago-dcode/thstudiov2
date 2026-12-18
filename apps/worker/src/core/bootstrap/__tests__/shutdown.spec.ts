/**
 * Plan AC-56 step 2 (fix round 1): a failing `closeMessaging()` during the worker's shutdown is
 * caught and printed, and the rest of the order still runs: settle -> killClient -> server.close
 * -> exit(0). Never a flush. Boundaries: the messaging config, the database client, the server.
 * Second block: every step is time-bounded, a watchdog exits 1 at the budget, a second signal joins
 * the running shutdown, and WORKER_SHUTDOWN_TIMEOUT_MS parsing.
 */
import type { MockInstance } from 'vitest';
const order: string[] = vi.hoisted(() => []);
const closeMessaging = vi.hoisted(() => vi.fn());

vi.mock('@repo/backend-lib/config/messaging', () => ({ closeMessaging: () => closeMessaging() }));
vi.mock('@repo/database', () => ({
  killClient: vi.fn(async () => void order.push('killClient')),
}));

import { logBuffer } from '@repo/backend-lib/config/logging';
import { killClient } from '@repo/database';
import {
  CONSUMERS_CLOSE_TIMEOUT_MS,
  MESSAGING_CLOSE_TIMEOUT_MS,
  createShutdown,
  shutdownBudgetMs,
} from '../shutdown';

describe('createShutdown when closeMessaging fails', () => {
  let exit: MockInstance;
  let flush: MockInstance;
  let errors: unknown[][];

  beforeEach(() => {
    order.length = 0;
    errors = [];
    closeMessaging.mockReset();
    vi.spyOn(logBuffer, 'settle').mockImplementation(async () => void order.push('settle'));
    flush = vi.spyOn(logBuffer, 'flush');
    exit = vi.spyOn(process, 'exit').mockImplementation((() => void order.push('exit')) as never);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args));
  });
  afterEach(() => vi.restoreAllMocks());

  const build = () =>
    createShutdown({
      consumers: ['media', 'log'].map((name) => ({ close: async () => void order.push(`consumer.close:${name}`) })),
      server: { close: () => void order.push('server.close') } as never,
    });

  it('AC-56: a rejecting closeMessaging is caught and printed; settle, killClient, server.close and exit(0) still run in order', async () => {
    closeMessaging.mockImplementation(async () => {
      order.push('closeMessaging');
      throw new Error('consumer close failed');
    });

    await expect(build()()).resolves.toBeUndefined();

    expect(order).toEqual([
      'consumer.close:media',
      'consumer.close:log',
      'closeMessaging',
      'settle',
      'killClient',
      'server.close',
      'exit',
    ]);
    expect(exit).toHaveBeenCalledWith(0);
    expect(flush).not.toHaveBeenCalled();
    expect(errors.some((args) => String(args[0]).includes('closing messaging failed') && String(args[1]).includes('consumer close failed'))).toBe(true);
  });

  it('AC-56: a non-Error rejection is printed as is and the exit still happens', async () => {
    closeMessaging.mockImplementation(async () => {
      order.push('closeMessaging');
      throw 'boom';
    });

    await build()();

    expect(order.slice(-4)).toEqual(['settle', 'killClient', 'server.close', 'exit']);
    expect(errors.some((args) => args[1] === 'boom')).toBe(true);
  });

  it('AC-56: the happy path writes no error and follows the same order', async () => {
    closeMessaging.mockImplementation(async () => void order.push('closeMessaging'));
    await build()();
    expect(order).toEqual(['consumer.close:media', 'consumer.close:log', 'closeMessaging', 'settle', 'killClient', 'server.close', 'exit']);
    expect(errors).toEqual([]);
  });
});

describe('createShutdown is bounded, so the worker exits before Docker SIGKILLs it', () => {
  let exit: MockInstance;
  let errors: unknown[][];
  const never = () => new Promise<never>(() => undefined);

  beforeEach(() => {
    vi.useFakeTimers();
    order.length = 0;
    errors = [];
    closeMessaging.mockReset();
    closeMessaging.mockImplementation(async () => void order.push('closeMessaging'));
    vi.spyOn(logBuffer, 'settle').mockImplementation(async () => void order.push('settle'));
    exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => void order.push(`exit:${code}`)) as never);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const build = (consumerClose: () => Promise<unknown>, budgetMs = 9_500) =>
    createShutdown({
      consumers: [{ close: consumerClose as () => Promise<void> }],
      server: { close: () => void order.push('server.close') } as never,
      budgetMs,
    });

  it('a consumer close that never returns (Redis down) is given up on after its bound; the rest still runs and exits 0', async () => {
    const done = build(never)();
    await vi.advanceTimersByTimeAsync(CONSUMERS_CLOSE_TIMEOUT_MS - 1);
    expect(order).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(order).toEqual(['closeMessaging', 'settle', 'killClient', 'server.close', 'exit:0']);
    expect(errors.some((args) => String(args[0]).includes('closing consumers failed'))).toBe(true);
  });

  it('a closeMessaging that never returns is bounded too', async () => {
    closeMessaging.mockImplementation(never);
    const done = build(async () => void order.push('consumer.close'))();
    await vi.advanceTimersByTimeAsync(MESSAGING_CLOSE_TIMEOUT_MS);
    await done;
    expect(order).toEqual(['consumer.close', 'settle', 'killClient', 'server.close', 'exit:0']);
    expect(errors.some((args) => String(args[0]).includes('closing messaging failed'))).toBe(true);
  });

  it('the watchdog exits 1 at the budget when an unbounded step (the database pool) hangs', async () => {
    vi.mocked(killClient).mockImplementationOnce(never);
    void build(async () => undefined, 4_000)();
    await vi.advanceTimersByTimeAsync(3_999);
    expect(exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(order).not.toContain('server.close');
  });

  it('a failing database close is printed and the exit still happens with 0', async () => {
    vi.mocked(killClient).mockImplementationOnce(async () => {
      throw new Error('pool gone');
    });
    await build(async () => undefined)();
    expect(order.slice(-2)).toEqual(['server.close', 'exit:0']);
    expect(errors.some((args) => String(args[0]).includes('closing the database failed'))).toBe(true);
  });

  it('the watchdog is cleared after a clean exit, so it never fires a second exit', async () => {
    await build(async () => undefined, 4_000)();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('a second signal while shutting down joins the running shutdown instead of starting another', async () => {
    let release!: () => void;
    const shutdown = build(() => new Promise<void>((resolve) => (release = resolve)));
    const first = shutdown();
    const second = shutdown();
    expect(second).toBe(first);
    release();
    await first;
    expect(closeMessaging).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('every bounded step fits inside the default budget, which fits inside Docker\'s default 10 s grace period', () => {
    const budget = shutdownBudgetMs({});
    expect(CONSUMERS_CLOSE_TIMEOUT_MS + MESSAGING_CLOSE_TIMEOUT_MS + 5_000).toBeLessThan(budget);
    expect(budget).toBeLessThan(10_000);
  });

  it.each([
    ['15000', 15_000],
    ['', 9_500],
    ['0', 9_500],
    ['-1', 9_500],
    ['2.5', 9_500],
    ['soon', 9_500],
  ])('WORKER_SHUTDOWN_TIMEOUT_MS=%j gives a budget of %i ms', (value, expected) => {
    expect(shutdownBudgetMs({ WORKER_SHUTDOWN_TIMEOUT_MS: value })).toBe(expected);
  });
});
