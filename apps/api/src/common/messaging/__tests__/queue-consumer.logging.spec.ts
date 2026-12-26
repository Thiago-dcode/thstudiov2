import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import {
  DeferJobError,
  defineQueue,
  type ConsumerOptions,
  type JobHandlers,
} from '@repo/messaging/services/message-service';
import { apiLogger } from 'src/common/services/request.service';
import { createMemoryMessaging, eventually, startQueueConsumer, storedJob } from 'src/common/testing/memory-messaging';
import { QueueConsumer } from '../queue-consumer';

/**
 * Plan AC-11 / AC-36 / AC-37: the lines around an api job. Lifecycle and permanent-failure lines are
 * the adapter's (in-memory here), written with the glue's trace carrier; the glue itself only adds
 * the consumer start / stop / failed-start lines.
 */
type Jobs = {
  ok: { n: number };
  boom: { email: string; to: string; note: string };
  later: { n: number };
};
const queue = defineQueue<Jobs>('glue-log-spec');

class Probe extends QueueConsumer<Jobs> {
  readonly queue = queue;
  deferOnce = true;
  readonly handlers: JobHandlers<Jobs> = {
    ok: async (job) => {
      // A handler's own line: same trace id as the adapter's lines.
      apiLogger('queue', { operation: 'probe' }).info('Probe handled', { n: job.payload.n });
      return job.payload.n;
    },
    boom: async () => {
      // Rethrows without logging: reporting the failure is the adapter's job.
      throw new Error('handler exploded for jane.doe@example.com');
    },
    later: async (job) => {
      if (this.deferOnce) {
        this.deferOnce = false;
        throw new DeferJobError(20);
      }
      return job.payload.n;
    },
  };
}

class TunedProbe extends Probe {
  override readonly options: ConsumerOptions = { concurrency: 3 };
}

const settled = (service: ReturnType<typeof createMemoryMessaging>, id: string) =>
  eventually(() => {
    const job = storedJob(service, queue.name, id);
    return job && (job.state === 'completed' || job.state === 'failed') ? job : undefined;
  });

describe('QueueConsumer logging', () => {
  let service: ReturnType<typeof createMemoryMessaging>;
  let lines: LogEntry[];
  let started: ReturnType<typeof startQueueConsumer> | undefined;

  const byMessage = (message: string) => lines.filter((entry) => entry.message === message);
  const jobLines = (id: string) => lines.filter((entry) => (entry.extraInfo as any)?.job_id === id || (entry.extraInfo as any)?.jobId === id);

  beforeEach(() => {
    lines = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined); // no critical-alert sink in specs
    service = createMemoryMessaging();
    started = undefined;
  });
  afterEach(async () => {
    await started?.stop();
    await service.consumer.close();
    await service.producer.close();
    vi.restoreAllMocks();
  });

  it('AC-11: a traceless job: started/completed lines carry service api, channel queue, operation job and the job:<queue>:<id> id the handler line shares; no request context', async () => {
    started = startQueueConsumer(new Probe(), service);
    const { id } = await service.producer.enqueue(queue, 'ok', { n: 1 });
    await settled(service, id!);

    const expected = `job:glue-log-spec:${id}`;
    const startedLine = byMessage('Job started');
    const completed = byMessage('Job completed');
    const own = byMessage('Probe handled');
    expect(startedLine).toHaveLength(1);
    expect(completed).toHaveLength(1);
    expect(own).toHaveLength(1);
    for (const line of [...startedLine, ...completed]) {
      expect(line).toMatchObject({ service: 'api', channel: 'queue', operation: 'job', id: expected, level: 'INFO' });
      expect(line).not.toHaveProperty('request');
    }
    expect(own[0]).toMatchObject({ service: 'api', id: expected });
    expect(own[0]).not.toHaveProperty('request');
    expect((completed[0]!.extraInfo as any).duration_ms).toEqual(expect.any(Number));
  });

  it('AC-11: a job that carries a trace: lifecycle and handler lines all use the enqueuer id', async () => {
    started = startQueueConsumer(new Probe(), service);
    const { id } = await service.producer.enqueue(queue, 'ok', { n: 2 }, { trace: { id: 'req-123' } });
    await settled(service, id!);

    const ids = [...byMessage('Job started'), ...byMessage('Job completed'), ...byMessage('Probe handled')].map((line) => line.id);
    expect(ids).toEqual(['req-123', 'req-123', 'req-123']);
  });

  it('AC-36: a non-final failure writes one Job attempt failed warn (will_retry), no permanent line', async () => {
    started = startQueueConsumer(new Probe(), service);
    const { id } = await service.producer.enqueue(queue, 'boom', { email: 'a@b.com', to: 'x@y.com', note: 'n' }, {
      attempts: 2,
      backoff: { type: 'fixed', delayMs: 5 },
    });
    await settled(service, id!);

    const attempt = byMessage('Job attempt failed');
    expect(attempt).toHaveLength(1);
    expect(attempt[0]).toMatchObject({
      level: 'WARN',
      service: 'api',
      channel: 'queue',
      id: `job:glue-log-spec:${id}`,
      extraInfo: expect.objectContaining({ will_retry: true, attempt: 1 }),
    });
  });

  it('AC-36: the final failure writes exactly one Job failed permanently (failed-job, api, job trace id, redacted data), and the handler adds no error line', async () => {
    started = startQueueConsumer(new Probe(), service);
    const { id } = await service.producer.enqueue(
      queue,
      'boom',
      { email: 'jane.doe@example.com', to: 'someone@example.com', note: 'keep' },
      { attempts: 2, backoff: { type: 'fixed', delayMs: 5 }, trace: { id: 'req-boom' } },
    );
    const job = await settled(service, id!);
    expect(job.state).toBe('failed');
    await eventually(() => byMessage('Job failed permanently').length === 1);

    const permanent = byMessage('Job failed permanently');
    expect(permanent).toHaveLength(1);
    expect(permanent[0]).toMatchObject({ level: 'ERROR', service: 'api', channel: 'failed-job', id: 'req-boom' });
    expect(permanent[0]).not.toHaveProperty('request');
    const extra = permanent[0]!.extraInfo as Record<string, any>;
    expect(extra).toMatchObject({ queue: 'glue-log-spec', jobId: id, jobName: 'boom', will_retry: false, attemptsMade: 2, maxAttempts: 2 });
    expect(extra.data.to).toBe('[redacted]');
    expect(extra.data.note).toBe('keep');
    expect(JSON.stringify(permanent)).not.toContain('jane.doe@example.com');
    expect(JSON.stringify(permanent)).not.toContain('someone@example.com');

    // Only the adapter reports the failure: one warn (attempt 1) + one permanent error, nothing else at error level.
    const errorish = lines.filter((line) => ['ERROR', 'CRITICAL'].includes(line.level));
    expect(errorish).toHaveLength(1);
    expect(byMessage('Job attempt failed')).toHaveLength(1);
    expect(jobLines(id!).every((line) => line.id === 'req-boom')).toBe(true);
  });

  it('AC-11: a deferred job writes Job deferred (info) under the job trace id, then completes', async () => {
    started = startQueueConsumer(new Probe(), service);
    const { id } = await service.producer.enqueue(queue, 'later', { n: 3 });
    const job = await settled(service, id!);

    expect(job.state).toBe('completed');
    const deferred = byMessage('Job deferred');
    expect(deferred).toHaveLength(1);
    expect(deferred[0]).toMatchObject({ level: 'INFO', service: 'api', channel: 'queue', id: `job:glue-log-spec:${id}` });
    expect(byMessage('Job attempt failed')).toHaveLength(0);
    expect(byMessage('Job failed permanently')).toHaveLength(0);
  });

  it('AC-37: start and stop lines: info, channel queue, operation queue-consumer, only queue/concurrency fields', async () => {
    started = startQueueConsumer(new TunedProbe(), service);
    await started.stop();
    started = undefined;

    const start = byMessage('Queue consumer started');
    const stop = byMessage('Queue consumer stopped');
    expect(start).toHaveLength(1);
    expect(stop).toHaveLength(1);
    expect(start[0]).toMatchObject({ level: 'INFO', service: 'api', channel: 'queue', operation: 'queue-consumer' });
    expect(start[0]!.extraInfo).toEqual({ queue: 'glue-log-spec', concurrency: 3 });
    expect(stop[0]).toMatchObject({ level: 'INFO', service: 'api', channel: 'queue', operation: 'queue-consumer' });
    expect(stop[0]!.extraInfo).toEqual({ queue: 'glue-log-spec' });
  });

  it('AC-37: default concurrency is 1 in the start line', () => {
    started = startQueueConsumer(new Probe(), service);
    expect(byMessage('Queue consumer started')[0]!.extraInfo).toEqual({ queue: 'glue-log-spec', concurrency: 1 });
  });

  it('AC-37: a failed start logs one critical (queue, error_name only, channel queue) and rethrows', () => {
    const boom = Object.assign(new Error('connect ECONNREFUSED redis://:s3cret@host'), { name: 'ConnectError' });
    const fakeService = { consumer: { consume: () => { throw boom; } } } as never;
    expect(() => startQueueConsumer(new Probe(), fakeService)).toThrow(boom);

    const failed = byMessage('Queue consumer failed to start');
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ level: 'CRITICAL', service: 'api', channel: 'queue', operation: 'queue-consumer' });
    expect(failed[0]!.extraInfo).toEqual({ queue: 'glue-log-spec', error_name: 'ConnectError' });
    expect(JSON.stringify(failed)).not.toContain('s3cret');
    expect(byMessage('Queue consumer started')).toHaveLength(0);
  });
});
