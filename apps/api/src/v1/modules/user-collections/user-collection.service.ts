import { Injectable } from "@nestjs/common";
import { Helpers } from "src/common/services/helpers.service";
import {
  FullCollection,
  Collection,
  CollectionIndexRequest,
  PublicFullCollection,
} from "@repo/common-lib/types/collection";
import { EntitySeoMetadata } from "@repo/common-lib/types/ai";
import { htmlToText } from "@repo/common-lib/utils/rich-text";
import { COLLECTION_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import {
  CACHE_KEY_COLLECTION_SEO,
  SEO_METADATA_CACHE_TTL,
} from "@repo/common-lib/constants/cache";
import { UserRepository } from "../users/users.repository";
import { CollectionRepository } from "../collections/collection.repository";
import { PublicViewerService } from "src/common/services/public-viewer.service";
import { PUBLIC_ENTITY_FILTERS, isHiddenFromPublic } from "src/common/utils/public-entity";
import { artistCollectionPath } from "@repo/common-lib/utils/artist-path";

@Injectable()
export class UserCollectionService {
  constructor(
    private readonly collectionRepository: CollectionRepository,
    private readonly userRepository: UserRepository,
    private readonly helpers: Helpers,
    private readonly publicViewer: PublicViewerService,
  ) { }

  /**
   * The owner's editor (route scoped by `IsUserAuthPipe`): the collection even when it is empty,
   * with the media they switched off, so a save keeps them in the collection.
   */
  async getForOwner(userId: number, slug: string): Promise<FullCollection> {
    const collection = await this.collectionRepository.getBySlugForOwner(slug, userId);
    if (!collection) return null;
    return this.signFull(collection);
  }

  /** The public read: `null` when empty for everyone; inactive/blocked only for owner and admins. */
  async getById(userId: number, slug: string): Promise<FullCollection> {
    const collection = await this.collectionRepository.getPublicBySlug(slug, userId);
    if (!collection) return null;
    // Inactive and blocked collections exist only for their owner and admins: a 404 for anyone else.
    if (isHiddenFromPublic(collection) && !(await this.publicViewer.canSeeHidden(collection.user_id))) {
      return null;
    }
    return this.signFull(collection);
  }

  private async signFull(collection: FullCollection): Promise<FullCollection> {
    const [media, tags] = await Promise.all([
      collection.media.length
        ? Promise.all(collection.media.map(async (media) => ({
          ...media,
          thumbnail: media.thumbnail ? await this.helpers.getAsset(media.thumbnail) : undefined,
          video_preview: media.video_preview ? await this.helpers.getAsset(media.video_preview) : undefined,
          url:  media.url ? await this.helpers.getAsset(media.url) : undefined,
        })))
        : Promise.resolve(collection.media),
      // Aggregate the media's content tags → CollectionPage.keywords (localized).
      this.collectionRepository.getTagsByCollectionId(collection.id),
    ]);

    return { ...collection, media, tags };
  }

  /**
   * Lean, locale-resolved SEO for generateMetadata — no full-graph load. The copy is cached; whether
   * the collection exists publicly (not empty) and its `noindex` are read fresh on every call, since
   * media changes never invalidate that cache (see `UserPortfolioService.getSeoMetadata`).
   */
  async getSeoMetadata(username: string, slug: string): Promise<EntitySeoMetadata | null> {
    const user = await this.userRepository.findByUsernameCompact(username);
    if (!user) return null;
    const state = await this.collectionRepository.getPublicStateBySlug(slug, user.id);
    if (!state) return null;
    // Cache the cover PATH (stable); `og_image` is resolved per request like the other entities.
    const cached = await this.helpers.cacheRemember(
      CACHE_KEY_COLLECTION_SEO(user.id, slug),
      async () => {
        const meta = await this.collectionRepository.getSeoMetadataBySlug(slug, user.id);
        if (!meta) return null;
        return {
          title: meta.title,
          description: meta.description,
          seo_title: meta.seo_title,
          seo_description: meta.seo_description,
          cover_path: meta.cover,
          canonical_path: artistCollectionPath(user.username, slug),
        };
      },
      { ttl: SEO_METADATA_CACHE_TTL, append_language: true },
    );
    if (!cached) return null;
    const { cover_path, ...rest } = cached;
    return {
      ...rest,
      // After `rest`: entries cached before this rule still carry a stale `noindex` of their own.
      noindex: !state.is_public,
      // Stored as rich-text HTML (or legacy plain text); metadata needs plain text. Flattened after the
      // cache so entries cached before rich text existed come out the same way.
      description: rest.description
        ? htmlToText(rest.description, COLLECTION_DESCRIPTION_ALLOWED_TAGS) || null
        : null,
      og_image: cover_path ? await this.helpers.getAsset(cover_path) : null,
    };
  }

  /** The public collection page; with `withNeighbours`, plus its prev/next in the artist's public list. */
  async getByUsername(
    username: string,
    slug: string,
    { withNeighbours = false }: { withNeighbours?: boolean } = {},
  ): Promise<FullCollection | PublicFullCollection> {
    const user = await this.userRepository.findByUsernameCompact(username);
    if (!user) return null;

    const collection = await this.getById(user.id, slug);
    if (!collection || !withNeighbours) return collection;
    return { ...collection, ...(await this.collectionRepository.getNeighbours(collection.id)) };
  }

  async getAllByUsername(
    username: string,
    filters?: Omit<CollectionIndexRequest, 'user_id'>,
  ): Promise<Collection[]> {
    const user = await this.userRepository.findByUsernameCompact(username);
    if (!user) return [];

    const visibility = (await this.publicViewer.canSeeHidden(user.id)) ? {} : PUBLIC_ENTITY_FILTERS;
    // Owner id goes after the client filters so a query param can never retarget the list.
    const result = await this.collectionRepository.getAll({ ...filters, user_id: user.id, ...visibility });
    return Promise.all(
      result.map(async (co) => {
        const media = await Promise.all(
          co.media.map(async (cm) => {
            if (!cm.thumbnail) return cm;
            return {
              ...cm,
              thumbnail: await this.helpers.getAsset(cm.thumbnail),
            };
          }),
        );
        return { ...co, media };
      }),
    );
  }

}
