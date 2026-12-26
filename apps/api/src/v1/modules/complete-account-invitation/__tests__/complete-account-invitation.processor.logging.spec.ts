vi.mock('@repo/payments/services/payment-service/stripe', () => ({ stripe: {}, stripeWebhookSecret: '' }));
vi.mock('@repo/payments/services/payment-service/paypal', () => ({ paypal: {} }));
vi.mock('@repo/common-lib/config/utils', () => ({
  getConfigValue: () => ({ url: 'https://a11studio.test' }),
}));

import { JOB_SEND_COMPLETE_ACCOUNT_INVITATION } from '@repo/common-lib/constants/queues';
import type { CompleteAccountInvitationState } from '@repo/common-lib/types/user';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { CompleteAccountInvitationProcessor } from '../complete-account-invitation.processor';
import { runHandler } from 'src/common/testing/message-job';

const EMAIL = 'victim@example.com';
const NAME = 'Zelda Quixote';

const state = (overrides: Partial<CompleteAccountInvitationState> = {}): CompleteAccountInvitationState => ({
  count: 0,
  account_eligible: true,
  has_portfolio: false,
  has_collection: false,
  notifications_opted_out: false,
  due: true,
  previous_sent_at: '2026-11-20 15:00:01.123456',
  email: EMAIL,
  name: NAME,
  language: 'PT',
  ...overrides,
});

const build = () => {
  const lines: any[] = [];
  const raw: string[] = [];
  const capture = (line: unknown) => {
    raw.push(String(line));
    try {
      lines.push(JSON.parse(String(line)));
    } catch {
      /* not a log line */
    }
  };
  vi.spyOn(console, 'log').mockImplementation(capture);
  vi.spyOn(console, 'warn').mockImplementation(capture);
  vi.spyOn(console, 'error').mockImplementation(capture);
  vi.spyOn(console, 'debug').mockImplementation(capture);

  const userRepository = {
    getCompleteAccountInvitationState: vi.fn().mockResolvedValue(state()),
    claimCompleteAccountInvitationStep: vi.fn().mockResolvedValue(true),
    releaseCompleteAccountInvitationStep: vi.fn().mockResolvedValue(true),
  };
  const mailService = { sendAsync: vi.fn().mockResolvedValue({ id: 'm' }) };
  const mail = { setData: vi.fn((data, lang) => ({ data, lang })) };
  const requestService = consoleRequestService();
  requestService.traceCarrier = () => ({ service: 'api' }) as never;
  const processor = new CompleteAccountInvitationProcessor(
    userRepository as never,
    mailService as never,
    mail as never,
    requestService,
  );
  const run = (step: 1 | 2 | 3 = 1, attemptsMade = 0) =>
    runHandler(processor, {
      name: JOB_SEND_COMPLETE_ACCOUNT_INVITATION,
      data: { user_id: 7, step },
      attemptsMade,
      opts: { attempts: 3 },
    } as never);
  return { run, lines, raw, userRepository, mailService };
};

const ours = (lines: any[]) => lines.filter((l) => l.channel === 'complete-account-invitation');

const expectNoPii = (raw: string[]) => {
  const all = raw.join('\n');
  expect(all).not.toContain(EMAIL);
  expect(all).not.toContain(NAME);
  expect(all).not.toMatch(/redirectTo|auth\/login|a11studio\.test/);
};

describe('CompleteAccountInvitationProcessor logging', () => {
  afterEach(() => vi.restoreAllMocks());

  it('AC-13: success writes exactly one success line with user_id, invitation_step and final', async () => {
    const { run, lines, raw, userRepository } = build();
    userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ count: 2 }));

    await run(3);

    const own = ours(lines);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({
      level: 'SUCCESS',
      channel: 'complete-account-invitation',
      operation: 'complete-account-invitation',
      message: 'Complete account invitation queued',
    });
    expect(own[0].extraInfo).toEqual({ user_id: 7, invitation_step: 3, final: true });
    expectNoPii(raw);
  });

  it('AC-13: success on a non-final step logs final: false', async () => {
    const { run, lines } = build();
    await run(1);
    expect(ours(lines)[0].extraInfo).toEqual({ user_id: 7, invitation_step: 1, final: false });
  });

  it.each([
    ['not-found', (r: any) => r.getCompleteAccountInvitationState.mockResolvedValue(null), 1],
    ['account-not-eligible', (r: any) => r.getCompleteAccountInvitationState.mockResolvedValue(state({ account_eligible: false })), 1],
    ['has-portfolio', (r: any) => r.getCompleteAccountInvitationState.mockResolvedValue(state({ has_portfolio: true })), 1],
    ['has-collection', (r: any) => r.getCompleteAccountInvitationState.mockResolvedValue(state({ has_collection: true })), 1],
    ['notifications-opted-out', (r: any) => r.getCompleteAccountInvitationState.mockResolvedValue(state({ notifications_opted_out: true })), 1],
    ['sequence-finished', (r: any) => r.getCompleteAccountInvitationState.mockResolvedValue(state({ count: 3 })), 3],
    ['step-already-sent', (r: any) => r.getCompleteAccountInvitationState.mockResolvedValue(state({ count: 1 })), 1],
    ['step-out-of-order', (r: any) => r.getCompleteAccountInvitationState.mockResolvedValue(state({ count: 0 })), 2],
    ['not-due', (r: any) => r.getCompleteAccountInvitationState.mockResolvedValue(state({ due: false })), 1],
    ['claim-lost', (r: any) => r.claimCompleteAccountInvitationStep.mockResolvedValue(false), 1],
  ] as const)('AC-13: skip %s writes exactly one info line with the reason', async (reason, arrange, step) => {
    const { run, lines, raw, userRepository } = build();
    arrange(userRepository);

    await expect(run(step as 1 | 2 | 3)).resolves.toEqual({ sent: false, reason });

    const own = ours(lines);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({
      level: 'INFO',
      operation: 'complete-account-invitation',
      message: 'Complete account invitation skipped',
    });
    expect(own[0].extraInfo).toEqual({ user_id: 7, invitation_step: step, reason });
    expectNoPii(raw);
  });

  it('AC-13: mail-suppressed writes exactly one info skip line', async () => {
    const { run, lines, raw, mailService } = build();
    mailService.sendAsync.mockResolvedValue(null);

    await run(1);

    const own = ours(lines);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ level: 'INFO', message: 'Complete account invitation skipped' });
    expect(own[0].extraInfo).toEqual({ user_id: 7, invitation_step: 1, reason: 'mail-suppressed' });
    expectNoPii(raw);
  });

  it('AC-13: a failed mail enqueue writes one error line with step enqueue-mail, released and error_name', async () => {
    const { run, lines, raw, mailService } = build();
    const err = new TypeError(`cannot send to ${EMAIL}`);
    mailService.sendAsync.mockRejectedValue(err);

    await expect(run(1, 0)).rejects.toBe(err);

    const own = ours(lines);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({
      level: 'ERROR',
      channel: 'complete-account-invitation',
      operation: 'complete-account-invitation',
      message: 'Complete account invitation failed',
    });
    expect(own[0].extraInfo).toMatchObject({
      user_id: 7,
      invitation_step: 1,
      step: 'enqueue-mail',
      released: true,
      error_name: 'TypeError',
      will_retry: true,
    });
    expect(own.some((l) => l.level === 'CRITICAL')).toBe(false);
    expectNoPii(raw);
  });

  it('AC-13: released is false when the release fails; will_retry is false on the final attempt; never critical', async () => {
    const { run, lines, raw, mailService, userRepository } = build();
    mailService.sendAsync.mockRejectedValue(new Error('redis down'));
    userRepository.releaseCompleteAccountInvitationStep.mockRejectedValue(new Error('db down'));

    await expect(run(1, 2)).rejects.toThrow('redis down');

    const own = ours(lines);
    expect(own).toHaveLength(1);
    expect(own[0].level).toBe('ERROR');
    expect(own[0].extraInfo).toMatchObject({ released: false, will_retry: false, step: 'enqueue-mail' });
    expectNoPii(raw);
  });
});
