import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { emailPreferencesQueue } from '@repo/messaging/queues';
import { createMemoryMessaging, eventually, startQueueConsumer, storedJob } from 'src/common/testing/memory-messaging';
import { EmailPreferencesProcessor } from '../email-preferences.processor';

/**
 * AC-17 (pilot): the api consumer base on the in-memory adapter, no BullMQ or Redis. Exercises the
 * whole glue path: `QueueConsumer` start, the handler map, retry and the permanent-failure line.
 */
describe('EmailPreferencesProcessor on the message service', () => {
  const payload = { email: 'a@x.test', marketing: false } as never;
  let service: ReturnType<typeof createMemoryMessaging>;
  let createOrUpdateByEmail: ReturnType<typeof vi.fn>;
  let started: ReturnType<typeof startQueueConsumer>;
  let lines: LogEntry[];

  beforeEach(() => {
    lines = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
    service = createMemoryMessaging();
    createOrUpdateByEmail = vi.fn().mockResolvedValue({ id: 1 });
    started = startQueueConsumer(new EmailPreferencesProcessor({ createOrUpdateByEmail } as never), service);
  });

  afterEach(async () => {
    await started.stop();
    await service.producer.close();
    vi.restoreAllMocks();
  });

  it('runs an upsert job through the service once, with the payload', async () => {
    const { id } = await service.producer.enqueue(emailPreferencesQueue, 'upsert-email-preference-by-email', payload);

    await eventually(() => storedJob(service, emailPreferencesQueue.name, id!)?.state === 'completed');
    expect(createOrUpdateByEmail).toHaveBeenCalledTimes(1);
    expect(createOrUpdateByEmail).toHaveBeenCalledWith(payload);
    expect(storedJob(service, emailPreferencesQueue.name, id!).returnvalue).toEqual({ id: 1 });
  });

  it('registers its handle and logs the start once', () => {
    expect(started.registry.handles()).toHaveLength(1);
    expect(started.handle()?.queue).toBe('email-preferences');
    const startLines = lines.filter((entry) => entry.message === 'Queue consumer started');
    expect(startLines).toHaveLength(1);
    expect(startLines[0]!.extraInfo).toMatchObject({ queue: 'email-preferences', concurrency: 1 });
  });

  it('retries a job whose name has no handler, instead of failing it at once', async () => {
    const { id } = await service.producer.enqueue(emailPreferencesQueue, 'unknown-job' as never, payload, {
      attempts: 2,
      backoff: { type: 'fixed', delayMs: 10 },
    });

    await eventually(() => storedJob(service, emailPreferencesQueue.name, id!)?.state === 'failed');
    expect(storedJob(service, emailPreferencesQueue.name, id!).attemptsMade).toBe(2);
    expect(createOrUpdateByEmail).not.toHaveBeenCalled();
  });

  it('retries a failing handler while attempts remain, then logs one permanent failure', async () => {
    createOrUpdateByEmail.mockRejectedValue(new Error('db down'));
    const { id } = await service.producer.enqueue(emailPreferencesQueue, 'upsert-email-preference-by-email', payload, {
      attempts: 2,
      backoff: { type: 'fixed', delayMs: 10 },
    });

    await eventually(() => storedJob(service, emailPreferencesQueue.name, id!)?.state === 'failed');
    expect(createOrUpdateByEmail).toHaveBeenCalledTimes(2);
    expect(lines.filter((entry) => entry.message === 'Job attempt failed')).toHaveLength(1);
    const permanent = lines.filter((entry) => entry.message === 'Job failed permanently');
    expect(permanent).toHaveLength(1);
    expect(permanent[0]).toMatchObject({ service: 'api' });
  });
});
