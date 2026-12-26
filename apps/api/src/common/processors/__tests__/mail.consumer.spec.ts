import { JOB_ERROR_500_MAIL, JOB_SEND_BATCH_EMAIL, JOB_SEND_MAIL } from '@repo/common-lib/constants/queues';
import { mailQueue } from '@repo/messaging/queues';
import { createMemoryMessaging, eventually, startQueueConsumer, storedJob } from 'src/common/testing/memory-messaging';
import { MailProcessor } from '../mail.processor';

/**
 * AC-19: the mail consumer on the in-memory adapter. Each job name reaches its provider call with
 * the payload as enqueued, and a provider failure is retried (the job id and attempts stay).
 */
describe('MailProcessor on the message service', () => {
  let service: ReturnType<typeof createMemoryMessaging>;
  let started: ReturnType<typeof startQueueConsumer>;
  let processor: MailProcessor;
  let mailService: { send: ReturnType<typeof vi.fn>; sendRaw: ReturnType<typeof vi.fn>; sendBatchRaw: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    service = createMemoryMessaging();
    mailService = {
      send: vi.fn().mockResolvedValue({ id: 'm1' }),
      sendRaw: vi.fn().mockResolvedValue({ id: 'm1' }),
      sendBatchRaw: vi.fn().mockResolvedValue([{ id: 'b1' }]),
    };
    processor = new MailProcessor(mailService as never, {} as never);
    started = startQueueConsumer(processor, service);
  });
  afterEach(async () => {
    await started.stop();
    await service.producer.close();
    vi.restoreAllMocks();
  });

  const done = (id: string, state = 'completed') =>
    eventually(() => storedJob(service, mailQueue.name, id)?.state === state, 3_000);

  it('consumes the queue "mail" and runs a single mail with the enqueued payload', async () => {
    expect(started.handle()?.queue).toBe('mail');
    const payload = { to: 'a@b.test', subject: 'Hi', html: '<p>x</p>' };
    const { id } = await service.producer.enqueue(mailQueue, JOB_SEND_MAIL, payload as never);
    await done(id!);
    expect(mailService.sendRaw).toHaveBeenCalledTimes(1);
    expect(mailService.sendRaw).toHaveBeenCalledWith(payload);
  });

  it('runs a batch with every message', async () => {
    const payload = [{ to: 'a@b.test' }, { to: 'c@d.test' }];
    const { id } = await service.producer.enqueue(mailQueue, JOB_SEND_BATCH_EMAIL, payload as never);
    await done(id!);
    expect(mailService.sendBatchRaw).toHaveBeenCalledWith(payload);
  });

  it('retries a failing provider call and ends failed after the attempts given', async () => {
    mailService.sendRaw.mockRejectedValue(new Error('provider 500'));
    const { id } = await service.producer.enqueue(mailQueue, JOB_SEND_MAIL, { to: 'a@b.test' } as never, {
      attempts: 2,
      backoff: { type: 'fixed', delayMs: 5 },
    });
    await done(id!, 'failed');
    expect(mailService.sendRaw).toHaveBeenCalledTimes(2);
    expect(storedJob(service, mailQueue.name, id!).attemptsMade).toBe(2);
  });

  it('has a handler for every mail job name', () => {
    expect(Object.keys(processor.handlers).sort()).toEqual([JOB_ERROR_500_MAIL, JOB_SEND_BATCH_EMAIL, JOB_SEND_MAIL].sort());
  });
});
