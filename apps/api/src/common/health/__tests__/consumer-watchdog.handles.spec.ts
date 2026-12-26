import type { Mock } from 'vitest';
const mockSet = vi.fn();
const mockPing = vi.fn();
let lockClient: { set: Mock; ping: Mock } | null;

// Real boundaries only: Postgres (health's DB probe) and the Redis lock client.
vi.mock('@repo/database', () => ({ getClient: () => ({ query: async () => ({ rows: [] }) }) }));
vi.mock('../../utils/cron-lock', () => ({ getLockClient: async () => lockClient }));
// A deployed replica (not `local`, which only alerts): override the `app` section only.
vi.mock('@repo/common-lib/config/utils', async () => {
  const actual = await vi.importActual<typeof import('@repo/common-lib/config/utils')>('@repo/common-lib/config/utils');
  return {
    ...actual,
    getConfigValue: ((key: string) =>
      key === 'app'
        ? { ...(actual.getConfigValue as (k: string) => object)('app'), env: 'production', url: 'https://dev.a11studio.com' }
        : (actual.getConfigValue as (k: string) => unknown)(key)) as typeof actual.getConfigValue,
  };
});

import fs from 'node:fs';
import path from 'node:path';
import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { defineQueue, type ConsumerHandle, type JobHandlers } from '@repo/messaging/services/message-service';
import { ConsumerRegistry } from 'src/common/messaging/consumer-registry';
import { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { createMemoryMessaging, startQueueConsumer } from 'src/common/testing/memory-messaging';
import { ApiHealthService } from '../api-health.service';
import {
  ConsumerWatchdog,
  WATCHDOG_BOOT_GRACE_MS,
  WATCHDOG_CLOSE_TIMEOUT_MS,
  WATCHDOG_FAILURES_BEFORE_RESTART,
} from '../consumer-watchdog';

/**
 * Plan AC-27 / AC-28: the watchdog over the real health service and `ConsumerRegistry` handles of
 * real `QueueConsumer`s (in-memory adapter). Only the clock, the log settle and the exit are seams.
 */
type Jobs = { noop: Record<string, never> };
const brokenQueue = defineQueue<Jobs>('wd-broken');
const healthyQueue = defineQueue<Jobs>('wd-healthy');

class BrokenConsumer extends QueueConsumer<Jobs> {
  readonly queue = brokenQueue;
  readonly handlers: JobHandlers<Jobs> = { noop: async () => undefined };
}
class HealthyConsumer extends QueueConsumer<Jobs> {
  readonly queue = healthyQueue;
  readonly handlers: JobHandlers<Jobs> = { noop: async () => undefined };
}

let clock = 0;
const order: string[] = [];
const exitMock = vi.fn();

class TestWatchdog extends ConsumerWatchdog {
  protected now() {
    return clock;
  }
  protected async settleLogs() {
    order.push('settle');
  }
  protected exit(code: number) {
    order.push('exit');
    exitMock(code);
  }
}

const ticks = async (watchdog: ConsumerWatchdog, n: number) => {
  for (let i = 0; i < n; i++) await watchdog.tick();
};

describe('ConsumerWatchdog over ConsumerRegistry handles', () => {
  let service: ReturnType<typeof createMemoryMessaging>;
  let registry: ConsumerRegistry;
  let lines: LogEntry[];

  const build = () => {
    const watchdog = new TestWatchdog(new ApiHealthService(registry));
    watchdog.onApplicationBootstrap();
    clock = WATCHDOG_BOOT_GRACE_MS + 1;
    return watchdog;
  };
  const byMessage = (pattern: RegExp) => lines.filter((line) => pattern.test(line.message));

  beforeEach(() => {
    clock = 0;
    order.length = 0;
    exitMock.mockReset();
    lines = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined); // no critical-alert sink in specs
    mockSet.mockReset().mockResolvedValue('OK');
    mockPing.mockReset().mockResolvedValue('PONG');
    lockClient = { set: mockSet, ping: mockPing };
    service = createMemoryMessaging();
    registry = new ConsumerRegistry();
  });
  afterEach(async () => {
    await service.consumer.close();
    await service.producer.close();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('AC-28: a consumer down for 4 ticks -> closes only the healthy handles (handle.close()), then settles, then exits 1', async () => {
    const broken = startQueueConsumer(new BrokenConsumer(), service, registry);
    const healthy = startQueueConsumer(new HealthyConsumer(), service, registry);
    await broken.handle()!.pause(); // isRunning() false: "consumer is not running"
    const brokenHandle = registry.handles().find((handle) => handle.queue === 'wd-broken')!;
    const healthyHandle = registry.handles().find((handle) => handle.queue === 'wd-healthy')!;
    const closeHealthy = vi.spyOn(healthyHandle, 'close');
    const closeBroken = vi.spyOn(brokenHandle, 'close');
    closeHealthy.mockImplementation(async () => {
      order.push('close');
    });

    const watchdog = build();
    await ticks(watchdog, WATCHDOG_FAILURES_BEFORE_RESTART - 1);
    expect(exitMock).not.toHaveBeenCalled();
    await watchdog.tick();

    expect(closeHealthy).toHaveBeenCalledTimes(1);
    expect(closeBroken).not.toHaveBeenCalled();
    expect(order).toEqual(['close', 'settle', 'exit']);
    expect(exitMock).toHaveBeenCalledWith(1);
    expect(healthy.registry).toBe(registry);

    const down = byMessage(/^Queue consumer down$/);
    expect(down).toHaveLength(WATCHDOG_FAILURES_BEFORE_RESTART);
    expect(JSON.stringify(down[0]!.extraInfo)).toContain('wd-broken');
    expect(JSON.stringify(down[0]!.extraInfo)).toContain('consumer is not running');
    const restart = byMessage(/^API replica restarting: queue consumer down/);
    expect(restart).toHaveLength(1);
    expect(restart[0]).toMatchObject({ level: 'CRITICAL', channel: 'health', operation: 'consumer-watchdog' });
  });

  it('AC-28: the real close() of a healthy in-memory handle actually stops it (ping then rejects)', async () => {
    const broken = startQueueConsumer(new BrokenConsumer(), service, registry);
    startQueueConsumer(new HealthyConsumer(), service, registry);
    await broken.handle()!.pause();
    const healthyHandle = registry.handles().find((handle) => handle.queue === 'wd-healthy')!;

    await ticks(build(), WATCHDOG_FAILURES_BEFORE_RESTART);

    expect(exitMock).toHaveBeenCalledWith(1);
    await expect(healthyHandle.ping()).rejects.toThrow(/closed/);
  });

  it('AC-28: a ping() failure (connection lost) counts as down too', async () => {
    startQueueConsumer(new BrokenConsumer(), service, registry);
    (service.consumer as unknown as { store: { broken: boolean } }).store.broken = true;

    await ticks(build(), WATCHDOG_FAILURES_BEFORE_RESTART);
    expect(exitMock).toHaveBeenCalledWith(1);
    expect(JSON.stringify(byMessage(/^Queue consumer down$/)[0]!.extraInfo)).toContain('in-memory connection is broken');
  });

  it('AC-28: closing the healthy handles is bounded by WATCHDOG_CLOSE_TIMEOUT_MS; exit still happens', async () => {
    vi.useFakeTimers();
    const handle = (queue: string, running: boolean, close: () => Promise<void>): ConsumerHandle => ({
      queue,
      isRunning: () => running,
      ping: async () => undefined,
      pause: async () => undefined,
      resume: async () => undefined,
      close,
    });
    registry.register(handle('wd-broken', false, async () => undefined));
    registry.register(handle('wd-hangs', true, () => new Promise(() => undefined)));

    const run = ticks(build(), WATCHDOG_FAILURES_BEFORE_RESTART);
    await vi.advanceTimersByTimeAsync(WATCHDOG_CLOSE_TIMEOUT_MS);
    await run;
    expect(WATCHDOG_CLOSE_TIMEOUT_MS).toBe(10_000);
    expect(exitMock).toHaveBeenCalledWith(1);
  });

  it('AC-27: zero registered consumers -> one critical "API replica has no queue consumers", never exits', async () => {
    const watchdog = build();
    await ticks(watchdog, 10);
    const critical = byMessage(/^API replica has no queue consumers/);
    expect(critical).toHaveLength(1);
    expect(critical[0]).toMatchObject({ level: 'CRITICAL', operation: 'consumer-watchdog' });
    expect(exitMock).not.toHaveBeenCalled();
    expect(mockSet).not.toHaveBeenCalled();
  });

  it('AC-28: Redis not answering (lock client ping fails) -> no count, no exit', async () => {
    const broken = startQueueConsumer(new BrokenConsumer(), service, registry);
    await broken.handle()!.pause();
    mockPing.mockRejectedValue(new Error('ECONNREFUSED'));
    await ticks(build(), 10);
    expect(exitMock).not.toHaveBeenCalled();
  });

  it('AC-28: consumer-health.ts and consumer-watchdog.ts have no bullmq / ioredis types', () => {
    for (const file of ['consumer-health.ts', 'consumer-watchdog.ts']) {
      const source = fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
      expect(source, file).not.toMatch(/bullmq|ioredis|\bWorker\b|RedisConnection/);
    }
  });
});
