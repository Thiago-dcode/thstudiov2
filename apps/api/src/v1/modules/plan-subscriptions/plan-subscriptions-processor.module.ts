import { Module } from '@nestjs/common';
import { PlanSubscriptionProcessor } from './plan-subscription.processor';
import { UserExtraDataModule } from '../user-extra-data/user-extra-data.module';
import { PlansModule } from '../plans/plans.module';
import { EmailPreferencesModule } from '../email-preferences/email-preferences.module';
import { SubscriptionChangedMail } from './mails/subscription-changed.mail';

@Module({
  imports: [
    UserExtraDataModule,
    PlansModule,
    EmailPreferencesModule,
  ],
  providers: [
    PlanSubscriptionProcessor,
    SubscriptionChangedMail,
  ],
})
export class PlanSubscriptionsProcessorModule {}
