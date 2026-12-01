import { Injectable } from "@nestjs/common";
import { Helpers } from "src/common/services/helpers.service";
import {
  FullService,
  PublicFullService,
  Service,
  ServiceIndexRequest,
  ServiceNeighbour,
} from "@repo/common-lib/types/service";
import { EntitySeoMetadata } from "@repo/common-lib/types/ai";
import { htmlToText } from "@repo/common-lib/utils/rich-text";
import { SERVICE_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import {
  CACHE_KEY_SERVICE_SEO,
  SEO_METADATA_CACHE_TTL,
} from "@repo/common-lib/constants/cache";
import { UserRepository } from "../users/users.repository";
import { ServiceRepository } from "../services/service.repository";
import { PublicViewerService } from "src/common/services/public-viewer.service";
import { PUBLIC_ENTITY_FILTERS, isHiddenFromPublic } from "src/common/utils/public-entity";
import { artistServicePath } from "@repo/common-lib/utils/artist-path";

/** Nest cache-manager TTL (ms). */
const CACHE_TTL = 1000 * 60 * 60 * 24;
/** Same window as `CACHE_TTL` — `getAsset` / S3 presign uses seconds. */
const CACHE_TTL_SECONDS = CACHE_TTL / 1000;

export const serviceCacheKeys = {
  bySlug: (userId: number, slug: string) => `service-${userId}-${slug}`,
  /** The visitor list (active, unblocked only); the owner's full list is never cached. */
  allByUser: (userId: number) => `services-user-public-${userId}`,
  highlightCount: (userId: number) => `service-highlight-count-${userId}`,
};

@Injectable()
export class UserServiceService {
  constructor(
    private readonly serviceRepository: ServiceRepository,
    private readonly userRepository: UserRepository,
    private readonly helpers: Helpers,
    private readonly publicViewer: PublicViewerService,
  ) { }

  async getById(userId: number, slug: string): Promise<FullService> {
    return this.resolveFullService(userId, slug);
  }

  /** The public service page; with `withNeighbours`, plus its prev/next in the artist's public list. */
  async getByUsername(
    username: string,
    slug: string,
    { withNeighbours = false }: { withNeighbours?: boolean } = {},
  ): Promise<FullService | PublicFullService> {
    const user = await this.userRepository.findByUsernameCompact(username);
    if (!user) return null;

    const service = await this.resolveFullService(user.id, slug);
    if (!service || !withNeighbours) return service;

    const { next, prev } = await this.serviceRepository.getNeighbours(service.id);
    const [signedNext, signedPrev] = await Promise.all([next, prev].map((n) => this.signNeighbour(n)));
    return { ...service, next: signedNext, prev: signedPrev };
  }

  private async signNeighbour(neighbour: ServiceNeighbour | null): Promise<ServiceNeighbour | null> {
    if (!neighbour?.thumbnail) return neighbour;
    return {
      ...neighbour,
      thumbnail: await this.helpers.getAsset(neighbour.thumbnail, { expireIn: CACHE_TTL_SECONDS }),
    };
  }

  /** Lean, locale-resolved SEO for generateMetadata — no full-graph load. */
  async getSeoMetadata(username: string, slug: string): Promise<EntitySeoMetadata | null> {
    const user = await this.userRepository.findByUsernameCompact(username);
    if (!user) return null;
    // Cache the thumbnail PATH (stable); sign `og_image` fresh per request (presigned URL expires ~1h).
    const cached = await this.helpers.cacheRemember(
      CACHE_KEY_SERVICE_SEO(user.id, slug),
      async () => {
        const meta = await this.serviceRepository.getSeoMetadataBySlug(slug, user.id);
        if (!meta) return null;
        return {
          title: meta.title,
          description: meta.description,
          seo_title: meta.seo_title,
          seo_description: meta.seo_description,
          thumbnail_path: meta.thumbnail,
          // The stored username, not the requested one: a case variant must not mint its own canonical.
          canonical_path: artistServicePath(user.username, slug),
          noindex: !meta.is_public,
        };
      },
      { ttl: SEO_METADATA_CACHE_TTL, append_language: true },
    );
    if (!cached) return null;
    const { thumbnail_path, ...rest } = cached;
    return {
      ...rest,
      // Stored as rich-text HTML (or legacy plain text); metadata needs plain text. Flattened after the
      // cache so entries cached before rich text existed come out the same way.
      description: rest.description
        ? htmlToText(rest.description, SERVICE_DESCRIPTION_ALLOWED_TAGS) || null
        : null,
      og_image: thumbnail_path ? await this.helpers.getAsset(thumbnail_path) : null,
    };
  }

  async getAllByUsername(
    username: string,
    filters?: Omit<ServiceIndexRequest, "user_id">,
  ): Promise<Service[]> {
    const user = await this.userRepository.findByUsernameCompact(username);
    if (!user) return [];

    // The atelier reads its own list here: the owner (and admins) see inactive and blocked services.
    if (await this.publicViewer.canSeeHidden(user.id)) {
      return this.resolveAllServices(user.id, filters);
    }

    if (this.shouldCacheServicesList(filters)) {
      return this.helpers.cacheRemember(
        serviceCacheKeys.allByUser(user.id),
        this.resolveAllServices(user.id, PUBLIC_ENTITY_FILTERS),
        { append_language: false, ttl: CACHE_TTL },
      );
    }

    return this.resolveAllServices(user.id, { ...filters, ...PUBLIC_ENTITY_FILTERS });
  }

  private shouldCacheServicesList(
    filters?: Omit<ServiceIndexRequest, "user_id">,
  ): boolean {
    if (filters == null) return true;
    const { paginated, page, is_featured, is_highlight, is_active, blocked } = filters;
    return (
      paginated !== true &&
      (page === undefined || page <= 1) &&
      typeof is_featured !== "boolean" &&
      typeof is_highlight !== "boolean" &&
      typeof is_active !== "boolean" &&
      typeof blocked !== "boolean"
    );
  }

  private async resolveFullService(userId: number, slug: string): Promise<FullService> {
    const service = await this.serviceRepository.getBySlug(slug, userId);
    if (!service) return null;
    // Inactive and blocked services exist only for their owner and admins: a 404 for anyone else.
    // The same rule applies to the linked portfolio, or its link would lead visitors to a 404.
    const serviceHidden = isHiddenFromPublic(service);
    const portfolioHidden = !!service.portfolio && isHiddenFromPublic(service.portfolio);
    if (serviceHidden || portfolioHidden) {
      const canSeeHidden = await this.publicViewer.canSeeHidden(service.user_id);
      if (serviceHidden && !canSeeHidden) return null;
      if (portfolioHidden && !canSeeHidden) service.portfolio = undefined;
    }

    if (service.thumbnail) {
      service.thumbnail = await this.helpers.getAsset(service.thumbnail, { expireIn: CACHE_TTL_SECONDS });
    }

    return service;
  }

  private async resolveAllServices(
    userId: number,
    filters?: Omit<ServiceIndexRequest, "user_id">,
  ): Promise<Service[]> {
    // Owner id goes after the client filters so a query param can never retarget the list.
    const services = await this.serviceRepository.getAll({
      ...filters,
      user_id: userId,
    });

    return await Promise.all(
      services.map(async (service) => ({
        ...service,
        thumbnail: service.thumbnail
          ? await this.helpers.getAsset(service.thumbnail, {
              expireIn: CACHE_TTL_SECONDS,
            })
          : undefined,
      })),
    );
  }
}
