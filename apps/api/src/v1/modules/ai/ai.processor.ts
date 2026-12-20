import { Processor } from '@nestjs/bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Job } from 'bullmq';
import { LlmTokensUsageRepository } from './llm-tokens-usage.repository';
import { MediaModerationRepository } from './media-moderation.repository';
import { AiSeoService } from '@repo/ai/services/ai-seo-service';
import { MailService } from '@repo/backend-lib/services/mail-service';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { UserAiCreditsEndedMail } from '../user-extra-data/mails/user-metrics-ended';
import { UserAccountBannedMail } from '../users/mails/user-account-banned.mail';
import { UserService } from '../users/users.service';
import { PlanSubscriptionsService } from '../plan-subscriptions/plan-subscriptions.service';
import { PortfolioRepository } from '../portfolios/portfolio.repository';
import { CollectionRepository } from '../collections/collection.repository';
import { ServiceRepository } from '../services/service.repository';
import { UserRepository } from '../users/users.repository';

import { CreateLlmTokensUsageInput } from '@repo/common-lib/types/llm-tokens-usage';
import { CreateMediaModerationInput, MediaModeration } from '@repo/common-lib/types/media-moderation';
import {
  EntitySeoFields,
  GenerateEntityMetadataPayload,
  GenerateSingleEntityMetadataPayload,
  SeoTranslation,
} from '@repo/common-lib/types/ai';
import { UserProfile } from '@repo/common-lib/types/user';
import {
  STRIKES_TO_BAN,
  BAN_DURATION_DAYS,
  PERMANENT_BAN_THRESHOLD,
  CREDIT_CONSUMING_LLM_USAGE_TYPES,
} from '@repo/common-lib/constants/limits';
import { AiCreditsHelper } from '@repo/common-lib/utils/ai-credits';
import {
  AI_QUEUE,
  JOB_RECORD_LLM_USAGE,
  JOB_RECORD_MEDIA_MODERATION,
  JOB_GENERATE_ENTITY_METADATA,
  JOB_GENERATE_SINGLE_ENTITY_METADATA,
} from '@repo/common-lib/constants/queues';
import {
  CACHE_KEY_PORTFOLIO_SEO,
  CACHE_KEY_COLLECTION_SEO,
  CACHE_KEY_SERVICE_SEO,
} from '@repo/common-lib/constants/cache';
import { Helpers } from 'src/common/services/helpers.service';
import { GlobalProcessor } from 'src/common/processors/global.processor';
import { UserExtraDataService } from '../user-extra-data/user-extra-data.service';
import { ARTIST_PUBLIC_PAGES_CHANGED_EVENT } from '@repo/common-lib/constants/events';
import { ArtistPublicPagesChangedEvent } from '../edge-cache/events/artist-public-pages-changed.event';
import { apiLogger, apiTraceCarrier } from 'src/common/services/request.service';
import type { ApiLogger } from 'src/common/services/request.service';

@Processor(AI_QUEUE)
export class AiProcessor extends GlobalProcessor {
  private readonly logger = apiLogger('ai');

  constructor(
    private readonly llmTokensUsageRepository: LlmTokensUsageRepository,
    private readonly mediaModerationRepository: MediaModerationRepository,
    private readonly userExtraDataService: UserExtraDataService,
    private readonly mailService: MailService,
    private readonly userAiCreditsEndedMail: UserAiCreditsEndedMail,
    private readonly userAccountBannedMail: UserAccountBannedMail,
    private readonly userService: UserService,
    private readonly planSubscriptionsService: PlanSubscriptionsService,
    private readonly aiSeoService: AiSeoService,
    private readonly helpers: Helpers,
    private readonly portfolioRepository: PortfolioRepository,
    private readonly collectionRepository: CollectionRepository,
    private readonly serviceRepository: ServiceRepository,
    private readonly userRepository: UserRepository,
    private readonly eventEmitter: EventEmitter2,
  ) {
    super();
  }

  // ==================== JOB PROCESSOR ====================

  async process(job: Job): Promise<any> {
    switch (job.name) {
      case JOB_RECORD_LLM_USAGE:
        return await this.recordLlmUsage(job.data);
      case JOB_RECORD_MEDIA_MODERATION:
        return await this.handleMediaModeration(job.data);
      case JOB_GENERATE_ENTITY_METADATA:
        return await this.generateDueEntityMetadata(job.data);
      case JOB_GENERATE_SINGLE_ENTITY_METADATA:
        return await this.generateSingleEntityMetadata(job.data);
      default:
        throw new Error(`Job name "${job.name}" not recognized`);
    }
  }

  // ==================== JOB HANDLERS ====================

  private async recordLlmUsage(usageData: CreateLlmTokensUsageInput) {
    const log = apiLogger('ai', { operation: 'llm-tokens-usage' });
    try {
      const usage = await this.llmTokensUsageRepository.create(usageData);
      log.info(
        `Usage recorded for user [${usageData.user_id}]`,
        usage,
      );

      // Only user-initiated, credit-consuming usage can exhaust credits / trigger the email.
      // Platform-driven background SEO (portfolio/collection/service/user metadata) is excluded,
      // otherwise a user sitting one credit below their limit would be emailed every cron run.
      const isCreditConsuming = CREDIT_CONSUMING_LLM_USAGE_TYPES.includes(usageData.usage_type);
      // Weighted by usage_type so a video metadata call (3 credits) can cross the threshold in
      // one request instead of always assuming a 1-credit step.
      const creditCost = AiCreditsHelper.creditCost(usageData.usage_type);
      const creditsExhausted =
        isCreditConsuming &&
        (await this.userExtraDataService.checkAiCreditsExhausted(usageData.user_id, creditCost));

      if (creditsExhausted) {
        try {
          const user = await this.userService.findOneCompacted(usageData.user_id);
          if (user) {
            await this.mailService.send(
              this.userAiCreditsEndedMail.setUser(user, user.language),
            );
            log.info(`AI credits ended email sent to user ${usageData.user_id}`);
          }
        } catch (error) {
          log.error(
            `Failed to send AI credits email for user [${usageData.user_id}] - ${error instanceof Error ? error.message : 'Unknown error'}`,
            error,
          );
        }
      }

      await JobDispatcher.createComputeUserMetricsJob(usageData.user_id, apiTraceCarrier());

      return usage;
    } catch (error) {
      log.error(
        `Failed to record usage for user [${usageData.user_id}] - ${error instanceof Error ? error.message : 'Unknown error'}`,
        error,
      );
      throw error;
    }
  }



  private async handleMediaModeration(moderationData: CreateMediaModerationInput) {
    // Per-call operation and subject user: never the name builder on this shared logger.
    const fields = { operation: 'moderate-content' };
    const moderatedFor = moderationData.moderated_for || null;
    // Only the insert may fail the job. Once the row exists, a BullMQ retry would insert it again
    // and count the same violation twice (a second strike, a second ban step), so failures after
    // this point are logged and the job completes.
    let moderation: MediaModeration;
    try {
      moderation = await this.mediaModerationRepository.create(moderationData);
    } catch (error) {
      this.logger.error(
        'Failed to record moderation',
        {
          user_id: moderationData.user_id,
          ...(moderatedFor ? { moderated_for: moderatedFor } : {}),
          error_message: error instanceof Error ? error.message : 'Unknown error',
          ...fields,
        },
      );
      throw error;
    }
    // The listed keys only, never the row (its `reason` is model output about the content).
    const mediaId = (moderationData as { media_id?: number | null }).media_id ?? null;
    this.logger.info(
      'Moderation recorded',
      {
        user_id: moderationData.user_id,
        moderation_id: moderation.id,
        is_allowed: moderation.is_allowed,
        severity: moderation.severity,
        ...(moderatedFor ? { moderated_for: moderatedFor } : {}),
        ...(mediaId ? { media_id: mediaId } : {}),
        ...fields,
      },
    );

    try {

      if (moderation.severity > 7) {
        //send a email to support 
      }
      if (!moderation.is_allowed) {
        const extraData = await this.userExtraDataService.findOneByUserId(moderationData.user_id);

        const totalStrikes = extraData.account_strikes + 1;
        this.logger.warn(
          'Content rejected by moderation',
          {
            user_id: moderationData.user_id,
            moderation_id: moderation.id,
            severity: moderation.severity,
            account_strikes: totalStrikes,
            ...(moderatedFor ? { moderated_for: moderatedFor } : {}),
            ...fields,
          },
        );

        if (totalStrikes >= STRIKES_TO_BAN) {
          const newBanCount = extraData.ban_count + 1;
          const banStart = new Date();
          let banLift: Date;
          const isPermanentBan = newBanCount >= PERMANENT_BAN_THRESHOLD;
          if (isPermanentBan) {
            // Permanent ban
            banLift = new Date('9999-12-31');
            // Cancel the user's paid subscription
            await this.planSubscriptionsService.cancel(moderationData.user_id);
          } else {
            const durationDays = BAN_DURATION_DAYS[newBanCount] ?? 3;
            banLift = new Date(banStart);
            banLift.setDate(banLift.getDate() + durationDays);
          }




          await Promise.all([
            this.userExtraDataService.update(extraData.id, {
              ban_start: banStart,
              ban_lift: banLift,
              ban_count: newBanCount,
            }),
            ...(isPermanentBan
              ? [this.userService.banUser(moderationData.user_id, 'Account permanently banned due to repeated policy violations')]
              : []),
          ]);
          this.logger.warn(
            'Account ban applied',
            { user_id: moderationData.user_id, ban_count: newBanCount, ban_lift: banLift.toISOString(), permanent: isPermanentBan, ...fields },
          );

          const user = await this.userService.findOneCompacted(moderationData.user_id);
          if (user) {
            await this.mailService.send(
              this.userAccountBannedMail.setUser(user, user.language),
            );
            this.logger.info('Account banned email sent', { user_id: moderationData.user_id, ban_count: newBanCount, ...fields });
          }
        }

        await JobDispatcher.createComputeUserMetricsJob(moderationData.user_id, apiTraceCarrier());
      }



    } catch (error) {
      this.logger.error(
        'Moderation recorded but applying it failed',
        { user_id: moderationData.user_id, moderation_id: moderation.id, error_message: error instanceof Error ? error.message : 'Unknown error', ...fields },
      );
    }
    return moderation;
  }

  /** Batch job: find due rows for an entity type and generate metadata for each inline. */
  private async generateDueEntityMetadata(payload: GenerateEntityMetadataPayload) {
    const log = apiLogger('ai', { operation: `batch-${payload.entity}-metadata` });

    let dueRows: { id: number; user_id: number }[] = [];
    switch (payload.entity) {
      case 'portfolio':
        dueRows = await this.portfolioRepository.findDueForSeoGeneration();
        break;
      case 'collection':
        dueRows = await this.collectionRepository.findDueForSeoGeneration();
        break;
      case 'service':
        dueRows = await this.serviceRepository.findDueForSeoGeneration();
        break;
      case 'user':
        dueRows = await this.userRepository.findDueForSeoGeneration();
        break;
      default: {
        const exhaustive: never = payload.entity;
        throw new Error(`Unknown entity metadata type: ${exhaustive}`);
      }
    }

    if (!dueRows.length) {
      log.info(`No ${payload.entity}s due for metadata generation`);
      return { processed: 0, failed: 0 };
    }

    log.info(`Found ${dueRows.length} ${payload.entity}(s) due for metadata generation`);

    // Fan out: enqueue one job per due row so each entity is retried/backed-off independently
    // instead of processing the whole table sequentially inside this single (potentially hours-long) job.
    // Same deterministic id as the create/update path, so a nightly sweep never duplicates a refresh
    // that a recent edit already queued for this entity. No delay — due rows run immediately.
    for (const row of dueRows) {
      await JobDispatcher.createGenerateSingleEntityMetadataJob(
        { entity: payload.entity, id: row.id, user_id: row.user_id },
        undefined,
        apiTraceCarrier(),
      );
    }

    log.info(`Enqueued ${dueRows.length} ${payload.entity} metadata job(s)`);
    return { enqueued: dueRows.length };
  }

  /** Single-entity job: generate + persist SEO for one portfolio/collection/service/user. */
  private async generateSingleEntityMetadata(
    payload: GenerateSingleEntityMetadataPayload,
    log: ApiLogger = apiLogger('ai', { operation: `single-${payload.entity}-metadata` }),
  ) {
    const { entity, id, user_id } = payload;

    try {
      switch (entity) {
        case 'portfolio': {
          const portfolio = await this.portfolioRepository.getFullById(id);
          if (!portfolio) {
            log.warn(`Portfolio [${id}] not found, skipping`);
            return { skipped: true };
          }
          const artist = this.buildArtistContext(await this.userRepository.getUserProfileById(user_id));
          const { translations } = await this.aiSeoService.generatePortfolioMetadata(portfolio, artist, {
            portfolio_id: id,
            user_id,
          }, apiTraceCarrier());
          if (!this.hasSeo(translations)) {
            log.warn(`No metadata generated for portfolio [${id}], leaving unstamped to retry next run`);
            return { skipped: true };
          }
          await this.portfolioRepository.updateSeoById(id, this.enFallback(translations));
          await this.portfolioRepository.upsertSeoTranslations(id, translations);
          await this.helpers.deleteCached(CACHE_KEY_PORTFOLIO_SEO(user_id, portfolio.slug), {
            appended_language: true,
          });
          break;
        }
        case 'collection': {
          const collection = await this.collectionRepository.getFullById(id);
          if (!collection) {
            log.warn(`Collection [${id}] not found, skipping`);
            return { skipped: true };
          }
          const artist = this.buildArtistContext(await this.userRepository.getUserProfileById(user_id));
          const { translations } = await this.aiSeoService.generateCollectionMetadata(collection, artist, {
            collection_id: id,
            user_id,
          }, apiTraceCarrier());
          if (!this.hasSeo(translations)) {
            log.warn(`No metadata generated for collection [${id}], leaving unstamped to retry next run`);
            return { skipped: true };
          }
          await this.collectionRepository.updateSeoById(id, this.enFallback(translations));
          await this.collectionRepository.upsertSeoTranslations(id, translations);
          await this.helpers.deleteCached(CACHE_KEY_COLLECTION_SEO(user_id, collection.slug), {
            appended_language: true,
          });
          break;
        }
        case 'service': {
          const service = await this.serviceRepository.getFullById(id);
          if (!service) {
            log.warn(`Service [${id}] not found, skipping`);
            return { skipped: true };
          }
          const artist = this.buildArtistContext(await this.userRepository.getUserProfileById(user_id));
          const { translations } = await this.aiSeoService.generateServiceMetadata(service, artist, {
            service_id: id,
            user_id,
          }, apiTraceCarrier());
          if (!this.hasSeo(translations)) {
            log.warn(`No metadata generated for service [${id}], leaving unstamped to retry next run`);
            return { skipped: true };
          }
          await this.serviceRepository.updateSeoById(id, this.enFallback(translations));
          await this.serviceRepository.upsertSeoTranslations(id, translations);
          await this.helpers.deleteCached(CACHE_KEY_SERVICE_SEO(user_id, service.slug), {
            appended_language: true,
          });
          break;
        }
        case 'user': {
          const profile = await this.userRepository.getUserProfileById(id);
          // The bio is optional in the profile form (every artist on prod has it empty), and the
          // prompt already grounds on name, profession, categories and city — so it is not a gate.
          if (!profile || !profile.name || !profile.profession) {
            log.warn(`User profile [${id}] not found or missing name/profession, skipping`);
            return { skipped: true };
          }
          const { translations } = await this.aiSeoService.generateUserMetadata(profile, { user_id }, apiTraceCarrier());
          if (!this.hasSeo(translations)) {
            log.warn(`No metadata generated for user [${id}], leaving unstamped to retry next run`);
            return { skipped: true };
          }
          await this.userRepository.updateSeoById(id, this.enFallback(translations));
          await this.userRepository.upsertSeoTranslations(id, translations);
          break;
        }
        default: {
          const exhaustive: never = entity;
          throw new Error(`Unknown entity metadata type: ${exhaustive}`);
        }
      }

      // The artist's pages carry this SEO text in their <head>. The batch job needs no purge of its
      // own: it only fans out into these single-entity jobs.
      this.eventEmitter.emit(
        ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
        new ArtistPublicPagesChangedEvent(user_id),
      );
      log.info(`Metadata generated for ${entity} [${id}]`);
      return { success: true };
    } catch (error) {
      log.error(
        `Failed to generate metadata for ${entity} [${id}] (user ${user_id}) - ${error instanceof Error ? error.message : 'Unknown error'}`,
        error,
      );
      throw error;
    }
  }

  private hasSeo(translations: SeoTranslation[]): boolean {
    return translations.some((t) => !!(t.seo_title || t.seo_description));
  }

  /** Pick the EN row (fallback to first) to persist onto the main-table SEO columns. */
  private enFallback(translations: SeoTranslation[]): EntitySeoFields {
    const en = translations.find((t) => t.language_code === 'EN') ?? translations[0];
    return { seo_title: en?.seo_title ?? null, seo_description: en?.seo_description ?? null };
  }

  /**
   * Minimal artist signals passed to entity SEO generation. Whether the location is actually used is
   * decided per entity inside `AiSeoService` — services/profiles use it, portfolios/collections never do.
   */
  private buildArtistContext(profile: UserProfile | null) {
    return {
      display_name: profile
        ? [profile.name, profile.surname].filter(Boolean).join(' ') || null
        : null,
      profession: profile?.profession ?? null,
      city: profile?.address?.city ?? null,
      region: profile?.address?.state ?? null,
    };
  }
}
