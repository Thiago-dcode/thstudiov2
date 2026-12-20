import { MiddlewareConsumer, Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, APP_PIPE, RouterModule } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { config, envFilePath } from '@repo/common-lib/config';
import { AuthModule } from './v1/modules/auth/auth.module';
import { UserModule } from './v1/modules/users/users.module';
import { ValidatorProviders } from './common/validators/validator.providers';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { PlansModule } from './v1/modules/plans/plans.module';
import { TestModule } from './route-test/test.module';
import { I18nModule, I18nJsonLoader } from 'nestjs-i18n';
import { join } from 'path';
import { ServicesModule } from './common/services/services.module';
import { VIEW_ENGINE } from './common/utils/constants';
import { RequestMiddleware } from './common/middlewares/request.middleware';
import { LanguageResolver } from './i18n/resolvers/language.resolver';
import { InterceptorProviders } from './common/intecerceptors/interceptor.providers';
import { filterProviders } from './common/filters/filter.providers';
import { JwtModule } from '@nestjs/jwt';
import { AppThrottlerGuard } from './common/guards/app-throttler.guard';
import { AuthGuard } from './common/guards/auth.guard';
import { UserStrikesGuard } from './common/guards/user-strikes.guard';
import { UserSessionsModule } from './v1/modules/user-sessions/user-sessions.module';
import { ThrottlerModule } from '@nestjs/throttler';
import { MediaModule } from './v1/modules/media/media.module';
import { DEFAULT_LANGUAGE } from '@repo/common-lib/constants/language';
import { getConfigValue } from '@repo/common-lib/config/utils';
import { CategoriesModule } from './v1/modules/categories/categories.module';
import { AdminModule } from './v1/modules/admin/admin.module';
import { PlanSubscriptionsModule } from './v1/modules/plan-subscriptions/plan-subscriptions.module';
import { WebhooksModule } from './v1/modules/webhooks/webhooks.module';
import { UtilsModule } from './v1/modules/utils/app-utils.module';
import { AboutPageModule } from './v1/modules/about-page/about-page.module';
import { UserStorageRequestModule } from './v1/modules/user-storage-requests/user-storage-request.module';
import { UserAboutPageModule } from './v1/modules/user-about-page/user-about-page.module';
import { UserMediaModule } from './v1/modules/user-media/user-media.module';
import { AiMediaModule } from './v1/modules/ai-media/ai-media.module';
import { AddressModule } from './v1/modules/addresses/address.module';
import { PortfolioModule } from './v1/modules/portfolios/portfolio.module';
import { UserPortfolioModule } from './v1/modules/user-portfolios/user-portfolio.module';
import { CollectionModule } from './v1/modules/collections/collection.module';
import { UserCollectionModule } from './v1/modules/user-collections/user-collection.module';
import { BullModule } from '@nestjs/bullmq';
import { UserExtraDataModule } from './v1/modules/user-extra-data/user-extra-data.module';
import { UserOauthProvidersModule } from './v1/modules/user-oauth-providers/user-oauth-providers.module';
import { AiProcessorModule } from './v1/modules/ai/ai-processor.module';
import { UserContactsModule } from './v1/modules/user-contacts/user-contacts.module';
import { UserFoldersModule } from './v1/modules/user-folders/user-folders.module';
import { UserNotificationsModule } from './v1/modules/user-notifications/user-notifications.module';
import { ServiceModule } from './v1/modules/services/service.module';
import { UserServiceModule } from './v1/modules/user-services/user-service.module';
import { LocationModule } from './v1/modules/locations/location.module';
import { RolesModule } from './v1/modules/roles/roles.module';
import { InvitationLinkModule } from './v1/modules/invitation-links/invitation-link.module';
import { UserBenefitModule } from './v1/modules/user-benefit/user-benefit.module';
import { UserDataModule } from './v1/modules/user-data/user-data.module';
import { UserSubscriptionModule } from './v1/modules/user-subscription/user-subscription.module';
import { PlanSubscriptionsProcessorModule } from './v1/modules/plan-subscriptions/plan-subscriptions-processor.module';
import { AccountDeletionModule } from './v1/modules/account-deletion/account-deletion.module';
import { CompleteAccountInvitationModule } from './v1/modules/complete-account-invitation/complete-account-invitation.module';
import { ContentReportModule } from './v1/modules/content-reports/content-report.module';
import { WaitListModule } from './v1/modules/wait-list/wait-list.module';
import { UserMilestonesModule } from './v1/modules/user-milestones/user-milestones.module';
import { EmailPreferencesModule } from './v1/modules/email-preferences/email-preferences.module';
import { UserEmailPreferencesModule } from './v1/modules/user-email-preferences/user-email-preferences.module';
import { AssetsModule } from './v1/modules/assets/assets.module';
import { LayoutModule } from './v1/modules/layouts/layout.module';
import { SitemapModule } from './v1/modules/sitemap/sitemap.module';
import { IndexNowModule } from './v1/modules/indexnow/indexnow.module';
import { EdgeCacheModule } from './v1/modules/edge-cache/edge-cache.module';
import { HealthModule } from './common/health/health.module';
// gen:imports:start
import { UserReviewsModule } from './v1/modules/user-reviews/user-reviews.module';
import { UserReviewPromptsModule } from './v1/modules/user-review-prompts/user-review-prompts.module';
import { BatchMediaUpdatesModule } from './v1/modules/batch-media-updates/batch-media-updates.module';
import { JournalsModule } from './v1/modules/journals/journals.module';
import { JournalAssetsModule } from './v1/modules/journal-assets/journal-assets.module';
import { EditorAssetsModule } from './v1/modules/editor-assets/editor-assets.module';
// gen:imports:end
/** Feature modules mounted at `api/v1/*` (not under `admin/`). */
const API_V1_MODULES = [
  AuthModule,
  UserModule,
  RolesModule,
  PlansModule,
  PlanSubscriptionsModule,
  UserSessionsModule,
  MediaModule,
  WebhooksModule,
  CategoriesModule,
  UtilsModule,
  AboutPageModule,
  UserStorageRequestModule,
  UserAboutPageModule,
  UserMediaModule,
  AiMediaModule,
  AddressModule,
  PortfolioModule,
  UserPortfolioModule,
  CollectionModule,
  UserCollectionModule,
  UserContactsModule,
  UserFoldersModule,
  UserNotificationsModule,
  ServiceModule,
  UserServiceModule,
  LocationModule,
  InvitationLinkModule,
  WaitListModule,
  UserBenefitModule,
  UserDataModule,
  UserSubscriptionModule,
  EmailPreferencesModule,
  UserEmailPreferencesModule,
  AssetsModule,
  LayoutModule,
  SitemapModule,
  IndexNowModule,
  ContentReportModule,
  /** `POST analytics/milestones/claim`; its service records milestones for auth, portfolios, ... */
  UserMilestonesModule,
  /** `dbcli gen:module --register` adds modules here (inside API_V1_MODULES, so a later controller mounts under api/v1). */
  // gen:modules:start
  UserReviewsModule,
  UserReviewPromptsModule,
  BatchMediaUpdatesModule,
  JournalsModule,
  JournalAssetsModule,
  EditorAssetsModule,
  // gen:modules:end
];
const ADMIN_V1_MODULES = [
  AdminModule
]
const ALL_APP_MODULES = [
  ...API_V1_MODULES,
  ...ADMIN_V1_MODULES,
  /** Bull AI worker + scheduled tasks (`AiTask`: AI credits reset cron). */
  AiProcessorModule,
  PlanSubscriptionsProcessorModule,
  /** Self-service account deletion: daily warning + hard-delete cron and its queue worker. */
  AccountDeletionModule,
  /** "Create your first portfolio" invitation drip: daily cron (artists with no portfolio/collection) and its queue worker. */
  CompleteAccountInvitationModule,
  /** Cloudflare purges of an artist's cached public pages when they change (queue worker). */
  EdgeCacheModule,
  /** Internal `GET /health` (main.ts), the queue-consumer watchdog and the stuck-job alert. No routes. */
  HealthModule,
  ServicesModule,
  UserExtraDataModule,
  UserOauthProvidersModule,
  // Test routes: `ProdGuard` already closes them in production; leaving the module out there
  // means the routes do not exist at all rather than relying on a guard staying in place.
  ...(getConfigValue('app').isProduction ? [] : [TestModule]),
];
@Module({
  imports: [
    RouterModule.register([
      ...API_V1_MODULES.map((module) => ({
        path: 'api/v1',
        module,
      })),
      ...ADMIN_V1_MODULES.map(module => {
        return { path: 'api/v1/admin', module }
      })
      ,
    ]),
    ConfigModule.forRoot({
      isGlobal: true,
      load: [config],
      envFilePath,
    }),
    ThrottlerModule.forRoot([
      {
        name: 'short',
        ttl: 1000,
        limit: 20,
      },
      {
        name: 'medium',
        ttl: 10000,
        limit: 50,
      },
      {
        name: 'long',
        ttl: 60000,
        limit: 150,
      },
    ]),
    BullModule.forRootAsync({
      // This allows the use of process.env or ConfigService
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        connection: {
          url: configService.get('redis.url')
        },
        // Global job settings (optional but recommended)
        defaultJobOptions: {
          removeOnComplete: 1000, // Keep last 1000 jobs in history
          removeOnFail: 5000,     // Keep failed jobs longer for debugging
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 1000,
          },
        },
      }),
    }),
    JwtModule.registerAsync({
      useFactory: (configService: ConfigService) => ({
        global: true,
        secret: configService.get('jwt.secret'),
        signOptions: { expiresIn: configService.get('jwt.expiresIn') },
      }),
      inject: [ConfigService],
    }),
    I18nModule.forRootAsync({
      // nestjs-i18n types `imports` as required against Nest 12's ModuleMetadata.
      imports: [],
      loader: I18nJsonLoader,
      useFactory: () => ({
        fallbackLanguage: DEFAULT_LANGUAGE,
        loaderOptions: {
          path: join(__dirname, 'i18n'),
          // Reload translations on file changes without a full app restart —
          // this only helps once a file/folder already exists under dist/i18n;
          // a brand-new top-level language folder still needs one restart so
          // Nest's asset-copy watcher (and this loader) can pick it up.
          watch: !getConfigValue('app').isProduction,
        },
        viewEngine: VIEW_ENGINE,
        disableMiddleware: true,
      }),
      resolvers: [LanguageResolver],
    }),
    EventEmitterModule.forRoot(),
    /** Registers `@Cron` / `@Interval` jobs from any imported module’s providers (e.g. `AiTask` in `AiProcessorModule`). */
    ScheduleModule.forRoot(),
    ...ALL_APP_MODULES,
  ],
  controllers: [],
  providers: [
    {
      provide: APP_GUARD,
      useClass: AppThrottlerGuard,
    },
    ...ValidatorProviders,
    ...InterceptorProviders,
    ...filterProviders,
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: UserStrikesGuard,
    },

    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: false,
        transform: true,
      }),
    },
  ],
})
export class AppModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestMiddleware).forRoutes('*');
  }
}
