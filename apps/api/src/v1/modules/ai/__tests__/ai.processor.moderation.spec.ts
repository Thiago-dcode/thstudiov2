vi.mock('@repo/payments/services/payment-service/stripe', () => ({ stripe: {}, stripeWebhookSecret: '' }));
vi.mock('@repo/payments/services/payment-service/paypal', () => ({ paypal: {} }));
vi.mock('@repo/messaging/job-dispatcher', async () => ({
  ...(await vi.importActual<any>('@repo/messaging/job-dispatcher')),
  JobDispatcher: { createComputeUserMetricsJob: vi.fn().mockResolvedValue(undefined) },
}));

import { logService } from '@repo/logging/config/logging';
import { consoleLogger } from 'src/common/testing/console-logger';
import { JOB_RECORD_MEDIA_MODERATION } from '@repo/common-lib/constants/queues';
import { PERMANENT_BAN_THRESHOLD, STRIKES_TO_BAN } from '@repo/common-lib/constants/limits';
import { AiProcessor } from '../ai.processor';
import { runHandler } from 'src/common/testing/message-job';

const REASON = 'SECRETMODERATIONREASON the model described the image';

const build = (extra: { account_strikes: number; ban_count: number }, row: Record<string, unknown>) => {
  const lines: any[] = [];
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((line: unknown) => {
      try { lines.push(JSON.parse(String(line))); } catch { /* not a log line */ }
    });
  }
  vi.spyOn(logService, 'api').mockImplementation((cfg = {}) => consoleLogger(cfg));
  const moderation = { id: 77, is_allowed: true, severity: 1, reason: REASON, ...row };
  const deps = {
    mediaModerationRepository: { create: vi.fn().mockResolvedValue(moderation) },
    userExtraDataService: {
      findOneByUserId: vi.fn().mockResolvedValue({ id: 3, ...extra }),
      update: vi.fn().mockResolvedValue(undefined),
    },
    mailService: { send: vi.fn().mockResolvedValue(undefined) },
    userAccountBannedMail: { setUser: vi.fn().mockReturnValue({}) },
    userService: {
      banUser: vi.fn().mockResolvedValue(undefined),
      findOneCompacted: vi.fn().mockResolvedValue({ id: 9, language: 'EN', email: 'victim@example.com' }),
    },
    planSubscriptionsService: { cancel: vi.fn().mockResolvedValue(undefined) },
  };
  const processor = new AiProcessor(
    {} as never,
    deps.mediaModerationRepository as never,
    deps.userExtraDataService as never,
    deps.mailService as never,
    {} as never,
    deps.userAccountBannedMail as never,
    deps.userService as never,
    deps.planSubscriptionsService as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { emit: vi.fn() } as never,
  );
  return { processor, lines, deps };
};

const jobOf = (data: Record<string, unknown> = {}): any => ({
  id: 'm1',
  name: JOB_RECORD_MEDIA_MODERATION,
  queueName: 'ai',
  attemptsMade: 0,
  opts: { attempts: 3 },
  data: { user_id: 9, media_id: 41, ...data },
});

const named = (lines: any[], message: string) => lines.filter((l) => l.message === message);

describe('AiProcessor moderation lines', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AC-29: an allowed moderation logs "Moderation recorded" with only the listed keys and no strike', async () => {
    const { processor, lines } = build({ account_strikes: 0, ban_count: 0 }, {});
    await runHandler(processor, jobOf());
    const [line] = named(lines, 'Moderation recorded');
    expect(line.extraInfo).toEqual({ user_id: 9, moderation_id: 77, is_allowed: true, severity: 1, media_id: 41 });
    expect(line.operation).toBe('moderate-content');
    expect(line.extraInfo.user_id).toBe(9);
    expect(named(lines, 'Content rejected by moderation')).toHaveLength(0);
  });

  it('AC-29: a disallowed moderation logs warn "Content rejected by moderation" with the strike count', async () => {
    const { processor, lines } = build({ account_strikes: 0, ban_count: 0 }, { is_allowed: false, severity: 6 });
    await runHandler(processor, jobOf());
    const [line] = named(lines, 'Content rejected by moderation');
    expect(line.level).toBe('WARN');
    expect(line.extraInfo).toEqual({ user_id: 9, moderation_id: 77, severity: 6, account_strikes: 1 });
    expect(named(lines, 'Account ban applied')).toHaveLength(0);
  });

  it('AC-29: reaching STRIKES_TO_BAN logs warn "Account ban applied" {ban_count, permanent:false}', async () => {
    const { processor, lines, deps } = build({ account_strikes: STRIKES_TO_BAN - 1, ban_count: 0 }, { is_allowed: false });
    await runHandler(processor, jobOf());
    const [line] = named(lines, 'Account ban applied');
    expect(line.level).toBe('WARN');
    expect(line.extraInfo).toMatchObject({ ban_count: 1, permanent: false });
    expect(typeof line.extraInfo.ban_lift).toBe('string');
    expect(deps.userService.banUser).not.toHaveBeenCalled();
  });

  it('AC-29: the permanent ban threshold logs permanent:true', async () => {
    const { processor, lines, deps } = build(
      { account_strikes: STRIKES_TO_BAN - 1, ban_count: PERMANENT_BAN_THRESHOLD - 1 },
      { is_allowed: false },
    );
    await runHandler(processor, jobOf());
    expect(named(lines, 'Account ban applied')[0].extraInfo).toMatchObject({ permanent: true });
    expect(deps.planSubscriptionsService.cancel).toHaveBeenCalledWith(9);
  });

  it('AC-29: no line carries the moderation reason, the row or the user email', async () => {
    const { processor, lines } = build({ account_strikes: STRIKES_TO_BAN - 1, ban_count: 0 }, { is_allowed: false });
    await runHandler(processor, jobOf());
    const dumped = JSON.stringify(lines.filter((l) => l.channel === 'ai'));
    expect(dumped).not.toMatch(/SECRETMODERATIONREASON|victim@example\.com|"reason"/);
  });

  it('AC-29: the moderation message strings are constants', async () => {
    const { processor, lines } = build({ account_strikes: STRIKES_TO_BAN - 1, ban_count: 0 }, { is_allowed: false });
    await runHandler(processor, jobOf());
    for (const line of lines.filter((l) => l.operation === 'moderate-content')) {
      expect(line.message).not.toMatch(/\d/);
    }
  });

  it('AC-3 & AC-6: persists moderated_for via mediaModerationRepository.create and includes it on "Moderation recorded" (info)', async () => {
    const { processor, lines, deps } = build({ account_strikes: 0, ban_count: 0 }, { moderated_for: 'user_avatar' });
    await runHandler(processor, jobOf({ moderated_for: 'user_avatar' }));

    expect(deps.mediaModerationRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 9, moderated_for: 'user_avatar' }),
    );
    const [line] = named(lines, 'Moderation recorded');
    expect(line.level).toBe('INFO');
    expect(line.operation).toBe('moderate-content');
    expect(line.extraInfo).toEqual({
      user_id: 9,
      moderation_id: 77,
      is_allowed: true,
      severity: 1,
      media_id: 41,
      moderated_for: 'user_avatar',
    });
    expect(JSON.stringify(line)).not.toMatch(/SECRETMODERATIONREASON|victim@example\.com|"reason"/);
  });

  it('AC-6: includes moderated_for on "Content rejected by moderation" (warn) without leaking reason or email', async () => {
    const { processor, lines } = build(
      { account_strikes: 0, ban_count: 0 },
      { is_allowed: false, severity: 7, moderated_for: 'user_media_41' },
    );
    await runHandler(processor, jobOf({ moderated_for: 'user_media_41' }));

    const [line] = named(lines, 'Content rejected by moderation');
    expect(line.level).toBe('WARN');
    expect(line.operation).toBe('moderate-content');
    expect(line.extraInfo).toEqual({
      user_id: 9,
      moderation_id: 77,
      severity: 7,
      account_strikes: 1,
      moderated_for: 'user_media_41',
    });
    expect(JSON.stringify(line)).not.toMatch(/SECRETMODERATIONREASON|victim@example\.com|"reason"/);
  });

  it('AC-6: includes moderated_for on "Failed to record moderation" (error) with user_id and error_message, and omits when absent/null', async () => {
    const withTarget = build({ account_strikes: 0, ban_count: 0 }, {});
    withTarget.deps.mediaModerationRepository.create.mockRejectedValueOnce(new Error('db write failed'));

    await expect(
      runHandler(withTarget.processor, jobOf({ moderated_for: 'portfolio_thumbnail_work', reason: REASON })),
    ).rejects.toThrow('db write failed');

    const [errLine] = named(withTarget.lines, 'Failed to record moderation');
    expect(errLine.level).toBe('ERROR');
    expect(errLine.operation).toBe('moderate-content');
    expect(errLine.extraInfo).toEqual({
      user_id: 9,
      moderated_for: 'portfolio_thumbnail_work',
      error_message: 'db write failed',
    });
    expect(JSON.stringify(errLine)).not.toMatch(/SECRETMODERATIONREASON|victim@example\.com|"reason"/);

    // When moderated_for is null, key is omitted from extraInfo
    const withoutTarget = build({ account_strikes: 0, ban_count: 0 }, {});
    withoutTarget.deps.mediaModerationRepository.create.mockRejectedValueOnce(new Error('db write failed'));

    await expect(
      runHandler(withoutTarget.processor, jobOf({ moderated_for: null })),
    ).rejects.toThrow('db write failed');

    const [omittedLine] = named(withoutTarget.lines, 'Failed to record moderation');
    expect(omittedLine.extraInfo).toEqual({
      user_id: 9,
      error_message: 'db write failed',
    });
    expect(omittedLine.extraInfo).not.toHaveProperty('moderated_for');
  });

  it('AC-6: omits moderated_for from "Moderation recorded" and "Content rejected by moderation" when moderated_for is null', async () => {
    const { processor, lines } = build(
      { account_strikes: 0, ban_count: 0 },
      { is_allowed: false, severity: 6, moderated_for: null },
    );
    await runHandler(processor, jobOf({ moderated_for: null }));

    const [recorded] = named(lines, 'Moderation recorded');
    const [rejected] = named(lines, 'Content rejected by moderation');
    expect(recorded.extraInfo).not.toHaveProperty('moderated_for');
    expect(rejected.extraInfo).not.toHaveProperty('moderated_for');
  });
});
