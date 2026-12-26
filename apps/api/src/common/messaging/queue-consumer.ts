import { Inject, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type {
  ConsumerHandle,
  ConsumerOptions,
  JobConsumer,
  JobHandlers,
  JobMap,
  MessageJob,
  QueueDefinition,
} from '@repo/messaging/services/message-service';
import { runWithTraceId } from '../services/request-storage';
import { apiLogger, apiTraceCarrier } from '../services/request.service';
import { ConsumerRegistry } from './consumer-registry';
import { JOB_CONSUMER } from './messaging.tokens';

const consumerLog = () => apiLogger('queue', { operation: 'queue-consumer' });

/**
 * The trace id of a job's lines: the enqueuer's when the job carries one, else one id per job
 * (not per attempt), so the lifecycle lines the adapter writes and the handler's own lines share it.
 */
export const jobTraceIdFor = (job: Pick<MessageJob, 'traceId' | 'queue' | 'id'>): string =>
  job.traceId ?? `job:${job.queue}:${job.id ?? 'unknown'}`;

/**
 * Base of every api queue consumer. A subclass declares its queue handle and one handler per job
 * (an exhaustive map: a job added to the handle is a compile error until handled) and keeps its own
 * constructor dependencies; the consumer comes in through property injection, so a subclass calls
 * `super()` and needs no extra parameter.
 *
 * It starts in `onApplicationBootstrap` (every provider is ready by then) and registers its handle
 * in the `ConsumerRegistry`. Each handler runs in its own trace (the job's, see `jobTraceIdFor`),
 * and the adapter writes the lifecycle and permanent-failure lines with the same id. Shutdown is
 * `shutdownApi()` in `main.ts` (`ConsumerRegistry.closeAll()`, then `closeMessaging()`); the
 * registered handle writes "Queue consumer stopped" when closed, and `onModuleDestroy` closes it
 * too (a no-op after that) for tests.
 *
 * A job whose name has no handler is retried per its own attempts (`unknownJobs: 'retry'`).
 */
export abstract class QueueConsumer<J extends JobMap> implements OnApplicationBootstrap, OnModuleDestroy {
  abstract readonly queue: QueueDefinition<J>;
  abstract readonly handlers: JobHandlers<J>;
  /** Concurrency and the like. The glue adds `trace` and `unknownJobs`. */
  readonly options?: ConsumerOptions;

  @Inject(JOB_CONSUMER) private readonly jobConsumer!: JobConsumer;
  @Inject(ConsumerRegistry) private readonly consumerRegistry!: ConsumerRegistry;
  private consumerHandle?: ConsumerHandle;

  onApplicationBootstrap(): void {
    const queue = this.queue.name;
    const log = consumerLog();
    try {
      const handle = this.jobConsumer.consume(this.queue, this.wrapHandlers(), {
        unknownJobs: 'retry',
        concurrency: 1,
        lifecycleLogs: true,
        ...this.options,
        trace: (job) => ({ ...apiTraceCarrier(), id: jobTraceIdFor(job) }),
      });
      this.consumerHandle = this.loggingStop(handle);
    } catch (error) {
      // Never boot half-wired: a queue nobody consumes is a silent outage.
      log.critical('Queue consumer failed to start', {
        queue,
        error_name: error instanceof Error ? error.name : 'Error',
      });
      throw error;
    }
    this.consumerRegistry.register(this.consumerHandle);
    log.info('Queue consumer started', { queue, concurrency: this.options?.concurrency ?? 1 });
  }

  async onModuleDestroy(): Promise<void> {
    const handle = this.consumerHandle;
    if (!handle) return;
    this.consumerHandle = undefined;
    this.consumerRegistry.unregister(handle);
    try {
      await handle.close();
    } catch {
      // Already closed by the shutdown path.
    }
  }

  /**
   * The registered handle: closes the real one once, whoever asks first (the SIGTERM path through
   * `ConsumerRegistry.closeAll()`, or `onModuleDestroy`), and writes "Queue consumer stopped" at
   * that moment. Driver-neutral: it only wraps the port's `close()`.
   */
  private loggingStop(handle: ConsumerHandle): ConsumerHandle {
    const queue = this.queue.name;
    let closing: Promise<void> | undefined;
    return {
      queue: handle.queue,
      isRunning: () => handle.isRunning(),
      pause: () => handle.pause(),
      resume: () => handle.resume(),
      ping: () => handle.ping(),
      close: () => {
        closing ??= handle.close().then(() => {
          consumerLog().info('Queue consumer stopped', { queue });
        });
        return closing;
      },
    };
  }

  /** Each handler inside the job's own request store, so DI loggers and enqueues share its trace id. */
  private wrapHandlers(): JobHandlers<J> {
    const wrapped: Record<string, (job: MessageJob) => Promise<unknown>> = {};
    for (const [name, handler] of Object.entries(this.handlers) as [string, (job: MessageJob) => Promise<unknown>][]) {
      wrapped[name] = (job) => runWithTraceId(jobTraceIdFor(job), () => handler.call(this.handlers, job));
    }
    return wrapped as unknown as JobHandlers<J>;
  }
}
