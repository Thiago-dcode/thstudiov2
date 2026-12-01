import { mailingNoreplyEmail } from '@repo/backend-lib/config/mailling';
import { ViewService } from '@repo/backend-lib/services/view-service';
import { getConfigValue } from '@repo/common-lib/config/utils';
import { buildRedirectToUrl } from '@repo/common-lib/constants/redirect-to';
import { CompleteAccountInvitationStep } from '@repo/common-lib/types/user';
import { Injectable } from '@nestjs/common';
import { I18nService } from 'nestjs-i18n';
import { ApiMailService } from 'src/common/mails/api-mail-service';
import { mailGreetingName } from 'src/common/mails/greeting-name';
import { localePathPrefix } from 'src/common/mails/locale-prefix';
import { EmailPreferencesService } from 'src/v1/modules/email-preferences/email-preferences.service';

export type CompleteAccountInvitationMailData = {
  email: string;
  /** Profile name; the greeting falls back to the nameless one, never the username. */
  name: string | null;
  step: CompleteAccountInvitationStep;
  /** Login, then the atelier's "create portfolio" page (`completeAccountInvitationCtaUrl`). */
  ctaUrl: string;
};

/** Benefit points shown in every variant — aligned with `complete-account-invitation-email.BENEFITS`. */
export const COMPLETE_ACCOUNT_INVITATION_BENEFIT_COUNT = 3;

/** The last step renders the "we won't email you about this again" note. */
const FINAL_STEP: CompleteAccountInvitationStep = 3;

const VIEW_PATH = 'emails/complete-account-invitation/invitation';
const TRANSLATE_PATH = 'complete-account-invitation-email';

/**
 * GA4 campaign attribution for the CTA click. `utm_content` tells the three steps apart, so the
 * report shows which email got the click. Fixed values only: never an id, email or name (GA terms).
 */
export const COMPLETE_ACCOUNT_INVITATION_UTM = {
  utm_source: 'a11studio',
  utm_medium: 'email',
  utm_campaign: 'first_portfolio_invitation',
} as const;

/**
 * The CTA: the localized login page with `redirectTo=create-portfolio` plus the UTM tags. A
 * signed-in user is sent straight to `/atelier/portfolios/create` by the web proxy; a signed-out one
 * lands there after login.
 */
export const completeAccountInvitationCtaUrl = (
  lang: string | null | undefined,
  step: CompleteAccountInvitationStep,
  appUrl: string = getConfigValue('app').url,
): string => {
  const utm = new URLSearchParams({ ...COMPLETE_ACCOUNT_INVITATION_UTM, utm_content: `step_${step}` });
  return `${buildRedirectToUrl(`${appUrl}${localePathPrefix(lang)}/auth/login`, 'create-portfolio')}&${utm}`;
};

/**
 * "Create your first portfolio": the invitation drip for artists with no portfolio and no
 * collection, three variants (days 1, 7 and 14). `NOTIFICATION`, so the `notifications` opt-out
 * silences it and the footer carries the unsubscribe link and `List-Unsubscribe` headers.
 */
@Injectable()
export class CompleteAccountInvitationMail extends ApiMailService {
  private data?: CompleteAccountInvitationMailData;

  constructor(
    viewService: ViewService,
    emailPreferencesService: EmailPreferencesService,
    i18nService: I18nService,
  ) {
    super(viewService, emailPreferencesService, {
      viewPath: VIEW_PATH,
      data: {},
      emailType: 'NOTIFICATION',
    }, i18nService);
  }

  setData(data: CompleteAccountInvitationMailData, lang?: string) {
    const mail = new CompleteAccountInvitationMail(
      this.viewService,
      this.emailPreferencesService!,
      this.i18nService!,
    );
    mail.data = data;
    if (lang) mail.lang = lang;

    const benefits = Array.from({ length: COMPLETE_ACCOUNT_INVITATION_BENEFIT_COUNT }, (_, index) =>
      mail.t(`${TRANSLATE_PATH}.BENEFITS.${index}`),
    );

    mail.viewParams = {
      viewPath: VIEW_PATH,
      data: {
        greetingName: mailGreetingName(data),
        step: data.step,
        stepKey: `STEP_${data.step}`,
        isFinal: data.step === FINAL_STEP,
        benefits,
        ctaUrl: data.ctaUrl,
        translatePath: TRANSLATE_PATH,
      },
      emailType: 'NOTIFICATION',
    };
    return mail;
  }

  protected async buildEnvelope() {
    const data = this.getData();
    return {
      from: `${mailingNoreplyEmail}`,
      to: data.email,
      // No name in the subject: the step alone sets it.
      subject: this.t(`${TRANSLATE_PATH}.STEP_${data.step}.SUBJECT`),
    };
  }

  private getData() {
    if (!this.data) {
      throw new Error('CompleteAccountInvitationMail requires data before rendering.');
    }
    return this.data;
  }
}
