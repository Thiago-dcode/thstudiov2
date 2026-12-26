import { mailQueue } from '@repo/messaging/queues';
import { MailService, Mailable } from '../mail.service';
import { FactoryMailService } from '../factory-mail.service';
import type { EmailDriver } from '../email-drivers/email-driver';

class TestMail extends Mailable {
  constructor(private readonly body: { text?: string; html?: string } = { text: 'hello' }) {
    super();
  }
  async envelope() {
    return { from: 'a@x.test', to: 'b@x.test', subject: 'hi' };
  }
  async content() {
    return this.body;
  }
}

const setup = () => {
  const enqueue = vi.fn().mockResolvedValue({ id: 'j1', queue: 'mail', name: 'send-mail' });
  const service = new MailService({} as EmailDriver, { enqueue, enqueueBulk: vi.fn(), close: vi.fn() });
  return { service, enqueue };
};

afterEach(() => vi.useRealTimers());

describe('MailService enqueue through the producer', () => {
  it('AC-7: sendAsync enqueues send-mail on the mail queue with the legacy job options', async () => {
    vi.useFakeTimers({ now: 1_700_000_000_000 });
    const { service, enqueue } = setup();
    await service.sendAsync(new TestMail(), undefined, { id: 'R' });
    expect(enqueue).toHaveBeenCalledWith(
      mailQueue,
      'send-mail',
      { from: 'a@x.test', to: 'b@x.test', subject: 'hi', text: 'hello', html: undefined, cc: undefined, replyTo: undefined, headers: undefined },
      {
        priority: 10,
        removeOnComplete: true,
        removeOnFail: 5000,
        attempts: 3,
        backoff: { type: 'exponential', delayMs: 1000 },
        jobId: 'mail-1700000000000',
        trace: { id: 'R' },
      },
    );
  });

  it('AC-7: sendBatchAsync enqueues send-batch-email with a batch-mail job id and every sendable payload', async () => {
    vi.useFakeTimers({ now: 1_700_000_000_000 });
    const { service, enqueue } = setup();
    await service.sendBatchAsync([new TestMail(), new TestMail({}), new TestMail({ html: '<p>x</p>' })]);
    const [queue, name, payload, options] = enqueue.mock.calls[0];
    expect(queue).toBe(mailQueue);
    expect(name).toBe('send-batch-email');
    expect(payload).toHaveLength(2);
    expect(options).toMatchObject({ jobId: 'batch-mail-1700000000000', removeOnFail: 5000, attempts: 3 });
  });

  it('AC-7: the caller options merge over the defaults (delayMs, jobId)', async () => {
    const { service, enqueue } = setup();
    await service.sendAsync(new TestMail(), { jobId: 'content-report-admin-9', delayMs: 180_000 });
    expect(enqueue.mock.calls[0][3]).toMatchObject({ jobId: 'content-report-admin-9', delayMs: 180_000, priority: 10 });
  });

  it('AC-7: a mailable without content is not enqueued and answers null', async () => {
    const { service, enqueue } = setup();
    expect(await service.sendAsync(new TestMail({}))).toBeNull();
    expect(await service.sendBatchAsync([new TestMail({})])).toBeNull();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('AC-8: without a producer sendAsync and sendBatchAsync throw "a producer is required"', async () => {
    const service = new MailService({} as EmailDriver);
    await expect(service.sendAsync(new TestMail())).rejects.toThrow('a producer is required');
    await expect(service.sendBatchAsync([new TestMail()])).rejects.toThrow('a producer is required');
  });

  it('AC-7: the factory hands the producer to the service', async () => {
    const enqueue = vi.fn().mockResolvedValue({ id: '1', queue: 'mail', name: 'send-mail' });
    const service = FactoryMailService.createMailService('nodemailer', {}, { enqueue } as never);
    await service.sendAsync(new TestMail());
    expect(enqueue).toHaveBeenCalledTimes(1);
  });
});
