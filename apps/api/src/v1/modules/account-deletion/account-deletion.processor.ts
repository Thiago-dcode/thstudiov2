import { Injectable } from '@nestjs/common';
import { MailService } from '@repo/backend-lib/services/mail-service';
import { accountDeletionQueue, type AccountDeletionJobs } from '@repo/messaging/queues';
import type { JobHandlers, MessageJob } from '@repo/messaging/services/message-service';
import { getConfigValue } from '@repo/common-lib/config/utils';
import {
  ACCOUNT_DELETION_GRACE_DAYS,
  ACCOUNT_DELETION_WARNING_DAYS_BEFORE,
} from '@repo/common-lib/constants/limits';
import {
  JOB_DELETE_USER_ACCOUNT,
  JOB_SEND_ACCOUNT_DELETION_WARNING,
} from '@repo/common-lib/constants/queues';
import { AccountDeletionJobInput, User } from '@repo/common-lib/types/user';
import { accountDeletionDate } from '@repo/common-lib/utils/account-deletion';
import { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { AccountDeletionWarningMail } from '../users/mails/account-deletion-warning.mail';
import { UserRepository } from '../users/users.repository';
import { UserService } from '../users/users.service';
import { RequestService } from 'src/common/services/request.service';
import type { ApiLogger } from 'src/common/services/request.service';

/** URL prefix per user language — the web uses `localePrefix: "as-needed"` (EN has none). */
const LOCALE_PREFIX: Record<string, string> = { EN: '', ES: '/es', PT: '/pt' };

@Injectable()
export class AccountDeletionProcessor extends QueueConsumer<AccountDeletionJobs> {
  readonly queue = accountDeletionQueue;
  private readonly logger: ApiLogger;

  constructor(
    private readonly userRepository: UserRepository,
    private readonly userService: UserService,
    private readonly mailService: MailService,
    private readonly accountDeletionWarningMail: AccountDeletionWarningMail,
    private readonly requestService: RequestService,
  ) {
    super();
    this.logger = this.requestService.log('account-deletion');
  }

  readonly handlers: JobHandlers<AccountDeletionJobs> = {
    [JOB_SEND_ACCOUNT_DELETION_WARNING]: (job) => this.run(job, () => this.sendWarning(job.payload.user_id)),
    [JOB_DELETE_USER_ACCOUNT]: (job) => this.run(job, () => this.userService.deleteAccount(job.payload.user_id)),
  };

  private async run(job: MessageJob<string, AccountDeletionJobInput>, work: () => Promise<unknown>): Promise<unknown> {
    try {
      return await work();
    } catch (error) {
      const failure = {
        user_id: job.payload?.user_id,
        error_name: error instanceof Error ? error.name : typeof error,
        error_message: error instanceof Error ? error.message : 'Unknown error',
        stack: error instanceof Error ? error.stack : undefined,
      };
      // A missed legal deletion needs a human, but only once retries are exhausted.
      if (job.isFinalAttempt) {
        this.logger.critical('Account deletion job failed permanently', { ...failure, will_retry: false });
      } else {
        this.logger.error('Account deletion job failed', { ...failure, will_retry: true });
      }
      throw error;
    }
  }

  /** Where the account stands, by the database clock (see `UserRepository.getDeletionState`). */
  private getState(userId: number) {
    return this.userRepository.getDeletionState(
      userId,
      ACCOUNT_DELETION_GRACE_DAYS,
      ACCOUNT_DELETION_WARNING_DAYS_BEFORE,
    );
  }

  /** Every early return is logged: "why didn't it warn" is the usual question. */
  private skip<T extends { reason: string }>(userId: number, result: T): T {
    this.logger.info('Account deletion step skipped', { user_id: userId, step: 'warning', reason: result.reason, operation: 'warning' });
    return result;
  }

  private async sendWarning(userId: number) {
    const state = await this.getState(userId);
    // Reopened (or already deleted) since the task queued this: nothing to warn about.
    if (!state?.flagged) return this.skip(userId, { sent: false, reason: 'not-flagged' });
    if (state.warned) return this.skip(userId, { sent: false, reason: 'already-sent' });
    if (!state.in_warning_window) return this.skip(userId, { sent: false, reason: 'not-due' });

    const user: User = await this.userRepository.findById(userId);
    const requestedAt = new Date(user.deletion_requested_at!);

    const lang = user.language ?? 'EN';
    const deletionDate = accountDeletionDate(requestedAt).toLocaleDateString(lang.toLowerCase(), {
      dateStyle: 'long',
      timeZone: 'UTC',
    });
    const reactivateUrl = `${getConfigValue('app').url}${LOCALE_PREFIX[lang] ?? ''}/auth/login?redirectTo=${encodeURIComponent('/atelier/settings')}`;

    await this.mailService.sendAsync(
      this.accountDeletionWarningMail.setData(
        { email: user.email, username: user.username, deletionDate, reactivateUrl },
        lang,
      ),
      { jobId: `account-deletion-warning-mail-${userId}-${requestedAt.getTime()}` },
      this.requestService.traceCarrier(),
    );
    // Stamped after queuing the mail: a crash in between re-sends at most once on retry, whereas
    // stamping first could lose the warning entirely.
    await this.userRepository.markDeletionWarningSent(userId);
    this.logger.info('Account deletion warning queued', { user_id: userId, operation: 'warning' });
    return { sent: true };
  }
}
