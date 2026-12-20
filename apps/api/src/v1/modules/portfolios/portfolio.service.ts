import { BadRequestException, Injectable, UnauthorizedException } from "@nestjs/common";
import { MAX_HIGHLIGHT_PORTFOLIOS } from "@repo/common-lib/constants/highlights";
import type { HighlightCount } from "@repo/common-lib/types/general";
import type { FullPortfolio, OwnerPortfolio, Portfolio } from "@repo/common-lib/types/portfolio";
import { Helpers } from "src/common/services/helpers.service";
import { CreatePortfolioRequest } from "./requests/create-portfolio.request";
import { UpdatePortfolioRequest } from "./requests/update-portfolio.request";
import { IndexPortfolioRequest } from "./requests/index-portfolio.request";
import { UserExtraDataService } from "../user-extra-data/user-extra-data.service";
import { RequestService } from "src/common/services/request.service";
import { PortfolioRepository } from "./portfolio.repository";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { MAX_PORTFOLIO_ITEMS } from "@repo/common-lib/constants/limits";
import {
  ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
  HOMEPAGE_CHANGED_EVENT,
  UPDATE_PROFILE_STATUS_EVENT,
} from "@repo/common-lib/constants/events";
import { CACHE_KEY_FEATURED_PORTFOLIO, CACHE_KEY_PORTFOLIO_SEO } from "@repo/common-lib/constants/cache";
import { JobDispatcher, SINGLE_ENTITY_METADATA_DEBOUNCE_MS } from '@repo/messaging/job-dispatcher';
import { TABLES_ENUM } from "@repo/common-lib/constants/enums";
import { UpdateProfileStatusEvent } from "../profile-status/events/update-profile-status.event";
import { ArtistPublicPagesChangedEvent } from "../edge-cache/events/artist-public-pages-changed.event";
import { HomepageChangedEvent } from "../edge-cache/events/homepage-changed.event";
import { AiModerationService } from "@repo/ai/services/ai-moderation-service";
import { MediaModerationException } from "src/common/exceptions/media-moderation-exception";
import { ApiException } from "src/common/exceptions/api-exception";
import { Query } from "@repo/database/facades";
import { LayoutService } from "../layouts/layout.service";
import { insertWithUniqueSlug, resolveEntitySlug } from "src/common/utils/slug.util";
import { assertOwnedIds } from "src/common/utils/owned-ids.util";
import type { SortModulesResult } from "@repo/common-lib/types/sort-module";
import type { ModuleStatus } from "@repo/common-lib/types/module-status";
import { SortModulesRequest } from "src/common/requests/sort-modules.request";
import { UpdateModuleStatusRequest } from "src/common/requests/update-module-status.request";
import {
  reorderOwnedModules,
  updateOwnedModuleStatus,
  type SortableModuleLabels,
} from "src/common/utils/sortable-module.util";
import { ENTITY_CREATE_LOCK_TTL_MS, withUserLock } from "src/common/utils/user-lock";
import { descriptiveFilename, versionedAssetPath } from "src/common/utils/asset-path.util";
import { PublicViewerService } from "src/common/services/public-viewer.service";
import { CategoriesService } from "../categories/categories.service";
import { UserMilestonesService } from "../user-milestones/user-milestones.service";
import { PUBLIC_ENTITY_FILTERS } from "src/common/utils/public-entity";
import type { ApiLogger } from 'src/common/services/request.service';

const PORTFOLIO_LABELS: SortableModuleLabels = {
  subject: 'Portfolio',
  plural: 'portfolios',
  idKey: 'portfolio_id',
};

const CACHE_TTL = 1000 * 60 * 60 * 24;

/** Half an hour; see `findFeatured`. */
const FEATURED_PORTFOLIO_CACHE_TTL = 1000 * 60 * 30;

export const portfolioCacheKeys = {
  highlightCount: (userId: number) => `portfolio-highlight-count-${userId}`,
};

type FeaturedInvalidationTrigger = 'update' | 'status' | 'delete';

@Injectable()
export class PortfolioService {
  private readonly logger: ApiLogger;
  private readonly reorderLog: ApiLogger;
  private readonly statusLog: ApiLogger;
  private readonly featuredLog: ApiLogger;

  constructor(
    private readonly portfolioRepository: PortfolioRepository,
    private readonly requestService: RequestService,
    private readonly userExtraDataService: UserExtraDataService,
    private readonly eventEmitter: EventEmitter2,
    private readonly helpers: Helpers,
    private readonly aiModerationService: AiModerationService,
    private readonly layoutService: LayoutService,
    private readonly publicViewer: PublicViewerService,
    private readonly userMilestonesService: UserMilestonesService,
    private readonly categoriesService: CategoriesService,
  ) {
    this.logger = this.requestService.log('portfolios');
    this.reorderLog = this.requestService.log('portfolios', { operation: 'portfolio-reorder' });
    this.statusLog = this.requestService.log('portfolios', { operation: 'portfolio-status-update' });
    this.featuredLog = this.requestService.log('portfolios', { operation: 'featured-portfolio-invalidate' });
  }

  /**
   * Public route, also the atelier's list (`user_id` = the caller). Anyone else gets only active,
   * unblocked portfolios of visible accounts, whatever `is_active`/`blocked` they ask for.
   */
  async findAll(data: IndexPortfolioRequest) {
    const result = (await this.publicViewer.canSeeHidden(data.user_id))
      ? await this.portfolioRepository.getAll(data)
      : await this.portfolioRepository.getAll(
        // A list across every artist is always paged for visitors (see CollectionService.findAll).
        { ...data, ...PUBLIC_ENTITY_FILTERS, ...(data.user_id ? {} : { paginated: true }) },
        { visibleAccountsOnly: true },
      );
    return await Promise.all(
      result.map(async (portfolio) => {
        if (portfolio.thumbnail) {
          portfolio.thumbnail = await this.helpers.getAsset(portfolio.thumbnail);
        }
        return portfolio;
      }),
    );
  }

  /**
   * The atelier list (`GET /portfolios/mine`): every portfolio of the caller, empty, inactive and
   * blocked included, with `has_visible_media`. Scoped by the session, never by a `user_id` param.
   */
  async findAllForOwner(data: IndexPortfolioRequest): Promise<OwnerPortfolio[]> {
    // The repository sets `user_id` to the caller after the client filters.
    const result = await this.portfolioRepository.getAllForOwner(this.requestService.user.id, data);
    return Promise.all(
      result.map(async (portfolio) => ({
        ...portfolio,
        thumbnail: portfolio.thumbnail ? await this.helpers.getAsset(portfolio.thumbnail) : portfolio.thumbnail,
      })),
    );
  }

  /**
   * Rendered on every landing page view and identical for every visitor, but was re-querying the
   * database and re-resolving every media URL each time.
   *
   * Edits, toggles and deletes of the featured portfolio drop the entry in the request (see
   * `invalidateFeaturedIfAffected`), and the homepage purge job drops it again. The TTL is only the
   * fallback, and the one path left for the flag itself: nothing in the API writes
   * `portfolios.is_featured` (it is flipped in the database), so after such a flip drop the
   * `portfolio-featured` key from Redis by hand to publish sooner than half an hour.
   */
  async findFeatured(): Promise<FullPortfolio | null> {
    return this.helpers.cacheRemember(
      CACHE_KEY_FEATURED_PORTFOLIO,
      async () => {
        const portfolio = await this.portfolioRepository.getFeatured();
        if (!portfolio) return null;

        if (portfolio.thumbnail) {
          portfolio.thumbnail = await this.helpers.getAsset(portfolio.thumbnail);
        }

        return {
          ...portfolio,
          media: portfolio.media.length
            ? await Promise.all(portfolio.media.map(async (media) => ({
              ...media,
              thumbnail: media.thumbnail ? await this.helpers.getAsset(media.thumbnail) : undefined,
              video_preview: media.video_preview ? await this.helpers.getAsset(media.video_preview) : undefined,
              url: media.url ? await this.helpers.getAsset(media.url) : undefined,
            })))
            : portfolio.media,
        };
      },
      { ttl: FEATURED_PORTFOLIO_CACHE_TTL },
    );
  }

  /**
   * Derives the portfolio's permanent slug from its title, resolving collisions within
   * this user's portfolios only (two artists may share a slug — their URLs differ by username).
   * Must run before any slug-derived storage path is built.
   */
  private async resolveSlug(title: string, userId: number) {
    return resolveEntitySlug({
      title,
      fallbackPrefix: 'portfolio',
      exists: (candidate) => this.portfolioRepository.slugExists(candidate, userId),
    });
  }

  private async assertTitleIsFree(title: string, userId: number, excludeId?: number) {
    if (await this.portfolioRepository.titleExists(title, userId, excludeId)) {
      throw ApiException.titleAlreadyExists(
        'You already have a portfolio with this title. Please choose a different one.',
      );
    }
  }

  async countHighlights(): Promise<HighlightCount> {
    const userId = this.requestService.user.id;
    return this.helpers.cacheRemember(
      portfolioCacheKeys.highlightCount(userId),
      // Factory, not a started promise: passing the promise ran the query even on a cache hit,
      // and the hit path never awaited it — so a rejection surfaced as an unhandled rejection.
      () => this.resolveHighlightCount(userId),
      { append_language: false, ttl: CACHE_TTL },
    );
  }

  private async resolveHighlightCount(userId: number): Promise<HighlightCount> {
    const count = await this.portfolioRepository.countHighlights(userId);
    return { count };
  }

  private async invalidateHighlightCountCache(userId: number) {
    await this.helpers.deleteCached(portfolioCacheKeys.highlightCount(userId));
  }

  private async enforceHighlightLimit(
    userId: number,
    isHighlight: boolean | undefined,
    currentlyHighlighted = false,
  ) {
    if (isHighlight !== true || currentlyHighlighted) {
      return;
    }

    const count = await this.portfolioRepository.countHighlights(userId);
    if (count >= MAX_HIGHLIGHT_PORTFOLIOS) {
      throw ApiException.maxHighlights(
        `You can highlight up to ${MAX_HIGHLIGHT_PORTFOLIOS} portfolios on your profile page`,
      );
    }
  }

  private async enforcePortfolioItemsLimit(
    collectionIds: number[],
    mediaIds: number[],
  ) {
    const collectionMediaCount = collectionIds.length
      ? await Query.table(TABLES_ENUM.COLLECTION_MEDIA)
        .whereIn('collection_id', collectionIds)
        .count()
      : 0;

    const totalItemCount = mediaIds.length + collectionMediaCount;

    if (totalItemCount > MAX_PORTFOLIO_ITEMS) {
      throw ApiException.maxPortfolioItems(
        `Portfolios can have up to ${MAX_PORTFOLIO_ITEMS} items`,
      );
    }
  }

  async create(request: CreatePortfolioRequest) {
    // The cap check and the insert must not interleave with another create for the same user.
    return withUserLock(`create:portfolios:${request.user_id}`, ENTITY_CREATE_LOCK_TTL_MS, () =>
      this.createLocked(request),
    );
  }

  private async createLocked(request: CreatePortfolioRequest) {

    if (request.media?.length === 0 && request.collections?.length === 0) {
      throw new BadRequestException('Portfolios must have at least 1 media or 1 collection');
    }

    await this.enforcePortfolioItemsLimit(
      request.collections?.map((collection) => collection.id) ?? [],
      request.media?.map((media) => media.id) ?? [],
    );

    // Title first: it is the likeliest user error and the cheapest check, so it fails
    // before any upload or limit accounting happens.
    await this.assertTitleIsFree(request.title, request.user_id);
    await this.assertOwnsItems(request, request.user_id);
    if (request.categories?.length) {
      await this.categoriesService.assertCategoriesAllowedForUser(
        request.categories,
        this.requestService.user,
      );
    }
    const slug = await this.resolveSlug(request.title, request.user_id);

    await this.enforceHighlightLimit(request.user_id, request.is_highlight);
    await this.userExtraDataService.enforceEntityLimit(request.user_id, 'portfolios');

    const resolvedLayout = await this.layoutService.resolveLayoutConfig(
      request.layout?.layout_id,
      request.layout?.config,
    );

    let thumbnailPath = undefined;
    if (request.thumbnail) {
      thumbnailPath = versionedAssetPath(
        `users/${this.requestService.user.public_id}/portfolio/${slug}/${descriptiveFilename([slug], 'cover')}`,
      );
      this.logger.info('Uploading thumbnail', { path: thumbnailPath });
      await this.helpers.setAsset({
        asset: request.thumbnail,
        path: thumbnailPath,
        targetSizeMb: 0.5,
        targetQuality: 85
      });

      // Moderate content using the stored thumbnail
      const thumbnailUrl = await this.helpers.getAsset(thumbnailPath);
      const { moderation } = await this.aiModerationService.moderateContent(thumbnailUrl, {
        user_id: request.user_id,
        moderated_for: `portfolio_thumbnail_${slug}`,
      }, this.requestService.traceCarrier());

      // If not allowed → delete thumbnail and throw
      if (!moderation.is_allowed) {
        await this.helpers.deleteAsset(thumbnailPath);
        throw new MediaModerationException(moderation.reason);
      }
    }

    const portfolio = await insertWithUniqueSlug(
      slug,
      () => this.resolveSlug(request.title, request.user_id),
      (resolvedSlug) =>
        this.portfolioRepository.create({
          title: request.title,
          slug: resolvedSlug,
          description: request.description,
          user_id: request.user_id,
          media: request.media,
          collections: request.collections,
          categories: request.categories,
          thumbnail: thumbnailPath,
          is_highlight: request.is_highlight ?? false,
          is_active: request.is_active ?? true,
        }),
    );
    await this.layoutService.persistConfig(
      resolvedLayout.layout,
      portfolio.id,
      resolvedLayout.config,
    );
    await this.invalidateHighlightCountCache(request.user_id);
    await JobDispatcher.createComputeUserMetricsJob(request.user_id, this.requestService.traceCarrier());
    this.eventEmitter.emit(
      UPDATE_PROFILE_STATUS_EVENT,
      new UpdateProfileStatusEvent(request.user_id, { has_portfolio: true }),
    );
    await JobDispatcher.createGenerateSingleEntityMetadataJob(
      {
        entity: 'portfolio',
        id: portfolio.id,
        user_id: portfolio.user_id,
      },
      { delay: SINGLE_ENTITY_METADATA_DEBOUNCE_MS },
      this.requestService.traceCarrier(),
    );
    this.eventEmitter.emit(
      ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
      new ArtistPublicPagesChangedEvent(request.user_id),
    );
    // The SQL listed predicate is the real gate; this only skips a query for a hidden portfolio.
    // Never rejects.
    if (portfolio.is_active) {
      await this.userMilestonesService.recordFirstPortfolioPublished(portfolio.user_id, portfolio.id, 'portfolio-create');
    }
    return portfolio;

  }

  /** A portfolio may only gather the owner's own media and collections. */
  private async assertOwnsItems(
    request: Pick<CreatePortfolioRequest, 'media' | 'collections'>,
    userId: number,
  ) {
    await assertOwnedIds(TABLES_ENUM.MEDIA, request.media?.map((m) => m.id) ?? [], userId, 'Media');
    await assertOwnedIds(
      TABLES_ENUM.COLLECTIONS,
      request.collections?.map((c) => c.id) ?? [],
      userId,
      'Collection',
    );
  }

  async update(id: number, request: UpdatePortfolioRequest) {
    const portfolio = await this.portfolioRepository.getOneCompact(id);

    if (!portfolio) {
      throw new BadRequestException('Portfolio not found');
    }

    if (portfolio.user_id !== this.requestService.user.id) {
      throw new UnauthorizedException();
    }

    await this.enforceHighlightLimit(
      portfolio.user_id,
      request.is_highlight,
      portfolio.is_highlight,
    );

    // Update is atomic: media and collections are fully replaced, so at least 1 must be provided
    if ((!request.media || request.media.length === 0) && (!request.collections || request.collections.length === 0)) {
      throw new BadRequestException('Portfolios must have at least 1 media or 1 collection');
    }

    await this.enforcePortfolioItemsLimit(
      request.collections?.map((collection) => collection.id) ?? [],
      request.media?.map((media) => media.id) ?? [],
    );
    await this.assertOwnsItems(request, portfolio.user_id);
    if (request.categories?.length) {
      await this.categoriesService.assertCategoriesAllowedForUser(
        request.categories,
        this.requestService.user,
      );
    }

    // The slug is frozen at creation and never re-derived here, so only the title needs checking.
    // `id` is excluded so re-saving an unchanged title is not rejected as a self-collision.
    if (request.title) {
      await this.assertTitleIsFree(request.title, portfolio.user_id, id);
    }

    const resolvedLayout = request.layout
      ? await this.layoutService.resolveLayoutConfig(
        request.layout.layout_id,
        request.layout.config,
      )
      : null;

    // Handle thumbnail upload if a new one is provided
    let thumbnailPath: string | undefined;
    if (request.thumbnail) {
      // Each upload gets its own key so the CDN URL changes — overwriting in place left every
      // cache serving the old image. The previous object must therefore be deleted explicitly.
      thumbnailPath = versionedAssetPath(
        `users/${this.requestService.user.public_id}/portfolio/${portfolio.slug}/${descriptiveFilename([portfolio.slug], 'cover')}`,
      );
      this.logger.info('Uploading thumbnail', { path: thumbnailPath });

      // Delete old thumbnail if it exists
      if (portfolio.thumbnail) {
        await this.helpers.deleteAsset(portfolio.thumbnail);
      }

      await this.helpers.setAsset({
        asset: request.thumbnail,
        path: thumbnailPath,
        targetSizeMb: 0.5,
        targetQuality: 85,
      });

      // Moderate content using the stored thumbnail
      const thumbnailUrl = await this.helpers.getAsset(thumbnailPath);
      const { moderation } = await this.aiModerationService.moderateContent(thumbnailUrl, {
        user_id: portfolio.user_id,
        moderated_for: `portfolio_thumbnail_${id}`,
      }, this.requestService.traceCarrier());

      // If not allowed → delete thumbnail and throw
      if (!moderation.is_allowed) {
        await this.helpers.deleteAsset(thumbnailPath);
        throw new MediaModerationException(moderation.reason);
      }
    }

    // Never write `slug` here. `updateById` builds its column list from Object.keys() without
    // filtering undefined, so a present-but-undefined key would be bound and persisted as NULL.
    const updated = await this.portfolioRepository.updateById(id, {
      title: request.title,
      description: request.description,
      is_highlight: request.is_highlight,
      is_active: request.is_active,
      ...(thumbnailPath ? { thumbnail: thumbnailPath } : {}),
      media: request.media ?? [],
      collections: request.collections ?? [],
      categories: request.categories,
    });

    if (resolvedLayout) {
      await this.layoutService.persistConfig(
        resolvedLayout.layout,
        id,
        resolvedLayout.config,
      );
    }

    await this.invalidateHighlightCountCache(portfolio.user_id);

    // Content changed → drop cached SEO metadata (all locales). The slug is immutable,
    // so there is only ever one key to invalidate.
    await this.helpers.deleteCached(
      CACHE_KEY_PORTFOLIO_SEO(portfolio.user_id, portfolio.slug),
      { appended_language: true },
    );
    await this.invalidateFeaturedIfAffected(portfolio, 'update');
    this.eventEmitter.emit(
      ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
      new ArtistPublicPagesChangedEvent(portfolio.user_id),
    );
    // The SQL listed predicate is the real gate; this only skips a query for a hidden portfolio.
    // Never rejects.
    if (request.is_active ?? portfolio.is_active) {
      await this.userMilestonesService.recordFirstPortfolioPublished(portfolio.user_id, id, 'portfolio-update');
    }

    return updated;
  }

  /**
   * Saves the order the artist dragged their portfolios into. A partial list is allowed: rows that
   * are not sent keep their position. Another owner's id is answered exactly like a missing one,
   * so the response is not an ownership oracle, but it is logged `critical` because the UI can
   * only ever send the caller's own ids.
   */
  async updatePositions(request: SortModulesRequest): Promise<SortModulesResult> {
    return reorderOwnedModules({
      labels: PORTFOLIO_LABELS,
      table: TABLES_ENUM.PORTFOLIOS,
      log: this.reorderLog,
      userId: this.requestService.user.id,
      items: request.items,
      write: (userId, items) => this.portfolioRepository.updatePositions(userId, items),
      onChanged: (userId) => {
        this.eventEmitter.emit(
          ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
          new ArtistPublicPagesChangedEvent(userId),
        );
      },
    });
  }

  /**
   * Quick toggle of `is_highlight` / `is_active` from the atelier card. Mirrors the side effects
   * of `update()` for those two flags: highlight-count cache, SEO-metadata cache (its noindex
   * depends on `is_active`) and the edge purge.
   */
  async updateStatus(id: number, request: UpdateModuleStatusRequest): Promise<ModuleStatus> {
    const userId = this.requestService.user.id;
    const status = await updateOwnedModuleStatus({
      labels: PORTFOLIO_LABELS,
      log: this.statusLog,
      userId,
      id,
      request,
      getCurrent: (rowId) => this.portfolioRepository.getOneCompact(rowId),
      enforceHighlightLimit: (ownerId, isHighlight, current) =>
        this.enforceHighlightLimit(ownerId, isHighlight, current),
      write: (rowId, ownerId, input) => this.portfolioRepository.updateStatus(rowId, ownerId, input),
      onChanged: async (current) => {
        if (request.is_highlight !== undefined) {
          await this.invalidateHighlightCountCache(userId);
        }
        if (request.is_active !== undefined) {
          await this.helpers.deleteCached(
            CACHE_KEY_PORTFOLIO_SEO(userId, current.slug),
            { appended_language: true },
          );
        }
        await this.invalidateFeaturedIfAffected(current, 'status');
        this.eventEmitter.emit(
          ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
          new ArtistPublicPagesChangedEvent(userId),
        );
      },
    });
    // The SQL listed predicate is the real gate (a blocked portfolio records nothing). Never rejects.
    if (status.is_active === true) {
      await this.userMilestonesService.recordFirstPortfolioPublished(userId, id, 'portfolio-status');
    }
    return status;
  }

  async delete(id: number) {

    const portfolio = await this.portfolioRepository.getOneCompact(id);

    if (!portfolio) {
      throw new BadRequestException();
    }

    if (portfolio.user_id !== this.requestService.user.id) {

      throw new UnauthorizedException();
    }

    await Promise.all([
      portfolio.thumbnail ? this.helpers.deleteAsset(portfolio.thumbnail) : undefined,
      this.portfolioRepository.delete(id),
    ]);
    await this.invalidateFeaturedIfAffected(portfolio, 'delete');
    await this.invalidateHighlightCountCache(portfolio.user_id);
    await JobDispatcher.createComputeUserMetricsJob(portfolio.user_id, this.requestService.traceCarrier());
    const stillHasPortfolio = await this.portfolioRepository.exists({
      user_id: portfolio.user_id,
    });
    this.eventEmitter.emit(
      UPDATE_PROFILE_STATUS_EVENT,
      new UpdateProfileStatusEvent(portfolio.user_id, {
        has_portfolio: stillHasPortfolio,
      }),
    );
    this.eventEmitter.emit(
      ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
      new ArtistPublicPagesChangedEvent(portfolio.user_id),
    );
  }

  /**
   * Called after a write to `portfolio` (its pre-write row: the API never writes `is_featured`, so
   * that is also its current flag). Only the featured portfolio drops the landing's cached entry and
   * purges the homepage; any other portfolio is a no-op with no line. Never throws: the write has
   * already happened, and a failed drop is covered by the purge job's second drop and the TTL, so
   * the event is emitted either way.
   */
  private async invalidateFeaturedIfAffected(
    portfolio: Pick<Portfolio, 'id' | 'user_id' | 'is_featured'>,
    trigger: FeaturedInvalidationTrigger,
  ): Promise<void> {
    if (!portfolio.is_featured) return;
    const ids = { portfolio_id: portfolio.id, user_id: portfolio.user_id, trigger };
    try {
      await this.helpers.deleteCached(CACHE_KEY_FEATURED_PORTFOLIO);
      this.featuredLog.info('Featured portfolio cache invalidated', ids);
    } catch (error) {
      this.featuredLog.error('Featured portfolio cache invalidation failed', {
        ...ids,
        step: 'redis-delete',
        error_name: error instanceof Error ? error.name : 'UnknownError',
      });
    }
    this.eventEmitter.emit(HOMEPAGE_CHANGED_EVENT, new HomepageChangedEvent(portfolio.id));
  }
}