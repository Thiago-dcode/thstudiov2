import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { AiModerationService } from '@repo/backend-lib/services/ai-moderation-service';
import { DbUniqueViolationException } from '@repo/database/exceptions';
import { DEFAULT_LANGUAGE } from '@repo/common-lib/constants/language';
import type {
  CreateJournalInput,
  FullJournal,
  JournalListItem,
  JournalNeighbour,
  PublicFullJournal,
  UpdateJournalInput,
} from '@repo/common-lib/types/journal';
import { MediaModerationException } from 'src/common/exceptions/media-moderation-exception';
import { Helpers } from 'src/common/services/helpers.service';
import { PublicViewerService } from 'src/common/services/public-viewer.service';
import { RequestService, type ApiLogger } from 'src/common/services/request.service';
import { descriptiveFilename, versionedAssetPath } from 'src/common/utils/asset-path.util';
import { insertWithUniqueSlug, resolveEntitySlug } from 'src/common/utils/slug.util';
import { UserRepository } from '../users/users.repository';
import { JournalsRepository, type UpdateJournalRowData } from './journals.repository';
import { FindOwnerJournalRequest, IndexJournalRequest } from './requests/index-journal.request';

export type UpdateJournalPayload = UpdateJournalInput & {
  remove_cover_image?: boolean;
};

@Injectable()
export class JournalsService {
  private readonly createLog: ApiLogger;
  private readonly updateLog: ApiLogger;
  private readonly deleteLog: ApiLogger;

  constructor(
    private readonly journalsRepository: JournalsRepository,
    private readonly userRepository: UserRepository,
    private readonly requestService: RequestService,
    private readonly publicViewer: PublicViewerService,
    private readonly helpers: Helpers,
    private readonly aiModerationService: AiModerationService,
  ) {
    this.createLog = this.requestService.log('journals', { operation: 'journal-create' });
    this.updateLog = this.requestService.log('journals', { operation: 'journal-update' });
    this.deleteLog = this.requestService.log('journals', { operation: 'journal-delete' });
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

  private async resolveJournalAssets<
    T extends { cover_image: string | null; author?: { avatar: string | null } },
  >(journal: T): Promise<T> {
    const needsCover = this.isStoredAssetKey(journal.cover_image);
    const needsAvatar = this.isStoredAssetKey(journal.author?.avatar);
    if (!needsCover && !needsAvatar) {
      return journal;
    }

    const [cover_image, avatar] = await Promise.all([
      needsCover ? this.resolveAssetUrl(journal.cover_image) : Promise.resolve(journal.cover_image),
      needsAvatar && journal.author
        ? this.resolveAssetUrl(journal.author.avatar)
        : Promise.resolve(journal.author?.avatar ?? null),
    ]);

    return {
      ...journal,
      cover_image,
      ...(journal.author ? { author: { ...journal.author, avatar } } : {}),
    };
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
      { user_id: user.id },
      this.requestService.traceCarrier(),
    );

    if (!moderation.is_allowed) {
      await this.helpers.deleteAsset(storedPath);
      throw new MediaModerationException(moderation.reason);
    }

    return storedPath;
  }

  private async validateCategoryIds(categoryIds: number[]): Promise<number[]> {
    const uniqueIds = [...new Set(categoryIds)];
    if (!uniqueIds.length) return [];

    const existingIds = await this.journalsRepository.findExistingCategoryIds(uniqueIds);
    if (existingIds.length !== uniqueIds.length) {
      throw new BadRequestException('One or more category_ids do not exist.');
    }
    return uniqueIds;
  }

  async create(
    input: CreateJournalInput,
    coverImageFile?: Express.Multer.File,
  ): Promise<FullJournal> {
    const user = this.requestService.user;
    if (!user) {
      throw new UnauthorizedException('Not authorized');
    }

    const isInternal = input.is_internal === true;
    if (isInternal && !this.publicViewer.isAdmin(user)) {
      throw new ForbiddenException('Only administrators can create internal journals.');
    }

    if (coverImageFile) {
      this.assertValidImageFile(coverImageFile);
    }

    const categoryIds = input.category_ids?.length
      ? await this.validateCategoryIds(input.category_ids)
      : [];

    this.createLog.info('Journal create started', {
      user_id: user.id,
      is_internal: isInternal,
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
              isInternal,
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
          content: input.content,
          cover_image: uploadedCoverPath ?? input.cover_image ?? null,
          is_internal: isInternal,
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

      const full = await this.journalsRepository.findFullById(created.id, this.resolveLanguage());
      if (!full) {
        throw new NotFoundException('Journal not found');
      }

      this.createLog.success('Journal created', {
        user_id: user.id,
        journal_id: created.id,
        slug: created.slug,
        is_internal: isInternal,
        category_count: categoryIds.length,
      });

      return await this.resolveJournalAssets(full);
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
      input.is_internal !== undefined &&
      input.is_internal !== existing.is_internal &&
      !this.publicViewer.isAdmin(user)
    ) {
      throw new ForbiddenException('Only administrators can change internal journal visibility.');
    }

    if (coverImageFile) {
      this.assertValidImageFile(coverImageFile);
    }

    const categoryIds =
      input.category_ids !== undefined
        ? await this.validateCategoryIds(input.category_ids)
        : undefined;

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
      if (input.content !== undefined) updateData.content = input.content;
      if (input.is_internal !== undefined) updateData.is_internal = input.is_internal;
      if (input.seo_title !== undefined) updateData.seo_title = input.seo_title;
      if (input.seo_description !== undefined) updateData.seo_description = input.seo_description;

      if (coverImageFile) {
        step = 'cover_image';
        uploadedCoverPath = await this.uploadAndModerateCoverImage(
          coverImageFile,
          existing.slug,
          user,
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

      const full = await this.journalsRepository.findFullById(id, this.resolveLanguage());
      if (!full) {
        throw new NotFoundException('Journal not found');
      }

      this.updateLog.success('Journal updated', {
        user_id: user.id,
        journal_id: id,
        category_count: full.categories.length,
      });

      return await this.resolveJournalAssets(full);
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
      const deleted = await this.journalsRepository.deleteByIdForOwner(id, user.id);
      if (!deleted) {
        throw new NotFoundException('Journal not found');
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

  /** Owner-scoped Atelier listing (`GET /api/v1/journals/mine`): internal + non-internal, active + drafts. */
  async findAllForOwner(query: IndexJournalRequest): Promise<JournalListItem[]> {
    const user = this.requestService.user;
    if (!user) {
      throw new UnauthorizedException('Not authorized');
    }

    const { rows, pagination } = await this.journalsRepository.findPage({
      lang: this.resolveLanguage(),
      isInternal: query.is_internal,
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

  /** Owner-scoped Atelier single read (`GET /api/v1/journals/mine/:slug`): internal + non-internal, active + drafts. */
  async findOneForOwner(slug: string, query?: FindOwnerJournalRequest): Promise<FullJournal> {
    const user = this.requestService.user;
    if (!user) {
      throw new UnauthorizedException('Not authorized');
    }

    const journal = await this.journalsRepository.findByOwnerAndSlug(
      user.id,
      slug,
      this.resolveLanguage(),
      { isInternal: query?.is_internal },
    );

    if (!journal) {
      throw new NotFoundException('Journal not found');
    }

    return await this.resolveJournalAssets(journal);
  }

  /** Public listing of active internal platform journals (`GET /api/v1/journals`). */
  async findAllPublic(query: IndexJournalRequest): Promise<JournalListItem[]> {
    const { rows, pagination } = await this.journalsRepository.findPage({
      lang: this.resolveLanguage(),
      isInternal: true,
      includeInactive: false,
      visibleAccountsOnly: true,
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

  /** Public read of an internal platform journal by slug (`GET /api/v1/journals/:slug`). */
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

    const resolved = await this.resolveJournalAssets(journal);
    if (!options?.withNeighbours) {
      return resolved;
    }

    const neighbours = await this.journalsRepository.getInternalNeighbours(journal, lang);
    const [next, prev] = await Promise.all([
      this.resolveNeighbourAsset(neighbours.next),
      this.resolveNeighbourAsset(neighbours.prev),
    ]);

    return { ...resolved, next, prev };
  }

  /** User-scoped listing (`GET /api/v1/users/:username/journals`). */
  async findAllByUsername(
    username: string,
    query: IndexJournalRequest,
  ): Promise<JournalListItem[]> {
    const user = await this.userRepository.findByUsernameCompact(username);
    if (!user) {
      throw new NotFoundException('Artist not found');
    }

    const canSeeHidden = await this.publicViewer.canSeeHidden(user.id);
    const { rows, pagination } = await this.journalsRepository.findPage({
      lang: this.resolveLanguage(),
      isInternal: false,
      userId: user.id,
      includeInactive: canSeeHidden && query.is_active !== true,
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

    const resolved = await this.resolveJournalAssets(journal);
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
