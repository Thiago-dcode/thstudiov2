import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { COMPLETE_ACCOUNT_INVITATION_QUEUE } from '@repo/common-lib/constants/queues';
import { EmailPreferencesModule } from '../email-preferences/email-preferences.module';
import { UserModule } from '../users/users.module';
import { CompleteAccountInvitationProcessor } from './complete-account-invitation.processor';
import { CompleteAccountInvitationTask } from './complete-account-invitation.task';
import { CompleteAccountInvitationMail } from './mails/complete-account-invitation.mail';

/**
 * "Create your first portfolio" invitation drip: the daily task picks artists with no portfolio and
 * no collection whose next email is due, and the queue processor re-checks, claims the step and
 * sends. The drip state lives on `users` (`complete_account_invitation_*`).
 */
@Module({
  imports: [
    EmailPreferencesModule,
    // `UserRepository`: the drip's eligibility, claim and release queries.
    UserModule,
    BullModule.registerQueue({ name: COMPLETE_ACCOUNT_INVITATION_QUEUE }),
  ],
  providers: [
    CompleteAccountInvitationTask,
    CompleteAccountInvitationProcessor,
    CompleteAccountInvitationMail,
  ],
  // Non-prod TestController triggers a run on demand.
  exports: [CompleteAccountInvitationTask],
})
export class CompleteAccountInvitationModule {}
