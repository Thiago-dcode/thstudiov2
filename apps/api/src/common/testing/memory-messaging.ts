/**
 * Test helper (not a spec): the in-memory message service, so api specs run their real consumers,
 * handlers and lifecycle lines without BullMQ or Redis. Mirrors `apps/worker/src/__tests__/memory-messaging.ts`.
 *
 *   const service = createMemoryMessaging();
 *   const started = startQueueConsumer(new MyProcessor(dep), service);
 *   await service.producer.enqueue(myQueue, 'my-job', payload, { attempts: 2 });
 *   await eventually(() => storedJob(service, myQueue.name, id)?.state === 'completed');
 *   await started.stop();
 *
 * A spec that exercises code calling `jobProducer()` / `queueInspector()` directly can mock the
 * config module with `memoryMessagingModule(holder)`.
 */
import { Module, type DynamicModule } from '@nestjs/common';
import { ConsumerRegistry } from 'src/common/messaging/consumer-registry';
import { JOB_CONSUMER, JOB_PRODUCER, QUEUE_INSPECTOR } from 'src/common/messaging/messaging.tokens';
import type { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { FactoryMessageService, type JobMap, type MessageService } from '@repo/messaging/services/message-service';

export const createMemoryMessaging = (): MessageService => FactoryMessageService.create({ driver: 'memory' });

/** Starts `consumer` against `service`, as Nest would on bootstrap (property injection filled in by hand). */
export function startQueueConsumer<J extends JobMap>(
  consumer: QueueConsumer<J>,
  service: MessageService,
  registry: ConsumerRegistry = new ConsumerRegistry(),
) {
  Object.assign(consumer, { jobConsumer: service.consumer, consumerRegistry: registry });
  consumer.onApplicationBootstrap();
  return {
    registry,
    /** The handle the consumer registered. */
    handle: () => registry.handles()[0],
    stop: () => consumer.onModuleDestroy(),
  };
}

@Module({})
class MemoryMessagingModule {}

/**
 * For `Test.createTestingModule({ imports: [memoryMessagingModule(), SomeModule] })`: the tokens and
 * the registry `MessagingModule` provides, over a fresh in-memory service. No Redis, no config.
 */
export function memoryMessagingTestModule(service: MessageService = createMemoryMessaging()): DynamicModule {
  return {
    module: MemoryMessagingModule,
    global: true,
    providers: [
      { provide: JOB_CONSUMER, useValue: service.consumer },
      { provide: JOB_PRODUCER, useValue: service.producer },
      { provide: QUEUE_INSPECTOR, useValue: service.inspector },
      ConsumerRegistry,
    ],
    exports: [JOB_CONSUMER, JOB_PRODUCER, QUEUE_INSPECTOR, ConsumerRegistry],
  };
}

/** For `vi.mock('@repo/messaging/config/messaging', () => memoryMessagingModule(holder))`. */
export const memoryMessagingModule = (holder: { service: MessageService | undefined }) => {
  const service = () => {
    if (!holder.service) throw new Error('memory messaging not created: set holder.service in beforeEach');
    return holder.service;
  };
  return {
    messaging: service,
    jobProducer: () => service().producer,
    jobConsumer: () => service().consumer,
    jobScheduler: () => service().scheduler,
    queueAdmin: () => service().admin,
    queueInspector: () => service().inspector,
    closeMessaging: async () => {
      const current = holder.service;
      if (!current) return;
      await current.consumer.close();
      await current.producer.close();
      await current.scheduler.close();
      await current.admin.close();
      await current.inspector.close();
    },
  };
};

/** The stored job (state, result, attempts) the in-memory adapter keeps. */
export const storedJob = (service: MessageService, queue: string, id: string) =>
  (service.producer as unknown as { store: { getJob(q: string, i: string): any } }).store.getJob(queue, id);

/** Polls until `check` is truthy. */
export async function eventually<T>(check: () => T, timeoutMs = 2_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/**
 * Runs one job through the real consumer on the in-memory adapter (lifecycle and permanent-failure
 * lines included) and waits for its end. For specs that assert what the adapter writes around a
 * handler; specs of handler logic call `runHandler` instead.
 */
export async function runViaAdapter<J extends JobMap>(
  consumer: QueueConsumer<J>,
  name: string,
  payload: unknown,
  { attempts = 1, trace }: { attempts?: number; trace?: { id: string } } = {},
): Promise<{ state: string; result: unknown; failedReason?: string; attemptsMade: number }> {
  const service = createMemoryMessaging();
  const started = startQueueConsumer(consumer, service);
  try {
    const enqueue = service.producer.enqueue.bind(service.producer) as (...args: unknown[]) => Promise<{ id: string | null }>;
    const { id } = await enqueue(consumer.queue, name, payload, {
      attempts,
      backoff: { type: 'fixed', delayMs: 1 },
      ...(trace ? { trace } : {}),
    });
    const job = await eventually(() => {
      const stored = storedJob(service, consumer.queue.name, id!);
      return stored && (stored.state === 'completed' || stored.state === 'failed') ? stored : undefined;
    });
    return { state: job.state, result: job.returnvalue, failedReason: job.failedReason, attemptsMade: job.attemptsMade };
  } finally {
    await started.stop();
    await service.producer.close();
  }
}
