// Defensive: anything reaching UserService loads the payment clients.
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

const CARRIER = { service: 'api', id: 'TRACE-1' };
const PREVIOUS_SENT_AT = '2026-11-20 15:00:01.123456';

const state = (overrides: Partial<CompleteAccountInvitationState> = {}): CompleteAccountInvitationState => ({
  count: 0,
  account_eligible: true,
  has_portfolio: false,
  has_collection: false,
  notifications_opted_out: false,
  due: true,
  previous_sent_at: PREVIOUS_SENT_AT,
  email: 'ana@example.com',
  name: 'Ana Ruiz',
  language: 'ES',
  ...overrides,
});

describe('CompleteAccountInvitationProcessor', () => {
  const userRepository = {
    getCompleteAccountInvitationState: vi.fn(),
    claimCompleteAccountInvitationStep: vi.fn(),
    releaseCompleteAccountInvitationStep: vi.fn(),
  };
  const mailService = { sendAsync: vi.fn() };
  const mail = { setData: vi.fn((data, lang) => ({ data, lang })) };
  const logger = { info: vi.fn(), success: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn() };

  let processor: CompleteAccountInvitationProcessor;
  const run = (step: 1 | 2 | 3 = 1, { name = JOB_SEND_COMPLETE_ACCOUNT_INVITATION as string, attemptsMade = 0 } = {}) =>
    runHandler(processor, { name, data: { user_id: 7, step }, attemptsMade, opts: { attempts: 3 } } as never);

  const expectNoWrites = () => {
    expect(userRepository.claimCompleteAccountInvitationStep).not.toHaveBeenCalled();
    expect(userRepository.releaseCompleteAccountInvitationStep).not.toHaveBeenCalled();
    expect(mailService.sendAsync).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    userRepository.claimCompleteAccountInvitationStep.mockResolvedValue(true);
    userRepository.releaseCompleteAccountInvitationStep.mockResolvedValue(true);
    mailService.sendAsync.mockResolvedValue({ id: 'mail-job' });
    const requestService = consoleRequestService(logger as never);
    requestService.traceCarrier = () => CARRIER as never;
    processor = new CompleteAccountInvitationProcessor(
      userRepository as never,
      mailService as never,
      mail as never,
      requestService,
    );
  });

  describe('re-check skips (no claim, no mail, no DB write)', () => {
    it('AC-7: not-found', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(null);
      await expect(run()).resolves.toEqual({ sent: false, reason: 'not-found' });
      expectNoWrites();
    });

    it('AC-7: account-not-eligible', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ account_eligible: false }));
      await expect(run()).resolves.toEqual({ sent: false, reason: 'account-not-eligible' });
      expectNoWrites();
    });

    it('AC-7: has-portfolio', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ has_portfolio: true }));
      await expect(run()).resolves.toEqual({ sent: false, reason: 'has-portfolio' });
      expectNoWrites();
    });

    it('AC-7: has-collection', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ has_collection: true }));
      await expect(run()).resolves.toEqual({ sent: false, reason: 'has-collection' });
      expectNoWrites();
    });

    it('AC-7: notifications-opted-out', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ notifications_opted_out: true }));
      await expect(run()).resolves.toEqual({ sent: false, reason: 'notifications-opted-out' });
      expectNoWrites();
    });

    it('AC-7: sequence-finished (count >= 3)', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ count: 3 }));
      await expect(run(3)).resolves.toEqual({ sent: false, reason: 'sequence-finished' });
      expectNoWrites();
    });

    it('AC-7: step-already-sent (count >= job step)', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ count: 2 }));
      await expect(run(2)).resolves.toEqual({ sent: false, reason: 'step-already-sent' });
      expectNoWrites();
    });

    it('AC-7: step-out-of-order (count < step - 1)', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ count: 0 }));
      await expect(run(3)).resolves.toEqual({ sent: false, reason: 'step-out-of-order' });
      expectNoWrites();
    });

    it('AC-7: not-due', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ count: 1, due: false }));
      await expect(run(2)).resolves.toEqual({ sent: false, reason: 'not-due' });
      expectNoWrites();
    });

    it('AC-7: reads the state with the plan constants', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(null);
      await run();
      expect(userRepository.getCompleteAccountInvitationState).toHaveBeenCalledWith(7, [1, 7, 14], 3);
    });
  });

  describe('claim', () => {
    it('AC-8: claims (id, step, [1, 7, 14], 3) before sending', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ count: 1 }));
      await run(2);
      expect(userRepository.claimCompleteAccountInvitationStep).toHaveBeenCalledWith(7, 2, [1, 7, 14], 3);
      const claimOrder = userRepository.claimCompleteAccountInvitationStep.mock.invocationCallOrder[0];
      const sendOrder = mailService.sendAsync.mock.invocationCallOrder[0];
      expect(claimOrder).toBeLessThan(sendOrder);
    });

    it('AC-8: claim-lost enqueues no mail and releases nothing', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state());
      userRepository.claimCompleteAccountInvitationStep.mockResolvedValue(false);

      await expect(run()).resolves.toEqual({ sent: false, reason: 'claim-lost' });
      expect(mailService.sendAsync).not.toHaveBeenCalled();
      expect(userRepository.releaseCompleteAccountInvitationStep).not.toHaveBeenCalled();
    });

    it('AC-8: two concurrent jobs for the same user and step enqueue exactly one mail', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state());
      // The DB: the conditional UPDATE matches only while count is still 0.
      let count = 0;
      userRepository.claimCompleteAccountInvitationStep.mockImplementation(async (_id, step) => {
        await new Promise((r) => setTimeout(r, 1));
        if (count !== step - 1) return false;
        count += 1;
        return true;
      });

      const results = await Promise.all([run(1), run(1)]);

      expect(mailService.sendAsync).toHaveBeenCalledTimes(1);
      expect(results).toEqual(
        expect.arrayContaining([{ sent: true, step: 1 }, { sent: false, reason: 'claim-lost' }]),
      );
    });

    it('AC-8: a second run of the same job after success is step-already-sent', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValueOnce(state({ count: 0 }));
      await expect(run(1)).resolves.toEqual({ sent: true, step: 1 });

      userRepository.getCompleteAccountInvitationState.mockResolvedValueOnce(state({ count: 1, due: false }));
      await expect(run(1)).resolves.toEqual({ sent: false, reason: 'step-already-sent' });
      expect(mailService.sendAsync).toHaveBeenCalledTimes(1);
      expect(userRepository.claimCompleteAccountInvitationStep).toHaveBeenCalledTimes(1);
    });
  });

  describe('send', () => {
    it('AC-9: enqueues with the deterministic mail jobId, the trace carrier and the user language', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ count: 1 }));

      await expect(run(2)).resolves.toEqual({ sent: true, step: 2 });

      expect(mailService.sendAsync).toHaveBeenCalledTimes(1);
      const [mailable, options, carrier] = mailService.sendAsync.mock.calls[0];
      expect(options).toEqual({ jobId: 'complete-account-invitation-mail-7-2' });
      expect(carrier).toBe(CARRIER);
      expect(mailable.lang).toBe('ES');
      expect(mailable.data).toMatchObject({ email: 'ana@example.com', name: 'Ana Ruiz', step: 2 });
      expect(mailable.data.ctaUrl).toBe('https://a11studio.test/es/auth/login?redirectTo=create-portfolio&utm_source=a11studio&utm_medium=email&utm_campaign=first_portfolio_invitation&utm_content=step_2');
      expect(userRepository.releaseCompleteAccountInvitationStep).not.toHaveBeenCalled();
    });

    it('AC-9: falls back to EN when the user has no language', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ language: null as never }));

      await run(1);

      const [mailable] = mailService.sendAsync.mock.calls[0];
      expect(mailable.lang).toBe('EN');
      expect(mailable.data.ctaUrl).toBe('https://a11studio.test/auth/login?redirectTo=create-portfolio&utm_source=a11studio&utm_medium=email&utm_campaign=first_portfolio_invitation&utm_content=step_1');
    });
  });

  describe('failure / release', () => {
    it('AC-10: sendAsync throws -> release with the exact previous_sent_at text, then rethrow', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ count: 1 }));
      const boom = new Error('redis down');
      mailService.sendAsync.mockRejectedValue(boom);

      await expect(run(2)).rejects.toBe(boom);
      expect(userRepository.releaseCompleteAccountInvitationStep).toHaveBeenCalledWith(7, 2, PREVIOUS_SENT_AT);
    });

    it('AC-10: after a released failure, the BullMQ retry can claim and send', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ count: 0 }));
      mailService.sendAsync.mockRejectedValueOnce(new Error('redis down'));

      await expect(run(1, { attemptsMade: 0 })).rejects.toThrow('redis down');
      await expect(run(1, { attemptsMade: 1 })).resolves.toEqual({ sent: true, step: 1 });
      expect(mailService.sendAsync).toHaveBeenCalledTimes(2);
    });

    it('AC-10: still rethrows the mail error when the release itself fails', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state());
      mailService.sendAsync.mockRejectedValue(new Error('redis down'));
      userRepository.releaseCompleteAccountInvitationStep.mockRejectedValue(new Error('db down'));

      await expect(run(1)).rejects.toThrow('redis down');
    });

    it('AC-10: sendAsync returns null -> release, mail-suppressed, no throw', async () => {
      userRepository.getCompleteAccountInvitationState.mockResolvedValue(state({ count: 2 }));
      mailService.sendAsync.mockResolvedValue(null);

      await expect(run(3)).resolves.toEqual({ sent: false, reason: 'mail-suppressed' });
      expect(userRepository.releaseCompleteAccountInvitationStep).toHaveBeenCalledWith(7, 3, PREVIOUS_SENT_AT);
    });
  });

  it('throws on an unknown job name', async () => {
    await expect(run(1, { name: 'nope' })).rejects.toThrow(/nope/);
    expect(userRepository.getCompleteAccountInvitationState).not.toHaveBeenCalled();
  });
});
