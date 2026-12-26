import { MailService, Mailable } from '../mail.service';
import type { EmailDriver } from '../email-drivers/email-driver';

class TestMail extends Mailable {
  async envelope() {
    return { from: 'a@x.test', to: 'b@x.test', subject: 'hi' } as never;
  }
  async content() {
    return { text: 'hello' } as never;
  }
}

const setup = () => {
  const enqueue = vi.fn().mockResolvedValue({ id: 'j1', queue: 'mail', name: 'send-mail' });
  const service = new MailService({} as EmailDriver, { enqueue } as never);
  return { service, enqueue };
};

describe('MailService trace propagation', () => {
  it('AC-19: sendAsync(m, undefined, { id: "R" }) enqueues with the log config as the trace carrier', async () => {
    const { service, enqueue } = setup();
    await service.sendAsync(new TestMail(), undefined, { id: 'R' });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0][3].trace).toEqual({ id: 'R' });
  });

  it('AC-19: sendBatchAsync(ms, undefined, { id: "R" }) enqueues with the log config as the trace carrier', async () => {
    const { service, enqueue } = setup();
    await service.sendBatchAsync([new TestMail(), new TestMail()], undefined, { id: 'R' });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0][3].trace).toEqual({ id: 'R' });
  });

  it('AC-19: without a log config the trace carrier is empty', async () => {
    const { service, enqueue } = setup();
    await service.sendAsync(new TestMail());
    expect(enqueue.mock.calls[0][3].trace).toEqual({});
  });

  it('AC-19: a caller option wins over the defaults, the log config stays the trace', async () => {
    const { service, enqueue } = setup();
    await service.sendAsync(new TestMail(), { priority: 1 }, { id: 'R' });
    expect(enqueue.mock.calls[0][3]).toMatchObject({ priority: 1, trace: { id: 'R' } });
  });
});
