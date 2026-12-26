import type { Mock } from 'vitest';
const mockPing = vi.fn();
const mockQuery = vi.fn();
let lockClient: { ping: Mock } | null;

// Real boundaries only: Postgres and the Redis lock client.
vi.mock('@repo/database', () => ({ getClient: () => ({ query: mockQuery }) }));
vi.mock('../../utils/cron-lock', () => ({ getLockClient: async () => lockClient }));

import fs from 'node:fs';
import path from 'node:path';
import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { defineQueue, type ConsumerHandle, type JobHandlers } from '@repo/messaging/services/message-service';
import { ConsumerRegistry } from 'src/common/messaging/consumer-registry';
import { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { createMemoryMessaging, startQueueConsumer } from 'src/common/testing/memory-messaging';
import { ApiHealthService, HEALTH_CHECK_TIMEOUT_MS } from '../api-health.service';

/**
 * Plan AC-13 / AC-27: health reads the `ConsumerRegistry` that real `QueueConsumer`s fill as they
 * start (in-memory adapter), at check time; no DiscoveryService / WorkerHost.
 */
type Jobs = { noop: Record<string, never> };
const queueA = defineQueue<Jobs>('health-a');
const queueB = defineQueue<Jobs>('health-b');

class ConsumerA extends QueueConsumer<Jobs> {
  readonly queue = queueA;
  readonly handlers: JobHandlers<Jobs> = { noop: async () => undefined };
}
class ConsumerB extends QueueConsumer<Jobs> {
  readonly queue = queueB;
  readonly handlers: JobHandlers<Jobs> = { noop: async () => undefined };
}

const storeOf = (service: ReturnType<typeof createMemoryMessaging>) =>
  (service.consumer as unknown as { store: { broken: boolean } }).store;

describe('ApiHealthService over the ConsumerRegistry', () => {
  let service: ReturnType<typeof createMemoryMessaging>;
  let registry: ConsumerRegistry;
  let health: ApiHealthService;
  let lines: LogEntry[];

  beforeEach(() => {
    lines = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
    mockPing.mockReset().mockResolvedValue('PONG');
    mockQuery.mockReset().mockResolvedValue({ rows: [] });
    lockClient = { ping: mockPing };
    service = createMemoryMessaging();
    registry = new ConsumerRegistry();
    // Built BEFORE any consumer starts: the registry must be read at check time, not captured here.
    health = new ApiHealthService(registry);
  });
  afterEach(async () => {
    await service.consumer.close();
    await service.producer.close();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('AC-13/AC-27: consumers started after the service was built are seen at check time, all ok', async () => {
    startQueueConsumer(new ConsumerA(), service, registry);
    startQueueConsumer(new ConsumerB(), service, registry);

    expect(health.consumerHandles().map((handle) => handle.queue).sort()).toEqual(['health-a', 'health-b']);
    await expect(health.checkConsumers()).resolves.toEqual([]);
  });

  it('AC-27: zero registered consumers -> one queue "*" failure', async () => {
    await expect(health.checkConsumers()).resolves.toEqual([
      { queue: '*', ok: false, reason: 'no queue consumers registered' },
    ]);
  });

  it('AC-27: a consumer that stopped (onModuleDestroy) is no longer reported; the last one gone -> "*"', async () => {
    const started = startQueueConsumer(new ConsumerA(), service, registry);
    await started.stop();
    const failing = await health.checkConsumers();
    expect(failing).toHaveLength(1);
    expect(failing[0]!.queue).toBe('*');
  });

  it("AC-27: !handle.isRunning() -> 'consumer is not running' for that queue only", async () => {
    const a = startQueueConsumer(new ConsumerA(), service, registry);
    startQueueConsumer(new ConsumerB(), service, registry);
    await a.handle()!.pause();

    await expect(health.checkConsumers()).resolves.toEqual([
      { queue: 'health-a', ok: false, reason: 'consumer is not running' },
    ]);
  });

  it('AC-27: a ping() rejection -> its message as the reason', async () => {
    startQueueConsumer(new ConsumerA(), service, registry);
    storeOf(service).broken = true;

    await expect(health.checkConsumers()).resolves.toEqual([
      { queue: 'health-a', ok: false, reason: 'in-memory connection is broken' },
    ]);
  });

  it('AC-27: a ping() that hangs fails at HEALTH_CHECK_TIMEOUT_MS with the timeout message', async () => {
    vi.useFakeTimers();
    const hung: ConsumerHandle = {
      queue: 'health-hung',
      isRunning: () => true,
      ping: () => new Promise(() => undefined),
      pause: async () => undefined,
      resume: async () => undefined,
      close: async () => undefined,
    };
    registry.register(hung);

    const pending = health.checkConsumers();
    await vi.advanceTimersByTimeAsync(HEALTH_CHECK_TIMEOUT_MS);
    const failing = await pending;
    expect(failing).toHaveLength(1);
    expect(failing[0]).toMatchObject({ queue: 'health-hung', ok: false });
    expect(failing[0]!.reason).toMatch(/timed out after 3000ms/);
  });

  it('AC-27: /health check() with a broken consumer -> workers fail, response is ok|fail only, detail in the health log', async () => {
    startQueueConsumer(new ConsumerA(), service, registry);
    storeOf(service).broken = true;

    const result = await health.check();
    expect(result).toEqual({ healthy: false, checks: { redis: 'ok', database: 'ok', workers: 'fail' } });
    expect(JSON.stringify(result)).not.toContain('health-a');
    const failed = lines.filter((line) => line.message === 'API health check failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ level: 'ERROR', channel: 'health', operation: 'health-check' });
    expect(JSON.stringify(failed[0]!.extraInfo)).toContain('health-a');
    expect(JSON.stringify(failed[0]!.extraInfo)).toContain('in-memory connection is broken');
  });

  it('AC-27: /health check() with healthy consumers is healthy and still pings the lock client', async () => {
    startQueueConsumer(new ConsumerA(), service, registry);
    await expect(health.check()).resolves.toEqual({ healthy: true, checks: { redis: 'ok', database: 'ok', workers: 'ok' } });
    expect(mockPing).toHaveBeenCalledTimes(1);
  });

  it('AC-27/AC-28: health and consumer-health sources use no DiscoveryService, WorkerHost, bullmq or ioredis', () => {
    for (const file of ['api-health.service.ts', 'consumer-health.ts', 'health.module.ts']) {
      const source = fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
      expect(source, file).not.toMatch(/DiscoveryService|DiscoveryModule|WorkerHost|from ['"]bullmq|from ['"]ioredis|from ['"]@nestjs\/bullmq/);
    }
  });
});
