import { Processor } from '@nestjs/bullmq';
import { MailService } from '@repo/backend-lib/services/mail-service';
import { isFinalAttempt } from '@repo/backend-lib/utils';
import {
  COMPLETE_ACCOUNT_INVITATION_MIN_GAP_DAYS,
  COMPLETE_ACCOUNT_INVITATION_STEP_DAYS,
} from '@repo/common-lib/constants/limits';
import {
  COMPLETE_ACCOUNT_INVITATION_QUEUE,
  JOB_SEND_COMPLETE_ACCOUNT_INVITATION,
} from '@repo/common-lib/constants/queues';
import {
  CompleteAccountInvitationJobInput,
  CompleteAccountInvitationStep,
} from '@repo/common-lib/types/user';
import { Job } from 'bullmq';
import { GlobalProcessor } from 'src/common/processors/global.processor';
import { RequestService } from 'src/common/services/request.service';
import type { ApiLogger } from 'src/common/services/request.service';
import { UserRepository } from '../users/users.repository';
import {
  CompleteAccountInvitationMail,
  completeAccountInvitationCtaUrl,
} from './mails/complete-account-invitation.mail';

export type CompleteAccountInvitationSkipReason =
  | 'not-found'
  | 'account-not-eligible'
  | 'has-portfolio'
  | 'has-collection'
  | 'notifications-opted-out'
  | 'sequence-finished'
  | 'step-already-sent'
  | 'step-out-of-order'
  | 'not-due'
  | 'claim-lost'
  | 'mail-suppressed';

export type CompleteAccountInvitationResult =
  | { sent: true; step: CompleteAccountInvitationStep }
  | { sent: false; reason: CompleteAccountInvitationSkipReason };

/** The step that ends the sequence for good. */
const FINAL_STEP = COMPLETE_ACCOUNT_INVITATION_STEP_DAYS.length;

@Processor(COMPLETE_ACCOUNT_INVITATION_QUEUE)
export class CompleteAccountInvitationProcessor extends GlobalProcessor {
  private readonly logger: ApiLogger;

  constructor(
    private readonly userRepository: UserRepository,
    private readonly mailService: MailService,
    private readonly completeAccountInvitationMail: CompleteAccountInvitationMail,
    private readonly requestService: RequestService,
  ) {
    super();
    this.logger = this.requestService.log('complete-account-invitation', {
      operation: 'complete-account-invitation',
    });
  }

  async process(job: Job<CompleteAccountInvitationJobInput>): Promise<unknown> {
    switch (job.name) {
      case JOB_SEND_COMPLETE_ACCOUNT_INVITATION:
        return await this.send(job.data.user_id, job.data.step, job);
      default:
        throw new Error(`Job name "${job.name}" not recognized`);
    }
  }

  /** Every early return is logged: "why didn't they get it" is the usual question. */
  private skip(
    userId: number,
    step: CompleteAccountInvitationStep,
    reason: CompleteAccountInvitationSkipReason,
  ): CompleteAccountInvitationResult {
    this.logger.info('Complete account invitation skipped', {
      user_id: userId,
      invitation_step: step,
      reason,
    });
    return { sent: false, reason };
  }

  /**
   * Re-checks the user (they may have created a portfolio since the task queued this), claims the
   * step atomically and only then queues the mail. A failed enqueue releases the claim so the
   * BullMQ retry can send; never the other way round, so a retry can never send twice.
   */
  private async send(
    userId: number,
    step: CompleteAccountInvitationStep,
    job: Job<CompleteAccountInvitationJobInput>,
  ): Promise<CompleteAccountInvitationResult> {
    const state = await this.userRepository.getCompleteAccountInvitationState(
      userId,
      COMPLETE_ACCOUNT_INVITATION_STEP_DAYS,
      COMPLETE_ACCOUNT_INVITATION_MIN_GAP_DAYS,
    );
    if (!state) return this.skip(userId, step, 'not-found');
    if (!state.account_eligible) return this.skip(userId, step, 'account-not-eligible');
    if (state.has_portfolio) return this.skip(userId, step, 'has-portfolio');
    if (state.has_collection) return this.skip(userId, step, 'has-collection');
    if (state.notifications_opted_out) return this.skip(userId, step, 'notifications-opted-out');
    if (state.count >= FINAL_STEP) return this.skip(userId, step, 'sequence-finished');
    if (state.count >= step) return this.skip(userId, step, 'step-already-sent');
    if (state.count < step - 1) return this.skip(userId, step, 'step-out-of-order');
    if (!state.due) return this.skip(userId, step, 'not-due');

    const claimed = await this.userRepository.claimCompleteAccountInvitationStep(
      userId,
      step,
      COMPLETE_ACCOUNT_INVITATION_STEP_DAYS,
      COMPLETE_ACCOUNT_INVITATION_MIN_GAP_DAYS,
    );
    if (!claimed) return this.skip(userId, step, 'claim-lost');

    const lang = state.language ?? 'EN';
    let queued: unknown;
    try {
      queued = await this.mailService.sendAsync(
        this.completeAccountInvitationMail.setData(
          { email: state.email, name: state.name, step, ctaUrl: completeAccountInvitationCtaUrl(lang, step) },
          lang,
        ),
        { jobId: `complete-account-invitation-mail-${userId}-${step}` },
        this.requestService.traceCarrier(),
      );
    } catch (error) {
      const released = await this.release(userId, step, state.previous_sent_at);
      this.logger.error('Complete account invitation failed', {
        user_id: userId,
        invitation_step: step,
        step: 'enqueue-mail',
        released,
        error_name: error instanceof Error ? error.name : typeof error,
        will_retry: !isFinalAttempt(job),
      });
      throw error;
    }

    // Suppressed by the recipient's preferences (or nothing to send): hand the step back so a later
    // run can try again once the reason is gone.
    if (queued === null) {
      await this.release(userId, step, state.previous_sent_at);
      return this.skip(userId, step, 'mail-suppressed');
    }

    this.logger.success('Complete account invitation queued', {
      user_id: userId,
      invitation_step: step,
      final: step === FINAL_STEP,
    });
    return { sent: true, step };
  }

  /** `false` when the release itself failed: that step is then consumed without a mail (never a double send). */
  private async release(userId: number, step: CompleteAccountInvitationStep, previousSentAt: string) {
    try {
      return await this.userRepository.releaseCompleteAccountInvitationStep(userId, step, previousSentAt);
    } catch {
      return false;
    }
  }
}
