import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { AiModerationService } from '@repo/ai/services/ai-moderation-service';
import { DbUniqueViolationException } from '@repo/database/exceptions';
import { DEFAULT_LANGUAGE } from '@repo/common-lib/constants/language';
import type {
  CreateJournalInput,
  FullJournal,
  JournalCategoryFilterItem,
  JournalListItem,
  JournalNeighbour,
  PublicFullJournal,
  TiptapContent,
  UpdateJournalInput,
} from '@repo/common-lib/types/journal';
import { MediaModerationException } from 'src/common/exceptions/media-moderation-exception';
import { Helpers } from 'src/common/services/helpers.service';
import { PublicViewerService } from 'src/common/services/public-viewer.service';
import { RequestService, type ApiLogger } from 'src/common/services/request.service';
import { descriptiveFilename, versionedAssetPath } from 'src/common/utils/asset-path.util';
import { insertWithUniqueSlug, resolveEntitySlug } from 'src/common/utils/slug.util';
import { CategoriesService } from '../categories/categories.service';
import {
  JournalAssetsService,
  type JournalAssetCleanupResult,
} from '../journal-assets/journal-assets.service';
import type { JournalLinkedAssetKeyRow } from '../journal-assets/journal-assets.repository';
import { UserRepository } from '../users/users.repository';
import { JournalsRepository, type UpdateJournalRowData } from './journals.repository';
import {
  FindOwnerJournalRequest,
  IndexJournalRequest,
  IndexPublicJournalRequest,
} from './requests/index-journal.request';

export type UpdateJournalPayload = UpdateJournalInput & {
  remove_cover_image?: boolean;
};

@Injectable()
export class JournalsService {
  private readonly createLog: ApiLogger;
  private readonly updateLog: ApiLogger;
  private readonly deleteLog: ApiLogger;
  private readonly assetsSyncLog: ApiLogger;

  constructor(
    private readonly journalsRepository: JournalsRepository,
    private readonly userRepository: UserRepository,
    private readonly requestService: RequestService,
    private readonly publicViewer: PublicViewerService,
    private readonly helpers: Helpers,
    private readonly aiModerationService: AiModerationService,
    private readonly categoriesService: CategoriesService,
    private readonly journalAssets: JournalAssetsService,
  ) {
    this.createLog = this.requestService.log('journals', { operation: 'journal-create' });
    this.updateLog = this.requestService.log('journals', { operation: 'journal-update' });
    this.deleteLog = this.requestService.log('journals', { operation: 'journal-delete' });
    this.assetsSyncLog = this.requestService.log('journals', { operation: 'journal-assets-sync' });
  }

  private resolveLanguage(): string {
    return this.requestService.language ?? DEFAULT_LANGUAGE;
  }

  private isStoredAssetKey(value: string | null | undefined): value is string {
    return Boolean(value && !/^https?:\/\//i.test(value));
  }

  private async resolveAssetUrl(asset: string | null): Promise<string | null> {
    if (!this.isStoredAssetKey(asset)) {
      return asset;
    }
    return (await this.helpers.getAsset(asset)) || null;
  }

  /**
   * Resolves the body's `image` nodes (`src`, localized `alt`, `width`/`height`) from their stored
   * assets: one asset query per journal, none when the body has no image. A node whose asset is
   * gone is dropped from the returned content (logged once per read), never thrown.
   */
  private async resolveJournalContent(
    journalId: number,
    content: TiptapContent,
    lang: string,
  ): Promise<TiptapContent> {
    const resolved = await this.journalAssets.resolveContent(journalId, content, lang);
    if (resolved.dropped > 0) {
      this.assetsSyncLog.warn('Journal asset dropped on read', {
        journal_id: journalId,
        count: resolved.dropped,
      });
    }
    return resolved.content;
  }

  /**
   * Every read that returns a journal goes through here, so full journals (with `content`) always
   * get their body images resolved; list rows carry no content and skip it.
   */
  private async resolveJournalAssets<
    T extends {
      id?: number;
      cover_image: string | null;
      author?: { avatar: string | null };
      content?: TiptapContent;
    },
  >(journal: T, lang: string = this.resolveLanguage()): Promise<T> {
    const needsCover = this.isStoredAssetKey(journal.cover_image);
    const needsAvatar = this.isStoredAssetKey(journal.author?.avatar);
    const needsContent = journal.content !== undefined && typeof journal.id === 'number';
    if (!needsCover && !needsAvatar && !needsContent) {
      return journal;
    }

    const [cover_image, avatar, content] = await Promise.all([
      needsCover ? this.resolveAssetUrl(journal.cover_image) : Promise.resolve(journal.cover_image),
      needsAvatar && journal.author
        ? this.resolveAssetUrl(journal.author.avatar)
        : Promise.resolve(journal.author?.avatar ?? null),
      needsContent && journal.content && typeof journal.id === 'number'
        ? this.resolveJournalContent(journal.id, journal.content, lang)
        : Promise.resolve(journal.content),
    ]);

    return {
      ...journal,
      cover_image,
      ...(journal.author ? { author: { ...journal.author, avatar } } : {}),
      ...(needsContent ? { content } : {}),
    };
  }

  /** Logs a best-effort asset cleanup: one summary line, one `error` line per failure. */
  private logAssetCleanup(
    journalId: number,
    result: JournalAssetCleanupResult,
    step: 'asset_cleanup' | 'journal_delete_cleanup',
  ): void {
    for (const failure of result.failures) {
      this.assetsSyncLog.error('Journal asset cleanup failed', {
        step,
        journal_id: journalId,
        editor_asset_id: failure.editor_asset_id,
        error_name: failure.error_name,
      });
    }
    if (result.removed > 0 || result.failures.length > 0) {
      this.assetsSyncLog.info('Journal assets cleaned', {
        journal_id: journalId,
        removed: result.removed,
        failed: result.failures.length,
      });
    }
  }

  private async resolveNeighbourAsset(
    neighbour: JournalNeighbour | null,
  ): Promise<JournalNeighbour | null> {
    if (!neighbour || !this.isStoredAssetKey(neighbour.cover_image)) {
      return neighbour;
    }
    return {
      ...neighbour,
      cover_image: await this.resolveAssetUrl(neighbour.cover_image),
    };
  }

  private async resolveJournalListAssets(rows: JournalListItem[]): Promise<JournalListItem[]> {
    return await Promise.all(rows.map((row) => this.resolveJournalAssets(row)));
  }

  private assertValidImageFile(file: Express.Multer.File): void {
    if (!file.mimetype || !file.mimetype.toLowerCase().startsWith('image/')) {
      throw new BadRequestException('Cover image must be a valid image file.');
    }
  }

  private async uploadAndModerateCoverImage(
    file: Express.Multer.File,
    slug: string,
    user: { id: number; public_id?: string },
    journalId?: number,
  ): Promise<string> {
    const ownerSegment = user.public_id ?? String(user.id);
    const coverPath = versionedAssetPath(
      `users/${ownerSegment}/journals/${slug}/${descriptiveFilename([slug], 'cover')}`,
    );

    const storedPath = await this.helpers.setAsset({
      asset: file,
      path: coverPath,
      targetSizeMb: 0.5,
      targetQuality: 85,
    });

    const coverUrl = await this.helpers.getAsset(storedPath);
    const { moderation } = await this.aiModerationService.moderateContent(
      coverUrl,
      { user_id: user.id, moderated_for: journalId ? `journal_cover_${journalId}` : `journal_cover_${slug}` },
      this.requestService.traceCarrier(),
    );

    if (!moderation.is_allowed) {
      await this.helpers.deleteAsset(storedPath);
      throw new MediaModerationException(moderation.reason);
    }

    return storedPath;
  }

  /**
   * Post-save cleanup: assets the new body no longer references are removed through their
   * `editor_assets` row (object, then row; the pivot cascades). Best effort, never fails the save.
   */
  private async cleanupUnreferencedAssets(
    journalId: number,
    userId: number,
    candidates: JournalLinkedAssetKeyRow[],
    content: TiptapContent,
  ): Promise<void> {
    try {
      const result = await this.journalAssets.deleteUnreferenced(userId, candidates, content);
      this.logAssetCleanup(journalId, result, 'asset_cleanup');
    } catch (error) {
      this.logAssetCleanup(
        journalId,
        { removed: 0, failures: [{ editor_asset_id: null, error_name: (error as Error)?.name ?? 'Error' }] },
        'asset_cleanup',
      );
    }
  }

  /**
   * After a journal delete: its pivot rows cascaded, its `editor_assets` rows did not. Removes each
   * (object by stored key, then row) from the list read before the delete. Best effort, never fails
   * the delete.
   */
  private async cleanupDeletedJournalAssets(
    journalId: number,
    userId: number,
    assets: JournalLinkedAssetKeyRow[],
  ): Promise<void> {
    try {
      const result = await this.journalAssets.removeAll(userId, assets);
      this.logAssetCleanup(journalId, result, 'journal_delete_cleanup');
    } catch (error) {
      this.logAssetCleanup(
        journalId,
        { removed: 0, failures: [{ editor_asset_id: null, error_name: (error as Error)?.name ?? 'Error' }] },
        'journal_delete_cleanup',
      );
    }
  }

  async create(
    input: CreateJournalInput,
    coverImageFile?: Express.Multer.File,
  ): Promise<FullJournal> {
    const user = this.requestService.user;
    if (!user) {
      throw new UnauthorizedException('Not authorized');
    }

    const isOfficial = input.is_official === true;
    if (isOfficial && !this.publicViewer.isAdmin(user)) {
      throw new ForbiddenException('Not authorized');
    }

    if (coverImageFile) {
      this.assertValidImageFile(coverImageFile);
    }

    const categoryIds = input.category_ids?.length
      ? await this.categoriesService.assertCategoriesAllowedForUser(
          input.category_ids,
          user,
          { requireAllExist: true, allowedTypes: ['JOURNAL'] },
        )
      : [];

    // A new journal has no assets yet: any image node is refused, other content is canonicalized.
    const content = await this.journalAssets.canonicalizeContent(null, user.id, input.content);

    this.createLog.info('Journal create started', {
      user_id: user.id,
      is_official: isOfficial,
    });

    let step: 'slug' | 'cover_image' | 'insert' | 'categories' = 'slug';
    let uploadedCoverPath: string | null = null;
    try {
      const allocateSlug = () =>
        resolveEntitySlug({
          title: input.title,
          fallbackPrefix: 'journal',
          exists: (candidate) =>
            this.journalsRepository.slugExists(candidate, {
              isOfficial,
              userId: user.id,
            }),
        });

      const initialSlug = await allocateSlug();

      if (coverImageFile) {
        step = 'cover_image';
        uploadedCoverPath = await this.uploadAndModerateCoverImage(coverImageFile, initialSlug, user);
      }

      const isActive = input.is_active === true;
      const publishedAt = isActive ? new Date() : null;

      step = 'insert';
      const created = await insertWithUniqueSlug(initialSlug, allocateSlug, (slug) =>
        this.journalsRepository.createJournal({
          user_id: user.id,
          title: input.title,
          slug,
          content,
          cover_image: uploadedCoverPath ?? input.cover_image ?? null,
          is_official: isOfficial,
          is_active: isActive,
          published_at: publishedAt,
          seo_title: input.seo_title ?? null,
          seo_description: input.seo_description ?? null,
        }),
      );

      if (categoryIds.length) {
        step = 'categories';
        await this.journalsRepository.syncCategories(created.id, categoryIds);
      }

      const lang = this.resolveLanguage();
      const full = await this.journalsRepository.findFullById(created.id, lang);
      if (!full) {
        throw new NotFoundException('Journal not found');
      }

      this.createLog.success('Journal created', {
        user_id: user.id,
        journal_id: created.id,
        slug: created.slug,
        is_official: isOfficial,
        category_count: categoryIds.length,
      });

      return await this.resolveJournalAssets(full, lang);
    } catch (error) {
      if (uploadedCoverPath) {
        await this.helpers.deleteAsset(uploadedCoverPath).catch(() => undefined);
      }
      if (error instanceof DbUniqueViolationException) {
        throw new ConflictException('A journal with this slug already exists in that scope.');
      }
      if (!(error instanceof HttpException)) {
        this.createLog.error('Journal create failed', {
          step,
          user_id: user.id,
          error_name: (error as Error)?.name ?? 'Error',
        });
      }
      throw error;
    }
  }

  async update(
    id: number,
    input: UpdateJournalPayload,
    coverImageFile?: Express.Multer.File,
  ): Promise<FullJournal> {
    const user = this.requestService.user;
    if (!user) {
      throw new UnauthorizedException('Not authorized');
    }

    const existing = await this.journalsRepository.findById(id);
    if (!existing || existing.user_id !== user.id) {
      throw new NotFoundException('Journal not found');
    }

    if (
      input.is_official !== undefined &&
      input.is_official !== existing.is_official &&
      !this.publicViewer.isAdmin(user)
    ) {
      throw new ForbiddenException('Only administrators can change official journal visibility.');
    }

    if (coverImageFile) {
      this.assertValidImageFile(coverImageFile);
    }

    const categoryIds =
      input.category_ids !== undefined
        ? await this.categoriesService.assertCategoriesAllowedForUser(
            input.category_ids,
            user,
            { requireAllExist: true, allowedTypes: ['JOURNAL'] },
          )
        : undefined;

    // Image nodes must reference this journal's own assets; the stored node is canonical.
    const content =
      input.content !== undefined
        ? await this.journalAssets.canonicalizeContent(id, user.id, input.content)
        : undefined;
    // Read BEFORE the save: an image uploaded while it is in flight is not in this list, so the
    // post-save cleanup can never delete it.
    const assetsBeforeSave = content !== undefined ? await this.journalAssets.findByJournal(id) : [];

    this.updateLog.info('Journal update started', {
      user_id: user.id,
      journal_id: id,
    });

    let step: 'cover_image' | 'update' | 'categories' = 'update';
    let uploadedCoverPath: string | null = null;
    try {
      const updateData: UpdateJournalRowData = {};
      let shouldDeletePreviousCover = false;

      if (input.title !== undefined) updateData.title = input.title;
      if (content !== undefined) updateData.content = content;
      if (input.is_official !== undefined) updateData.is_official = input.is_official;
      if (input.seo_title !== undefined) updateData.seo_title = input.seo_title;
      if (input.seo_description !== undefined) updateData.seo_description = input.seo_description;

      if (coverImageFile) {
        step = 'cover_image';
        uploadedCoverPath = await this.uploadAndModerateCoverImage(
          coverImageFile,
          existing.slug,
          user,
          existing.id,
        );
        updateData.cover_image = uploadedCoverPath;
        shouldDeletePreviousCover = true;
      } else if (input.remove_cover_image === true || input.cover_image === null) {
        updateData.cover_image = null;
        shouldDeletePreviousCover = true;
      } else if (input.cover_image !== undefined) {
        updateData.cover_image = input.cover_image;
        shouldDeletePreviousCover = input.cover_image !== existing.cover_image;
      }

      if (input.is_active !== undefined) {
        updateData.is_active = input.is_active;
        if (input.is_active && !existing.published_at) {
          updateData.published_at = new Date();
        }
      }

      step = 'update';
      const updated = await this.journalsRepository.updateForOwner(id, user.id, updateData);
      if (!updated) {
        throw new NotFoundException('Journal not found');
      }

      if (categoryIds !== undefined) {
        step = 'categories';
        await this.journalsRepository.syncCategories(id, categoryIds);
      }

      // Only after the update committed: assets the new body no longer references.
      if (content !== undefined && assetsBeforeSave.length) {
        await this.cleanupUnreferencedAssets(id, user.id, assetsBeforeSave, content);
      }

      if (shouldDeletePreviousCover && this.isStoredAssetKey(existing.cover_image)) {
        try {
          await this.helpers.deleteAsset(existing.cover_image);
        } catch (cleanupError) {
          this.updateLog.error('Journal cover image cleanup failed', {
            step: 'cover_image_cleanup',
            user_id: user.id,
            journal_id: id,
            error_name: (cleanupError as Error)?.name ?? 'Error',
          });
        }
      }

      const lang = this.resolveLanguage();
      const full = await this.journalsRepository.findFullById(id, lang);
      if (!full) {
        throw new NotFoundException('Journal not found');
      }

      this.updateLog.success('Journal updated', {
        user_id: user.id,
        journal_id: id,
        category_count: full.categories.length,
      });

      return await this.resolveJournalAssets(full, lang);
    } catch (error) {
      if (uploadedCoverPath) {
        await this.helpers.deleteAsset(uploadedCoverPath).catch(() => undefined);
      }
      if (error instanceof DbUniqueViolationException) {
        throw new ConflictException('A journal with this slug already exists in that scope.');
      }
      if (!(error instanceof HttpException)) {
        this.updateLog.error('Journal update failed', {
          step,
          user_id: user.id,
          journal_id: id,
          error_name: (error as Error)?.name ?? 'Error',
        });
      }
      throw error;
    }
  }

  async delete(id: number): Promise<{ deleted: true }> {
    const user = this.requestService.user;
    if (!user) {
      throw new UnauthorizedException('Not authorized');
    }

    this.deleteLog.info('Journal delete started', {
      user_id: user.id,
      journal_id: id,
    });

    try {
      const existing = await this.journalsRepository.findById(id);
      // Read before the delete: the pivot rows cascade with the journal, the editor assets do not.
      // Their stored keys also find objects under an older slug.
      const linkedAssets =
        existing && existing.user_id === user.id
          ? await this.journalAssets.findByJournal(id)
          : [];
      const deleted = await this.journalsRepository.deleteByIdForOwner(id, user.id);
      if (!deleted) {
        throw new NotFoundException('Journal not found');
      }

      if (linkedAssets.length) {
        await this.cleanupDeletedJournalAssets(id, user.id, linkedAssets);
      }

      if (existing && existing.user_id === user.id && this.isStoredAssetKey(existing.cover_image)) {
        try {
          await this.helpers.deleteAsset(existing.cover_image);
        } catch (cleanupError) {
          this.deleteLog.error('Journal cover image cleanup failed', {
            step: 'cover_image_cleanup',
            user_id: user.id,
            journal_id: id,
            error_name: (cleanupError as Error)?.name ?? 'Error',
          });
        }
      }

      this.deleteLog.success('Journal deleted', {
        user_id: user.id,
        journal_id: id,
      });

      return { deleted: true };
    } catch (error) {
      if (error instanceof DbUniqueViolationException) {
        throw new ConflictException('A journal with this slug already exists in that scope.');
      }
      if (!(error instanceof HttpException)) {
        this.deleteLog.error('Journal delete failed', {
          step: 'delete',
          user_id: user.id,
          journal_id: id,
          error_name: (error as Error)?.name ?? 'Error',
        });
      }
      throw error;
    }
  }

  /** Owner-scoped Atelier listing (`GET /api/v1/journals/mine`): official + non-official, active + drafts. */
  async findAllForOwner(query: IndexJournalRequest): Promise<JournalListItem[]> {
    const user = this.requestService.user;
    if (!user) {
      throw new UnauthorizedException('Not authorized');
    }

    const { rows, pagination } = await this.journalsRepository.findPage({
      lang: this.resolveLanguage(),
      isOfficial: query.is_official,
      userId: user.id,
      includeInactive: true,
      visibleAccountsOnly: false,
      categoryId: query.category_id,
      pagination: {
        paginated: true,
        page: query.page,
        per_page: query.per_page,
      },
    });

    this.requestService.pagination = pagination;
    return await this.resolveJournalListAssets(rows);
  }

  /** Owner-scoped Atelier single read (`GET /api/v1/journals/mine/:slug`): official + non-official, active + drafts. */
  async findOneForOwner(slug: string, query?: FindOwnerJournalRequest): Promise<FullJournal> {
    const user = this.requestService.user;
    if (!user) {
      throw new UnauthorizedException('Not authorized');
    }

    const lang = this.resolveLanguage();
    const journal = await this.journalsRepository.findByOwnerAndSlug(
      user.id,
      slug,
      lang,
      { isOfficial: query?.is_official },
    );

    if (!journal) {
      throw new NotFoundException('Journal not found');
    }

    return await this.resolveJournalAssets(journal, lang);
  }

  /** Public listing of active official platform journals (`GET /api/v1/journals`). */
  async findAllPublic(query: IndexPublicJournalRequest): Promise<JournalListItem[]> {
    const { rows, pagination } = await this.journalsRepository.findPage({
      lang: this.resolveLanguage(),
      isOfficial: true,
      includeInactive: false,
      visibleAccountsOnly: true,
      categoryId: query.category_id,
      categorySlug: query.category_slug,
      search: query.q?.trim() || undefined,
      pagination: {
        paginated: true,
        page: query.page,
        per_page: query.per_page,
      },
    });

    this.requestService.pagination = pagination;
    return await this.resolveJournalListAssets(rows);
  }

  /** Category tabs for the public index (`GET /api/v1/journals/categories`). */
  async findPublicCategories(): Promise<JournalCategoryFilterItem[]> {
    return await this.journalsRepository.findPublicCategories(this.resolveLanguage());
  }

  /** Public read of an official platform journal by slug (`GET /api/v1/journals/:slug`). */
  async findPublicBySlug(
    slug: string,
    options?: { withNeighbours?: boolean },
  ): Promise<FullJournal | PublicFullJournal> {
    const lang = this.resolveLanguage();
    const viewer = await this.publicViewer.get();
    const journal = await this.journalsRepository.findPublicBySlug(slug, lang, {
      includeInactive: viewer !== null,
    });

    if (!journal) {
      throw new NotFoundException('Journal not found');
    }

    if (
      !journal.is_active &&
      !this.publicViewer.isAdmin(viewer) &&
      viewer?.id !== journal.user_id
    ) {
      throw new NotFoundException('Journal not found');
    }

    const resolved = await this.resolveJournalAssets(journal, lang);
    if (!options?.withNeighbours) {
      return resolved;
    }

    const neighbours = await this.journalsRepository.getOfficialNeighbours(journal, lang);
    const [next, prev] = await Promise.all([
      this.resolveNeighbourAsset(neighbours.next),
      this.resolveNeighbourAsset(neighbours.prev),
    ]);

    return { ...resolved, next, prev };
  }

  /** Category tabs for one artist (`GET /api/v1/users/:username/journal-categories`). */
  async findCategoriesByUsername(username: string): Promise<JournalCategoryFilterItem[]> {
    const user = await this.userRepository.findByUsernameCompact(username);
    if (!user) {
      throw new NotFoundException('Artist not found');
    }

    return await this.journalsRepository.findPublicCategories(this.resolveLanguage(), {
      ownerId: user.id,
    });
  }

  /** User-scoped listing (`GET /api/v1/users/:username/journals`). */
  async findAllByUsername(
    username: string,
    query: IndexPublicJournalRequest,
  ): Promise<JournalListItem[]> {
    const user = await this.userRepository.findByUsernameCompact(username);
    if (!user) {
      throw new NotFoundException('Artist not found');
    }

    const canSeeHidden = await this.publicViewer.canSeeHidden(user.id);
    const { rows, pagination } = await this.journalsRepository.findPage({
      lang: this.resolveLanguage(),
      isOfficial: false,
      userId: user.id,
      includeInactive: canSeeHidden && query.is_active !== true,
      visibleAccountsOnly: false,
      categoryId: query.category_id,
      categorySlug: query.category_slug,
      search: query.q?.trim() || undefined,
      pagination: {
        paginated: true,
        page: query.page,
        per_page: query.per_page,
      },
    });

    this.requestService.pagination = pagination;
    return await this.resolveJournalListAssets(rows);
  }

  /** User-scoped single journal read (`GET /api/v1/users/:username/journals/:slug`). */
  async findByUsernameAndSlug(
    username: string,
    slug: string,
    options?: { withNeighbours?: boolean },
  ): Promise<FullJournal | PublicFullJournal> {
    const user = await this.userRepository.findByUsernameCompact(username);
    if (!user) {
      throw new NotFoundException('Artist not found');
    }

    const lang = this.resolveLanguage();
    const canSeeHidden = await this.publicViewer.canSeeHidden(user.id);
    const journal = await this.journalsRepository.findByUsernameAndSlug(
      user.username,
      slug,
      lang,
      { includeInactive: canSeeHidden },
    );

    if (!journal) {
      throw new NotFoundException('Journal not found');
    }

    const resolved = await this.resolveJournalAssets(journal, lang);
    if (!options?.withNeighbours) {
      return resolved;
    }

    const neighbours = await this.journalsRepository.getNeighbours(journal, lang);
    const [next, prev] = await Promise.all([
      this.resolveNeighbourAsset(neighbours.next),
      this.resolveNeighbourAsset(neighbours.prev),
    ]);

    return { ...resolved, next, prev };
  }
}
