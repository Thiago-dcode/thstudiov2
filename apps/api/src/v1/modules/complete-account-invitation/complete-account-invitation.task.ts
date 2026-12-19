import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import {
  COMPLETE_ACCOUNT_INVITATION_MIN_GAP_DAYS,
  COMPLETE_ACCOUNT_INVITATION_STEP_DAYS,
} from '@repo/common-lib/constants/limits';
import { CRON_LOCK_TTL, runCronExclusive } from 'src/common/utils/cron-lock';
import { UserRepository } from '../users/users.repository';
import { RequestService } from 'src/common/services/request.service';
import type { ApiLogger } from 'src/common/services/request.service';

/**
 * Daily "create your first portfolio" invitation run: artists with no portfolio and no collection
 * get up to three emails (days 1, 7 and 14 from the sequence start).
 *
 * Only decides *who*; the processor re-checks each user (they may have created a portfolio since),
 * claims the step and sends, one job per user so a failure never blocks the others.
 */
@Injectable()
export class CompleteAccountInvitationTask {
  /** Blast-radius guard; anything over the cap is picked up by the next run. */
  private static readonly MAX_PER_RUN = 200;

  private readonly logger: ApiLogger;

  constructor(
    private readonly userRepository: UserRepository,
    private readonly requestService: RequestService,
  ) {
    this.logger = this.requestService.log('complete-account-invitation', {
      operation: 'complete-account-invitation',
    });
  }

  // 15:00 UTC: morning in the Americas, afternoon in Europe, clear of the 03:00/11:00/12:00 crons.
  @Cron('0 15 * * *', { name: 'complete-account-invitation', timeZone: 'UTC' })
  async handleCompleteAccountInvitations() {
    await runCronExclusive('complete-account-invitation', CRON_LOCK_TTL.daily, async () => {
      await this.queueInvitations();
    });
  }

  /**
   * Runs the selection + queueing immediately, bypassing the cron lock (which stays held for a day
   * after a scheduled run). Non-prod TestController only.
   */
  async runNowForTest(): Promise<number> {
    return this.queueInvitations();
  }

  // Windows are computed by the database clock inside the repository query.
  private async queueInvitations(): Promise<number> {
    const limit = CompleteAccountInvitationTask.MAX_PER_RUN;
    const due = await this.userRepository.findDueForCompleteAccountInvitation(
      COMPLETE_ACCOUNT_INVITATION_STEP_DAYS,
      COMPLETE_ACCOUNT_INVITATION_MIN_GAP_DAYS,
      limit,
    );
    for (const { id, step } of due) {
      await JobDispatcher.createCompleteAccountInvitationJob(
        { user_id: id, step },
        this.requestService.traceCarrier(),
      );
    }
    this.logger.info('Complete account invitations queued', {
      count: due.length,
      limit,
      capped: due.length === limit,
    });
    return due.length;
  }
}
