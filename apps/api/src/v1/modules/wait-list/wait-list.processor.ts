import { Injectable } from '@nestjs/common';
import { MailService } from '@repo/backend-lib/services/mail-service';
import { maskEmail } from '@repo/logging/services/log-service';
import {
  JOB_CREATE_WAIT_LIST_ENTRY,
  JOB_INVITE_WAIT_LIST_BATCH,
  JOB_SEND_WAIT_LIST_VALIDATED_EMAIL,
} from '@repo/common-lib/constants/queues';
import { EnumType } from '@repo/common-lib/constants/enums';
import type { InvitationLink } from '@repo/common-lib/types/invitation-link';
import {
  CreateWaitListJobInput,
  InviteWaitListBatchJobInput,
  SendWaitListValidatedEmailJobInput,
} from '@repo/common-lib/types/wait-list';
import { generateUUID } from '@repo/common-lib/utils/uuid';
import { getBenefitMonths, getWaitListBenefitType } from '@repo/common-lib/utils/wait-list';
import { addDays } from 'date-fns';
import { getConfigValue } from '@repo/common-lib/config/utils';
import { DbUniqueViolationException } from '@repo/database/exceptions';
import { mailingAdmins } from '@repo/backend-lib/config/mailling';
import { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { waitListQueue, type WaitListJobs } from '@repo/messaging/queues';
import type { JobHandlers, MessageJob } from '@repo/messaging/services/message-service';
import { BenefitRepository } from '../benefits/benefit.repository';
import { InvitationLinkService } from '../invitation-links/invitation-link.service';
import { PlansService } from '../plans/plans.service';
import { WaitListAdminNotificationMail } from './mails/wait-list-admin-notification.mail';
import { WaitListInviteMail } from './mails/wait-list-invite.mail';
import { WaitListValidatedMail } from './mails/wait-list-validated.mail';
import { WaitListWelcomeMail } from './mails/wait-list-welcome.mail';
import { WAIT_LIST_SHOWCASE_PATH } from './wait-list.constants';
import { WaitListRepository } from './wait-list.repository';
import type { WaitList } from '@repo/common-lib/types/wait-list';
import { RequestService } from 'src/common/services/request.service';
import type { ApiLogger } from 'src/common/services/request.service';

type PreparedWaitListInvite = {
  entry: WaitList;
  invitationLink: InvitationLink;
  mailable: WaitListWelcomeMail;
};

@Injectable()
export class WaitListProcessor extends QueueConsumer<WaitListJobs> {
  readonly queue = waitListQueue;
  private static readonly INVITATION_EXPIRES_IN_DAYS = 7;

  private readonly logger: ApiLogger;

  constructor(
    private readonly waitListRepository: WaitListRepository,
    private readonly invitationLinkService: InvitationLinkService,
    private readonly benefitRepository: BenefitRepository,
    private readonly plansService: PlansService,
    private readonly mailService: MailService,
    private readonly waitListInviteMail: WaitListInviteMail,
    private readonly waitListWelcomeMail: WaitListWelcomeMail,
    private readonly waitListValidatedMail: WaitListValidatedMail,
    private readonly waitListAdminNotificationMail: WaitListAdminNotificationMail,
    private readonly requestService: RequestService,
  ) {
    super();
    this.logger = this.requestService.log('wait-list');
  }

  readonly handlers: JobHandlers<WaitListJobs> = {
    [JOB_CREATE_WAIT_LIST_ENTRY]: (job) => this.run(job, () => this.createWaitListEntry(job.payload)),
    [JOB_INVITE_WAIT_LIST_BATCH]: (job) => this.run(job, () => this.inviteWaitListBatch(job.payload)),
    [JOB_SEND_WAIT_LIST_VALIDATED_EMAIL]: (job) => this.run(job, () => this.sendValidatedEmail(job.payload)),
  };

  private async run(job: MessageJob, work: () => Promise<unknown>): Promise<unknown> {
    try {
      this.logger.info(`Processing wait list job: ${job.name}`, { job_id: job.id });
      return await work();
    } catch (error) {
      this.logger.error(
        `Wait list job failed: ${job.name} - ${error instanceof Error ? error.message : 'Unknown error'}`,
        error,
      );
      throw error;
    }
  }

  private async createWaitListEntry(data: CreateWaitListJobInput) {
    const normalizedEmail = this.normalizeEmail(data.email);
    const emailLog = maskEmail(normalizedEmail);

    try {
      let waitList = await this.waitListRepository.findByEmail(normalizedEmail);

      if (!waitList) {
        try {
          waitList = await this.waitListRepository.create({
            email: normalizedEmail,
            token: await generateUUID(),
            position: null,
            status: 'WAITING',
            redeemed_at: null,
            expires_at: null,
            validated_at: null,
            invitation_link_id: null,
            invitation_email_sent_at: null,
            welcome_email_sent_at: null,
            last_reminder_email_sent_at: null,
            reminder_count: 0,
            validated_email_sent_at: null,
            follow_up_email_sent_at: null,
            language: data.language,
          });
          this.logger.info(`Wait list DB entry created: ${emailLog}`, { entry_id: waitList.id });
        } catch (error) {
          if (!this.isUniqueEmailError(error)) {
            throw error;
          }

          waitList = await this.waitListRepository.findByEmail(normalizedEmail);
          if (!waitList) {
            throw error;
          }
          this.logger.info(`Wait list DB entry already exists (race): ${emailLog}`, { entry_id: waitList.id });
        }
      }

      if (waitList.validated_at) {
        this.logger.info(`Wait list entry already validated, skipping invite email: ${emailLog}`, { entry_id: waitList.id });
        return waitList;
      }

      // A re-signup before validating carries the language they're browsing in now; without this
      // every later email kept the first signup's language (entry 4 signed up from /es and got
      // everything in English).
      if (waitList.language !== data.language) {
        waitList = await this.waitListRepository.updateById(waitList.id, { language: data.language });
        this.logger.info(`Wait list entry language updated: ${emailLog}`, {
          entry_id: waitList.id,
          language: data.language,
        });
      }

      const ONE_HOUR_MS = 60 * 60 * 1000;
      if (
        waitList.invitation_email_sent_at
        && Date.now() - new Date(waitList.invitation_email_sent_at).getTime() < ONE_HOUR_MS
      ) {
        this.logger.info(`Skipping wait-list validation email (sent recently): ${emailLog}`, { email: emailLog, entry_id: waitList.id });
        return waitList;
      }

      await this.mailService.sendAsync(
        this.waitListInviteMail.setData(
          {
            email: waitList.email,
            validationUrl: `${getConfigValue('app').url}/wait-list/${waitList.token}`,
          },
          waitList.language,
        ),
        {
          jobId: `wait-list-validate-${waitList.id}`,
        },
        this.requestService.traceCarrier(),
      );

      await this.waitListRepository.updateById(waitList.id, {
        invitation_email_sent_at: new Date(),
      });

      this.logger.info(`Wait list validation email queued: ${emailLog}`, { entry_id: waitList.id });

      await this.notifyAdminsOfSignup(waitList);

      return waitList;
    } catch (error) {
      this.logger.error(
        `Failed to create wait list entry: ${emailLog} - ${error instanceof Error ? error.message : 'Unknown error'}`,
        error,
      );
      throw error;
    }
  }

  /**
   * "Your email is confirmed, your registration link is coming" — sent once, right after the
   * first successful validation.
   *
   * Skips anything no longer `WAITING`: an admin batch invite can reach an entry before this job
   * runs, and telling someone their access is "coming soon" after it arrived is worse than silence.
   */
  private async sendValidatedEmail(data: SendWaitListValidatedEmailJobInput) {
    const waitList = await this.waitListRepository.findById(data.wait_list_id);

    if (!waitList) {
      this.logger.warn(`Wait list entry not found for validated email: entry ${data.wait_list_id}`);
      return { sent: false };
    }

    const emailLog = maskEmail(waitList.email);

    if (!waitList.validated_at || waitList.validated_email_sent_at || waitList.status !== 'WAITING') {
      this.logger.info(`Skipping wait list validated email: ${emailLog}`, {
        entry_id: waitList.id,
        status: waitList.status,
        validated: Boolean(waitList.validated_at),
        already_sent: Boolean(waitList.validated_email_sent_at),
      });
      return { sent: false };
    }

    await this.mailService.sendAsync(
      this.waitListValidatedMail.setData(
        {
          email: waitList.email,
          showcaseUrl: `${getConfigValue('app').url}${WAIT_LIST_SHOWCASE_PATH}`,
        },
        waitList.language,
      ),
      {
        jobId: `wait-list-validated-mail-${waitList.id}`,
      },
      this.requestService.traceCarrier(),
    );

    await this.waitListRepository.updateById(waitList.id, {
      validated_email_sent_at: new Date(),
    });

    this.logger.info(`Wait list validated email queued: ${emailLog}`, { entry_id: waitList.id });

    return { sent: true };
  }

  /**
   * Mirrors the user's validation email with an internal alert to `ADMIN_EMAILS`.
   *
   * Never allowed to fail the job: the subscriber's email is already queued by this point,
   * so a broken admin notification must not trigger a retry that re-sends it to them.
   */
  private async notifyAdminsOfSignup(waitList: WaitList) {
    const emailLog = maskEmail(waitList.email);

    if (!mailingAdmins.length) {
      this.logger.warn(`Skipping wait-list admin notification: ADMIN_EMAILS is empty`, {
        entry_id: waitList.id,
      });
      return;
    }

    try {
      await this.mailService.sendAsync(
        this.waitListAdminNotificationMail.setData({
          email: waitList.email,
          entryId: waitList.id,
          language: waitList.language,
        }),
        {
          // Same stable-id scheme as the invite mail above: collapses concurrent duplicates,
          // while the 1h resend throttle keeps repeat signups from flooding the admin inbox.
          jobId: `wait-list-admin-notify-${waitList.id}`,
        },
        this.requestService.traceCarrier(),
      );

      this.logger.info(`Wait list admin notification queued: ${emailLog}`, {
        entry_id: waitList.id,
        recipients: mailingAdmins.length,
      });
    } catch (error) {
      this.logger.error(
        `Failed to queue wait list admin notification: ${emailLog} - ${error instanceof Error ? error.message : 'Unknown error'}`,
        error,
      );
    }
  }

  private async inviteWaitListBatch(data: InviteWaitListBatchJobInput) {
    const count = Math.floor(Number(data.count));

    if (!Number.isFinite(count) || count <= 0) {
      this.logger.warn(`Invalid wait list invite batch count: ${data.count}`);
      return { invited: 0 };
    }

    // Absent for an admin batch invite (no age requirement). An unparseable value is treated as
    // absent rather than silently becoming an Invalid Date, which Postgres would reject.
    const validatedBefore = data.validated_before ? new Date(data.validated_before) : undefined;
    if (validatedBefore && Number.isNaN(validatedBefore.getTime())) {
      this.logger.warn(`Ignoring unparseable validated_before: ${data.validated_before}`);
    }
    const cutoff = validatedBefore && !Number.isNaN(validatedBefore.getTime()) ? validatedBefore : undefined;

    this.logger.info(`Starting wait list batch invite: requested_count=${count}`, {
      validated_before: cutoff?.toISOString() ?? null,
    });

    try {
      const entries = await this.waitListRepository.claimWaitingBatch(count, cutoff);

      if (!entries.length) {
        this.logger.info('No waiting wait list entries found for batch invite.');
        return { invited: 0 };
      }

      this.logger.info(`Claimed ${entries.length} wait list entries for batch invite.`, {
        entry_ids: entries.map((entry) => entry.id),
        emails: entries.map((entry) => maskEmail(entry.email)),
        positions: entries.map((entry) => entry.position),
      });

      const expiresAt = addDays(new Date(), WaitListProcessor.INVITATION_EXPIRES_IN_DAYS);
      const appUrl = getConfigValue('app').url;
      this.logger.info(`Batch invite app url and expiry resolved`, {
        app_url: appUrl,
        expires_at: expiresAt.toISOString(),
      });

      const benefitTypes = new Set<EnumType<'BENEFIT_TYPE'>>();
      for (const entry of entries) {
        if (entry.position !== null) {
          benefitTypes.add(getWaitListBenefitType(entry.position));
        }
      }

      const uniqueBenefitTypes = Array.from(benefitTypes);
      const benefitList = await Promise.all(
        uniqueBenefitTypes.map((type) => this.benefitRepository.findByType(type)),
      );
      const benefitByType = new Map<EnumType<'BENEFIT_TYPE'>, Awaited<ReturnType<BenefitRepository['findByType']>>>(
        uniqueBenefitTypes.map((type, i) => [type, benefitList[i]]),
      );

      this.logger.info(`Batch invite benefits resolved`, {
        benefit_types: uniqueBenefitTypes,
        found_benefit_ids: uniqueBenefitTypes.map((type) => benefitByType.get(type)?.id ?? null),
      });

      const plans = await this.plansService.findActivePlans();
      const topTierPlan = plans.find((plan) => plan.top_tier) ?? null;
      const planName = topTierPlan?.name ?? '';
      this.logger.info(`Batch invite plan resolved`, {
        plan_name: planName || null,
        top_tier_plan_id: topTierPlan?.id ?? null,
        active_plans: plans.length,
      });

      const preparedResults = await Promise.allSettled(
        entries.map(async (entry) => this.prepareInviteWaitListEntry(entry, appUrl, benefitByType, planName)),
      );

      const preparedInvites = preparedResults.flatMap((result) =>
        result.status === 'fulfilled' && result.value ? [result.value] : [],
      );

      const failedCount = entries.length - preparedInvites.length;
      if (failedCount > 0) {
        this.logger.warn(`${failedCount}/${entries.length} wait list entries failed preparation for batch invite.`, {
          failed_entry_ids: entries
            .filter((entry) => !preparedInvites.some((invite) => invite.entry.id === entry.id))
            .map((entry) => entry.id),
        });
      }

      if (!preparedInvites.length) {
        this.logger.info('No wait list entries could be prepared for batch invite.');
        return { invited: 0 };
      }

      this.logger.info(`Queuing welcome emails for ${preparedInvites.length} wait list entries`, {
        entry_ids: preparedInvites.map((invite) => invite.entry.id),
        emails: preparedInvites.map((invite) => maskEmail(invite.entry.email)),
        invitation_link_ids: preparedInvites.map((invite) => invite.invitationLink.id),
        invitation_codes: preparedInvites.map((invite) => invite.invitationLink.code),
      });

      try {
        const mailJob = await this.mailService.sendBatchAsync(
          preparedInvites.map((invite) => invite.mailable),
          undefined,
          this.requestService.traceCarrier(),
        );

        if (!mailJob) {
          this.logger.error(
            `Wait list batch mail was not queued (empty content / preferences blocked). Reverting ${preparedInvites.length} entries to WAITING`,
            {
              entry_ids: preparedInvites.map((invite) => invite.entry.id),
              emails: preparedInvites.map((invite) => maskEmail(invite.entry.email)),
            },
          );

          await Promise.allSettled(
            preparedInvites.map((invite) =>
              this.waitListRepository.updateById(invite.entry.id, {
                status: 'WAITING',
                expires_at: null,
                invitation_link_id: null,
                welcome_email_sent_at: null,
                reminder_count: 0,
                last_reminder_email_sent_at: null,
              }),
            ),
          );

          return { invited: 0 };
        }

        this.logger.info(`Wait list welcome mail batch queued to MAIL_QUEUE`, {
          mail_job_id: mailJob.id,
          mail_job_name: mailJob.name,
          recipients: preparedInvites.length,
        });
      } catch (error) {
        this.logger.error(
          `Wait list batch mail send failed, reverting ${preparedInvites.length} entries to WAITING`,
          error,
        );

        await Promise.allSettled(
          preparedInvites.map((invite) =>
            this.waitListRepository.updateById(invite.entry.id, {
              status: 'WAITING',
              expires_at: null,
              invitation_link_id: null,
              welcome_email_sent_at: null,
              reminder_count: 0,
              last_reminder_email_sent_at: null,
            }),
          ),
        );

        throw error;
      }

      await Promise.allSettled(
        preparedInvites.map((invite) =>
          this.waitListRepository.updateById(invite.entry.id, {
            status: 'INVITED',
            expires_at: expiresAt,
            invitation_link_id: invite.invitationLink.id,
            welcome_email_sent_at: new Date(),
          }),
        ),
      );

      const invited = preparedInvites.length;

      this.logger.info(`Wait list batch invitations marked INVITED (mail queued, not yet confirmed delivered): ${invited}/${entries.length}`, {
        entry_ids: preparedInvites.map((invite) => invite.entry.id),
        emails: preparedInvites.map((invite) => maskEmail(invite.entry.email)),
      });

      return { invited };
    } catch (error) {
      this.logger.error(
        `Failed to invite wait list batch - ${error instanceof Error ? error.message : 'Unknown error'}`,
        error,
      );
      throw error;
    }
  }

  private async prepareInviteWaitListEntry(
    entry: WaitList,
    appUrl: string,
    benefitByType: Map<EnumType<'BENEFIT_TYPE'>, Awaited<ReturnType<BenefitRepository['findByType']>>>,
    planName: string,
  ): Promise<PreparedWaitListInvite | null> {
    const emailLog = maskEmail(entry.email);

    try {
      this.logger.info(`Preparing wait list invite: ${emailLog}`, {
        entry_id: entry.id,
        position: entry.position,
      });

      if (entry.position === null) {
        throw new Error(`Wait list entry ${entry.id} has no validated position`);
      }

      const benefitType = getWaitListBenefitType(entry.position);
      const benefit = benefitByType.get(benefitType);

      if (!benefit) {
        throw new Error(`Benefit ${benefitType} not found`);
      }

      // The link must expire with the invite: register only checks the link, so without this an
      // EXPIRED entry's code still registered and still claimed its tier's benefit.
      const invitationLink = await this.invitationLinkService.create({
        email:entry.email,
        benefit_type: benefitType,
        days_to_expire: WaitListProcessor.INVITATION_EXPIRES_IN_DAYS,
      },true);

      const registrationUrl = `${appUrl}/auth/register?ref=${invitationLink.code}`;

      this.logger.info(`Wait list invite prepared: ${emailLog}`, {
        entry_id: entry.id,
        benefit_type: benefitType,
        benefit_id: benefit.id,
        invitation_link_id: invitationLink.id,
        invitation_code: invitationLink.code,
        registration_url: registrationUrl,
        plan_name: planName || null,
        trial_days: benefit.trial_days,
      });

      return {
        entry,
        invitationLink,
        mailable: this.waitListWelcomeMail.setData(
          {
            email: entry.email,
            position: entry.position,
            benefitType,
            planName,
            trialDays: benefit.trial_days,
            benefitMonths: getBenefitMonths(benefit.trial_days),
            registrationUrl,
            expiresInDays: WaitListProcessor.INVITATION_EXPIRES_IN_DAYS,
          },
          entry.language,
        ),
      };
    } catch (error) {
      await this.waitListRepository.updateById(entry.id, {
        status: 'WAITING',
        expires_at: null,
        invitation_link_id: null,
        welcome_email_sent_at: null,
        reminder_count: 0,
        last_reminder_email_sent_at: null,
      });

      this.logger.error(
        `Failed to invite wait list entry: ${emailLog} - ${error instanceof Error ? error.message : 'Unknown error'}`,
        error,
      );
      return null;
    }
  }

  private normalizeEmail(email: string) {
    return email.trim().toLowerCase();
  }

  /**
   * The DB client normalizes SQLSTATE 23505 into `DbUniqueViolationException`, so the driver's
   * raw `code` never reaches here — matching on it left this always false and turned a lost
   * signup race into a thrown job instead of a recovery.
   */
  private isUniqueEmailError(error: unknown) {
    return error instanceof DbUniqueViolationException;
  }
}
