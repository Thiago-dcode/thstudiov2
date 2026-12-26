import { Module } from '@nestjs/common';
import { WebhooksController } from './webhooks.controller';
import { WebhookProcessor } from './webhooks-processor.service';
import { PlanSubscriptionsModule } from '../plan-subscriptions/plan-subscriptions.module';
import { UserModule } from '../users/users.module';
import { PlanPricesModule } from '../plan-prices/plan-prices.module';
import { UserBenefitModule } from '../user-benefit/user-benefit.module';
import { UserMilestonesModule } from '../user-milestones/user-milestones.module';

@Module({
  imports: [
    PlanSubscriptionsModule,
    UserModule,
    PlanPricesModule,
    UserBenefitModule,
    UserMilestonesModule,
  ],
  controllers: [WebhooksController],
  providers: [
    WebhookProcessor,
  ],
})
export class WebhooksModule {}
