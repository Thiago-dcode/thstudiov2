import { ConsumerAlreadyRunningError, type JobHandlers } from '@repo/messaging/services/message-service';
import { defineQueue } from '@repo/messaging/services/message-service';
import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { createMemoryMessaging, eventually, startQueueConsumer, storedJob } from 'src/common/testing/memory-messaging';
import { currentRequestId } from 'src/common/services/request-storage';
import { QueueConsumer, jobTraceIdFor } from '../queue-consumer';
import { ConsumerRegistry } from '../consumer-registry';

type Jobs = { work: { n: number } };
const queue = defineQueue<Jobs>('glue-spec');

class Probe extends QueueConsumer<Jobs> {
  readonly queue = queue;
  readonly seenTraceIds: (string | null)[] = [];
  readonly handlers: JobHandlers<Jobs> = {
    work: async (job) => {
      this.seenTraceIds.push(currentRequestId());
      return job.payload.n;
    },
  };
}

describe('QueueConsumer', () => {
  let service: ReturnType<typeof createMemoryMessaging>;
  let lines: LogEntry[];

  beforeEach(() => {
    lines = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
    service = createMemoryMessaging();
  });
  afterEach(async () => {
    await service.consumer.close();
    await service.producer.close();
    vi.restoreAllMocks();
  });

  it('AC-11: a job without a trace runs under job:<queue>:<id>, the same id the lifecycle lines carry', async () => {
    const probe = new Probe();
    startQueueConsumer(probe, service);
    const { id } = await service.producer.enqueue(queue, 'work', { n: 7 });

    await eventually(() => storedJob(service, queue.name, id!)?.state === 'completed');
    const expected = `job:glue-spec:${id}`;
    expect(probe.seenTraceIds).toEqual([expected]);
    const started = lines.find((entry) => entry.message === 'Job started');
    expect(started).toMatchObject({ service: 'api', id: expected });
  });

  it('AC-11: a job that carries a trace keeps it', async () => {
    const probe = new Probe();
    startQueueConsumer(probe, service);
    const { id } = await service.producer.enqueue(queue, 'work', { n: 1 }, { trace: { id: 'enqueuer-trace' } });

    await eventually(() => storedJob(service, queue.name, id!)?.state === 'completed');
    expect(probe.seenTraceIds).toEqual(['enqueuer-trace']);
  });

  it('jobTraceIdFor: the job trace, else one deterministic id per job', () => {
    expect(jobTraceIdFor({ traceId: 'T', queue: 'q', id: '1' })).toBe('T');
    expect(jobTraceIdFor({ traceId: null, queue: 'q', id: '1' })).toBe('job:q:1');
  });

  it('AC-37: a failed start logs critical and rethrows; stop is idempotent and logs once', async () => {
    startQueueConsumer(new Probe(), service);
    expect(() => startQueueConsumer(new Probe(), service)).toThrow(ConsumerAlreadyRunningError);
    const failed = lines.filter((entry) => entry.message === 'Queue consumer failed to start');
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ level: 'CRITICAL', extraInfo: { queue: 'glue-spec', error_name: 'ConsumerAlreadyRunningError' } });

    const probe = new Probe();
    const other = createMemoryMessaging();
    const started = startQueueConsumer(probe, other);
    await started.stop();
    await started.stop();
    expect(started.registry.handles()).toHaveLength(0);
    expect(lines.filter((entry) => entry.message === 'Queue consumer stopped')).toHaveLength(1);
  });

  it('AC-10/AC-11: consume() gets the queue handle, unknownJobs retry, concurrency 1, lifecycleLogs true and a trace function', () => {
    const consume = vi.spyOn(service.consumer, 'consume');
    startQueueConsumer(new Probe(), service);

    expect(consume).toHaveBeenCalledTimes(1);
    const [definition, handlers, options] = consume.mock.calls[0]!;
    expect(definition).toBe(queue);
    expect(Object.keys(handlers)).toEqual(['work']);
    expect(options).toMatchObject({ unknownJobs: 'retry', concurrency: 1, lifecycleLogs: true });
    expect(typeof options!.trace).toBe('function');
    const carrier = (options!.trace as (job: unknown) => Record<string, unknown>)({ traceId: null, queue: 'glue-spec', id: '9' });
    expect(carrier).toMatchObject({ service: 'api', id: 'job:glue-spec:9' });
  });

  it('AC-10: subclass options are merged in, but the glue always owns trace', () => {
    class Tuned extends Probe {
      override readonly options = { concurrency: 4, lifecycleLogs: false, trace: { id: 'subclass-should-not-win' } } as never;
    }
    const consume = vi.spyOn(service.consumer, 'consume');
    startQueueConsumer(new Tuned(), service);
    const options = consume.mock.calls[0]![2]!;
    expect(options).toMatchObject({ unknownJobs: 'retry', concurrency: 4, lifecycleLogs: false });
    expect(typeof options.trace).toBe('function');
  });

  it('AC-12: a job name with no handler is retried per its attempts, not failed at once', async () => {
    const probe = new Probe();
    startQueueConsumer(probe, service);
    const { id } = await (service.producer.enqueue as (...args: unknown[]) => Promise<{ id: string | null }>)(queue, 'nope', { n: 1 }, {
      attempts: 3,
      backoff: { type: 'fixed', delayMs: 2 },
    });

    const job = await eventually(() => {
      const stored = storedJob(service, queue.name, id!);
      return stored?.state === 'failed' ? stored : undefined;
    });
    expect(job.attemptsMade).toBe(3);
    expect(probe.seenTraceIds).toEqual([]);
    expect(lines.filter((entry) => entry.message === 'Job attempt failed')).toHaveLength(2);
  });

  it('AC-13: the handle is registered in the ConsumerRegistry at bootstrap and removed on destroy', async () => {
    const started = startQueueConsumer(new Probe(), service);
    const handles = started.registry.handles();
    expect(handles).toHaveLength(1);
    expect(handles[0]!.queue).toBe('glue-spec');
    expect(handles[0]!.isRunning()).toBe(true);
    // handles() is a snapshot: callers cannot mutate the registry through it.
    (handles as unknown as unknown[]).length = 0;
    expect(started.registry.handles()).toHaveLength(1);

    await started.stop();
    expect(started.registry.handles()).toHaveLength(0);
  });

  it('AC-10: onModuleDestroy tolerates a handle already closed by closeMessaging()', async () => {
    const started = startQueueConsumer(new Probe(), service);
    await service.consumer.close(); // what closeMessaging() does first
    await expect(started.stop()).resolves.toBeUndefined();
    expect(started.registry.handles()).toHaveLength(0);
  });

  it('AC-10: onModuleDestroy swallows a close() that rejects', async () => {
    const handle = {
      queue: 'glue-spec',
      isRunning: () => true,
      ping: async () => undefined,
      pause: async () => undefined,
      resume: async () => undefined,
      close: vi.fn().mockRejectedValue(new Error('Connection is closed')),
    };
    const started = startQueueConsumer(new Probe(), { consumer: { consume: () => handle } } as never);
    await expect(started.stop()).resolves.toBeUndefined();
    expect(handle.close).toHaveBeenCalledTimes(1);
    expect(started.registry.handles()).toHaveLength(0);
  });

  it('AC-10: onModuleDestroy before bootstrap is a no-op', async () => {
    await expect(new Probe().onModuleDestroy()).resolves.toBeUndefined();
  });
});

describe('QueueConsumer shutdown', () => {
  it('writes "Queue consumer stopped" once when the registry closes it (the SIGTERM path), and not again on destroy or closeMessaging()', async () => {
    const lines: LogEntry[] = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
    const service = createMemoryMessaging();
    const started = startQueueConsumer(new Probe(), service);

    await started.registry.closeAll();
    await service.consumer.close(); // closeMessaging(): nothing left to close
    await started.stop(); // onModuleDestroy
    await started.registry.closeAll();

    expect(lines.filter((entry) => entry.message === 'Queue consumer stopped')).toHaveLength(1);
    await service.producer.close();
    vi.restoreAllMocks();
  });

  it('closeAll closes every handle even when one fails', async () => {
    const registry = new ConsumerRegistry();
    const ok = vi.fn().mockResolvedValue(undefined);
    registry.register({ queue: 'a', close: vi.fn().mockRejectedValue(new Error('x')) } as never);
    registry.register({ queue: 'b', close: ok } as never);
    await expect(registry.closeAll()).resolves.toBeUndefined();
    expect(ok).toHaveBeenCalledTimes(1);
  });
});
