import { Injectable } from "@nestjs/common";
import { Helpers } from "src/common/services/helpers.service";

import {
  FullPortfolio,
  Portfolio,
  PortfolioIndexRequest,
  PortfolioNeighbour,
  PublicFullPortfolio,
} from "@repo/common-lib/types/portfolio";
import { EntitySeoMetadata } from "@repo/common-lib/types/ai";
import { htmlToText } from "@repo/common-lib/utils/rich-text";
import { PORTFOLIO_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import {
  CACHE_KEY_PORTFOLIO_SEO,
  SEO_METADATA_CACHE_TTL,
} from "@repo/common-lib/constants/cache";

import { UserRepository } from "../users/users.repository";
import { PortfolioRepository } from "../portfolios/portfolio.repository";
import { CollectionService } from "../collections/collection.service";
import { PublicViewerService } from "src/common/services/public-viewer.service";
import { PUBLIC_ENTITY_FILTERS, isHiddenFromPublic } from "src/common/utils/public-entity";
import { artistPortfolioPath } from "@repo/common-lib/utils/artist-path";

@Injectable()
export class UserPortfolioService {

  constructor(
    private readonly portfolioRepository: PortfolioRepository,
    private readonly userRepository: UserRepository,
    private readonly  collectionService: CollectionService,
    private readonly helpers: Helpers,
    private readonly publicViewer: PublicViewerService,
  ) { }

  /** Inactive and blocked portfolios exist only for their owner and admins: a 404 for anyone else. */
  private async visibleToCaller(portfolio: FullPortfolio | null): Promise<boolean> {
    if (!portfolio) return false;
    return !isHiddenFromPublic(portfolio) || this.publicViewer.canSeeHidden(portfolio.user_id);
  }

  async getById(userId: number, slug: string): Promise<FullPortfolio> {
    const portfolio = await this.portfolioRepository.getPublicBySlug(slug, userId);
    if (!(await this.visibleToCaller(portfolio))) return null;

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
          url: media.url ? await this.helpers.getAsset(media.url) : undefined
        })))
        : portfolio.media,
    };
  }
  /** The public portfolio page; with `withNeighbours`, plus its prev/next in the artist's public list. */
  async getByUsername(
    username: string,
    slug: string,
    { withNeighbours = false }: { withNeighbours?: boolean } = {},
  ): Promise<FullPortfolio | PublicFullPortfolio> {
    const user = await this.userRepository.findByUsernameCompact(username);
    if (!user) return null;
    const portfolio = await this.getPublic(user.id, slug);
    if (!portfolio || !withNeighbours) return portfolio;

    const { next, prev } = await this.portfolioRepository.getNeighbours(portfolio);
    const [signedNext, signedPrev] = await Promise.all([next, prev].map((n) => this.signNeighbour(n)));
    return { ...portfolio, next: signedNext, prev: signedPrev };
  }

  private async signNeighbour(neighbour: PortfolioNeighbour | null): Promise<PortfolioNeighbour | null> {
    if (!neighbour?.thumbnail) return neighbour;
    return { ...neighbour, thumbnail: await this.helpers.getAsset(neighbour.thumbnail) };
  }

  /**
   * The owner's editor (route scoped by `IsUserAuthPipe`): the portfolio even when it is empty,
   * with the media they switched off and every attached collection, so a save keeps all of them.
   */
  async getForOwner(userId: number, slug: string): Promise<FullPortfolio> {
    const portfolio = await this.portfolioRepository.getBySlugForOwner(slug, userId);
    if (!portfolio) return null;
    return this.signFull(
      portfolio,
      await this.collectionService.findPortfolioCollectionsForOwner(portfolio.id),
    );
  }

  /** The public read: `null` when empty for everyone; inactive/blocked only for owner and admins. */
  private async getPublic(userId: number, slug: string): Promise<FullPortfolio> {
    const portfolio = await this.portfolioRepository.getPublicBySlug(slug, userId);
    if (!(await this.visibleToCaller(portfolio))) return null;
    return this.signFull(
      portfolio,
      await this.collectionService.findPortfolioCollections(portfolio.id),
    );
  }

  private async signFull(
    portfolio: FullPortfolio,
    collections: FullPortfolio['collections'],
  ): Promise<FullPortfolio> {
    if (portfolio.thumbnail) {
      portfolio.thumbnail = await this.helpers.getAsset(portfolio.thumbnail);
    }
    return {
      ...portfolio,
      collections,
      media: portfolio.media.length
        ? await Promise.all(portfolio.media.map(async (media) => ({
          ...media,
          thumbnail: media.thumbnail ? await this.helpers.getAsset(media.thumbnail) : undefined,
          video_preview: media.video_preview ? await this.helpers.getAsset(media.video_preview) : undefined,
          url: media.url ? await this.helpers.getAsset(media.url) : undefined,
        })))
        : portfolio.media,
    };
  }

  /**
   * Lean, locale-resolved SEO for `generateMetadata` — does not load the full portfolio graph.
   * The copy is cached per (user, slug, language) and invalidated on portfolio update. Whether the
   * portfolio exists publicly (not empty) and its `noindex` are read fresh on every call: media
   * changes never invalidate that cache, and it also caches a `null`.
   */
  async getSeoMetadata(username: string, slug: string): Promise<EntitySeoMetadata | null> {
    const user = await this.userRepository.findByUsernameCompact(username);
    if (!user) return null;
    const state = await this.portfolioRepository.getPublicStateBySlug(slug, user.id);
    if (!state) return null;
    // Cache the thumbnail PATH (stable), not the signed URL — the presigned URL expires (~1h) well
    // before this 24h cache would, so `og_image` is signed fresh per request outside the cache.
    const cached = await this.helpers.cacheRemember(
      CACHE_KEY_PORTFOLIO_SEO(user.id, slug),
      async () => {
        const meta = await this.portfolioRepository.getSeoMetadataBySlug(slug, user.id);
        if (!meta) return null;
        return {
          title: meta.title,
          description: meta.description,
          seo_title: meta.seo_title,
          seo_description: meta.seo_description,
          thumbnail_path: meta.thumbnail,
          // The stored username, not the requested one: a case variant must not mint its own canonical.
          canonical_path: artistPortfolioPath(user.username, slug),
        };
      },
      { ttl: SEO_METADATA_CACHE_TTL, append_language: true },
    );
    if (!cached) return null;
    const { thumbnail_path, ...rest } = cached;
    return {
      ...rest,
      // After `rest`: entries cached before this rule still carry a stale `noindex` of their own.
      noindex: !state.is_public,
      // Stored as rich-text HTML (or legacy plain text); metadata needs plain text. Flattened after the
      // cache so entries cached before rich text existed come out the same way.
      description: rest.description ? htmlToText(rest.description, PORTFOLIO_DESCRIPTION_ALLOWED_TAGS) || null : null,
      og_image: thumbnail_path ? await this.helpers.getAsset(thumbnail_path) : null,
    };
  }

  async getAllByUsername(
    username: string,
    filters?: Omit<PortfolioIndexRequest, 'user_id'>,
  ): Promise<Portfolio[]> {
    const user = await this.userRepository.findByUsernameCompact(username);
    if (!user) return [];

    const visibility = (await this.publicViewer.canSeeHidden(user.id)) ? {} : PUBLIC_ENTITY_FILTERS;
    // Owner id goes after the client filters so a query param can never retarget the list.
    const portfolios = await this.portfolioRepository.getAll({ ...filters, user_id: user.id, ...visibility });

    return await Promise.all(portfolios.map(async (portfolio) => ({
      ...portfolio,
      thumbnail: portfolio.thumbnail ? await this.helpers.getAsset(portfolio.thumbnail) : undefined,
    })));
  }


}
