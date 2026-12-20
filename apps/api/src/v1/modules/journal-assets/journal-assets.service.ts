import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { DEFAULT_LANGUAGE } from '@repo/common-lib/constants/language';
import {
  EDITOR_IMAGE_ALIGNMENTS,
  EDITOR_IMAGE_MAX_DISPLAY_PX,
  EDITOR_IMAGE_TITLE_MAX_CHARS,
  type EditorImageAlignment,
  JOURNAL_ASSET_MAX_PER_JOURNAL,
  MAX_JOURNAL_IMAGES,
} from '@repo/common-lib/constants/limits';
import type { JournalLinkedEditorAssetWithAltSchema } from '@repo/common-lib/schemas/journal-asset';
import type { EditorAsset } from '@repo/common-lib/types/editor-asset';
import type { TiptapContent, TiptapNode } from '@repo/common-lib/types/journal';
import type {
  JournalImageNodeAttrs,
  ResolvedJournalImageNodeAttrs,
} from '@repo/common-lib/types/journal-asset';
import type { CreateMediaUploadUrl } from '@repo/common-lib/types/media';
import {
  TIPTAP_IMAGE_NODE_TYPE,
  collectTiptapImageNodes,
  mapTiptapImageNodes,
} from '@repo/common-lib/utils/tiptap-assets';
import { RequestService, type ApiLogger } from 'src/common/services/request.service';
import {
  EditorAssetsService,
  editorAssetErrorName,
} from '../editor-assets/editor-assets.service';
import { CreateEditorAssetUploadUrlRequest } from '../editor-assets/requests/create-editor-asset-upload-url.request';
import { CreateEditorAssetRequest } from '../editor-assets/requests/create-editor-asset.request';
import { JournalsRepository } from '../journals/journals.repository';
import { UserRepository } from '../users/users.repository';
import { JournalAssetsRepository, type JournalLinkedAssetKeyRow } from './journal-assets.repository';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Outcome of a best-effort asset cleanup; `JournalsService` logs it on its own channel. */
export type JournalAssetCleanupResult = {
  removed: number;
  failures: { editor_asset_id: string | null; error_name: string }[];
};

const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID_PATTERN.test(value);

/** An int in 1..EDITOR_IMAGE_MAX_DISPLAY_PX, or `undefined` (dropped) for anything else. */
const displayPx = (value: unknown): number | undefined => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return undefined;
  const rounded = Math.round(n);
  return rounded >= 1 && rounded <= EDITOR_IMAGE_MAX_DISPLAY_PX ? rounded : undefined;
};

/** A known non-default alignment, or `undefined`: `left` is the default and is not stored. */
const imageAlign = (value: unknown): EditorImageAlignment | undefined =>
  value !== 'left' && EDITOR_IMAGE_ALIGNMENTS.includes(value as EditorImageAlignment)
    ? (value as EditorImageAlignment)
    : undefined;

const shortText = (value: unknown): string =>
  typeof value === 'string' ? value.trim().slice(0, EDITOR_IMAGE_TITLE_MAX_CHARS) : '';

/**
 * Journal body images: the journal side of `editor_assets`, through the `journal_assets` pivot.
 * Owns journal ownership, the storage folder (`users/{public_id}/journals/{slug}/assets`), the
 * per-journal cap, content validation, read-time resolution and the post-save / journal-delete
 * cleanup. The generic pipeline (presign, claim, moderate, store, remove) is `EditorAssetsService`.
 *
 * Content image nodes keep only `asset_id` (`editor_assets.public_id`), title and the display
 * size; the URL is resolved from the stored key on every read ({@link resolveContent}).
 */
@Injectable()
export class JournalAssetsService {
  private readonly uploadUrlLog: ApiLogger;
  private readonly confirmLog: ApiLogger;
  private readonly linkLog: ApiLogger;

  constructor(
    private readonly journalAssetsRepository: JournalAssetsRepository,
    private readonly editorAssets: EditorAssetsService,
    private readonly journalsRepository: JournalsRepository,
    private readonly userRepository: UserRepository,
    private readonly requestService: RequestService,
  ) {
    this.uploadUrlLog = this.requestService.log('journal-assets', {
      operation: 'journal-asset-upload-url',
    });
    this.confirmLog = this.requestService.log('journal-assets', {
      operation: 'journal-asset-confirm',
    });
    this.linkLog = this.requestService.log('journal-assets', { operation: 'journal-asset-link' });
  }

  private requireUser() {
    const user = this.requestService.user;
    if (!user) {
      throw new UnauthorizedException('Not authorized');
    }
    return user;
  }

  /** The journal, re-checked against the caller even though the owner pipe already did. */
  private async requireOwnedJournal(journalId: number, userId: number) {
    const journal = await this.journalsRepository.findOwnedBasics(journalId, userId);
    if (!journal) {
      throw new NotFoundException('Journal not found');
    }
    return journal;
  }

  /** Same source as avatars: excludes banned accounts. */
  private async requireUserPublicId(userId: number): Promise<string> {
    const row = await this.userRepository.getPublicId(userId);
    if (!row?.public_id) {
      throw new UnauthorizedException();
    }
    return row.public_id;
  }

  /** `POST /journals/:journalId/assets/upload-url`: presigned PUT, refused at the per-journal cap. */
  async createUploadUrl(
    journalId: number,
    { size }: CreateEditorAssetUploadUrlRequest,
  ): Promise<CreateMediaUploadUrl> {
    const user = this.requireUser();
    await this.requireOwnedJournal(journalId, user.id);
    const userPublicId = await this.requireUserPublicId(user.id);

    await this.assertBelowCap(journalId, user.id, this.uploadUrlLog);

    return await this.editorAssets.createUploadUrl(userPublicId, size);
  }

  /**
   * 409 once the journal holds JOURNAL_ASSET_MAX_PER_JOURNAL pivot rows. Checked at presign AND at
   * confirm: presigned URLs can be collected before any is confirmed, so the presign check alone
   * does not bound the rows.
   */
  private async assertBelowCap(journalId: number, userId: number, log: ApiLogger): Promise<void> {
    const assetCount = await this.journalAssetsRepository.countByJournal(journalId);
    if (assetCount >= JOURNAL_ASSET_MAX_PER_JOURNAL) {
      log.warn('Journal asset limit reached', {
        user_id: userId,
        journal_id: journalId,
        asset_count: assetCount,
      });
      throw new ConflictException(
        `This journal already has ${JOURNAL_ASSET_MAX_PER_JOURNAL} uploaded images. Save the journal to clear unused ones, then try again.`,
      );
    }
  }

  /**
   * `POST /journals/:journalId/assets`: cap re-check, then `EditorAssetsService.confirm` (claim,
   * re-encode, moderate, store, insert), then the pivot link. At the cap the private upload is
   * deleted before anything is downloaded or moderated (no paid moderation call). If linking fails
   * the asset is removed again (object and row), so a failed request leaves nothing behind.
   */
  async create(journalId: number, { upload_id }: CreateEditorAssetRequest): Promise<EditorAsset> {
    const user = this.requireUser();
    const journal = await this.requireOwnedJournal(journalId, user.id);
    const userPublicId = await this.requireUserPublicId(user.id);

    try {
      await this.assertBelowCap(journalId, user.id, this.confirmLog);
    } catch (error) {
      await this.editorAssets.discardUpload(userPublicId, upload_id);
      throw error;
    }

    const { row, url } = await this.editorAssets.confirm({
      user: { id: user.id, public_id: userPublicId },
      uploadId: upload_id,
      // Under `users/{public_id}/` so account deletion's prefix delete removes it too.
      pathPrefix: `users/${userPublicId}/journals/${journal.slug}/assets`,
      nameParts: [journal.slug],
      logContext: { context_kind: 'journal', context_id: journalId },
    });

    try {
      await this.journalAssetsRepository.link(journalId, row.id);
    } catch (error) {
      let objectCleanup = true;
      try {
        await this.editorAssets.remove(user.id, row.public_id);
      } catch {
        objectCleanup = false;
      }
      this.linkLog.error('Journal asset link failed', {
        step: 'link',
        user_id: user.id,
        journal_id: journalId,
        editor_asset_id: row.public_id,
        object_cleanup: objectCleanup,
        error_name: editorAssetErrorName(error),
      });
      throw error;
    }

    return {
      id: row.public_id,
      type: 'image',
      url,
      width: row.width,
      height: row.height,
    };
  }

  /**
   * `DELETE /journals/:journalId/assets/:assetId`. Refused (409) while the saved body still
   * references the asset: removing it from the text is enough, the next save deletes it. Otherwise
   * `EditorAssetsService.remove` (object, then row; the pivot row cascades).
   */
  async delete(journalId: number, assetPublicId: string): Promise<{ deleted: true }> {
    const user = this.requireUser();
    const journal = await this.requireOwnedJournal(journalId, user.id);
    const [asset] = await this.journalAssetsRepository.findByJournalAndPublicIds(journalId, [
      assetPublicId,
    ]);
    if (!asset || asset.user_id !== user.id) {
      throw new NotFoundException('Image not found');
    }

    const referenced = collectTiptapImageNodes(journal.content).some(
      (node) => node.attrs?.asset_id === asset.public_id,
    );
    if (referenced) {
      throw new ConflictException(
        'This image is still in the saved journal. Remove it from the text and save; it is deleted then.',
      );
    }

    return await this.editorAssets.remove(user.id, asset.public_id);
  }

  /**
   * Validates and canonicalizes the `image` nodes of content being saved. Each must reference an
   * `image` editor asset linked to THIS journal and owned by the caller; the persisted node keeps
   * only `asset_id`, `title`, a valid display `width`/`height` and a non-default `align` (any `src`,
   * `alt`, base64 or extra
   * attribute is dropped). `journalId` is `null` on create: no asset can be linked yet, so any
   * image node is refused.
   *
   * @throws BadRequestException on a missing/foreign/unknown asset or more than MAX_JOURNAL_IMAGES.
   */
  async canonicalizeContent(
    journalId: number | null,
    userId: number,
    content: TiptapContent,
  ): Promise<TiptapContent> {
    const nodes = collectTiptapImageNodes(content);
    if (!nodes.length) {
      return mapTiptapImageNodes(content, () => null);
    }
    if (journalId === null) {
      throw new BadRequestException('Save the journal first, then add images.');
    }
    if (nodes.length > MAX_JOURNAL_IMAGES) {
      throw new BadRequestException(`A journal can contain at most ${MAX_JOURNAL_IMAGES} images.`);
    }

    const assetIds = nodes.map((node) => node.attrs?.asset_id);
    if (!assetIds.every(isUuid)) {
      throw new BadRequestException(
        'An image in the text was not uploaded correctly. Remove it and add it again.',
      );
    }

    const rows = await this.journalAssetsRepository.findByJournalAndPublicIds(journalId, [
      ...new Set(assetIds),
    ]);
    const valid = new Set(
      rows.filter((row) => row.user_id === userId && row.type === 'image').map((row) => row.public_id),
    );
    if (!assetIds.every((id) => valid.has(id))) {
      throw new BadRequestException(
        'An image in the text could not be found. Remove it and upload it again.',
      );
    }

    return mapTiptapImageNodes(content, (node) => {
      const attrs = node.attrs ?? {};
      const canonical: JournalImageNodeAttrs = {
        asset_id: attrs.asset_id as string,
        title: shortText(attrs.title) || null,
      };
      const width = displayPx(attrs.width);
      const height = displayPx(attrs.height);
      if (width !== undefined) canonical.width = width;
      if (height !== undefined) canonical.height = height;
      const align = imageAlign(attrs.align);
      if (align !== undefined) canonical.align = align;
      return { type: TIPTAP_IMAGE_NODE_TYPE, attrs: canonical };
    });
  }

  /**
   * Resolves every `image` node of a journal's content for a read: `src` from the stored key,
   * localized `alt` from `editor_asset_seo_translations` (requested language with `EN` fallback),
   * and `width`/`height` (display size if set, else intrinsic). ONE pivot-joined query per journal;
   * nodes whose asset no longer exists are dropped (`dropped` counts them), never thrown.
   */
  async resolveContent(
    journalId: number,
    content: TiptapContent,
    lang: string = DEFAULT_LANGUAGE,
  ): Promise<{ content: TiptapContent; dropped: number }> {
    const nodes = collectTiptapImageNodes(content);
    if (!nodes.length) {
      return { content, dropped: 0 };
    }

    const assetIds = [...new Set(nodes.map((node) => node.attrs?.asset_id).filter(isUuid))];
    const rows = await this.journalAssetsRepository.findByJournalAndPublicIdsWithAlt(
      journalId,
      assetIds,
      lang,
    );
    const byId = new Map<string, JournalLinkedEditorAssetWithAltSchema>(
      rows.filter((row) => row.type === 'image').map((row) => [row.public_id, row]),
    );
    const urls = new Map<string, string>();
    await Promise.all(
      [...new Set([...byId.values()].map((row) => row.path))].map(async (path) => {
        urls.set(path, await this.editorAssets.resolveUrl(path));
      }),
    );

    let dropped = 0;
    const resolved = mapTiptapImageNodes(content, (node: TiptapNode) => {
      const attrs = node.attrs ?? {};
      const row = isUuid(attrs.asset_id) ? byId.get(attrs.asset_id) : undefined;
      const src = row ? urls.get(row.path) : undefined;
      if (!row || !src) {
        dropped += 1;
        return null;
      }
      const out: ResolvedJournalImageNodeAttrs = {
        asset_id: row.public_id,
        title: shortText(attrs.title) || null,
        src,
        alt: row.alt_text ?? null,
        width: displayPx(attrs.width) ?? row.width ?? null,
        height: displayPx(attrs.height) ?? row.height ?? null,
        align: imageAlign(attrs.align) ?? null,
      };
      return { type: TIPTAP_IMAGE_NODE_TYPE, attrs: out };
    });

    return { content: resolved, dropped };
  }

  /**
   * Assets linked to a journal (editor asset id, public id, stored key). Read BEFORE a save (so an
   * image uploaded while it is in flight is never cleaned) and BEFORE a journal delete (the pivot
   * cascades with the journal, the editor assets do not).
   */
  async findByJournal(journalId: number): Promise<JournalLinkedAssetKeyRow[]> {
    return await this.journalAssetsRepository.findByJournal(journalId);
  }

  /**
   * Removes the `candidates` that `content` no longer references, through
   * `EditorAssetsService.remove` (object, then row; the pivot cascades). Never deletes a pivot row
   * alone, which would orphan the asset. Best effort: failures are returned, never thrown.
   */
  async deleteUnreferenced(
    userId: number,
    candidates: JournalLinkedAssetKeyRow[],
    content: TiptapContent,
  ): Promise<JournalAssetCleanupResult> {
    const referenced = new Set(
      collectTiptapImageNodes(content)
        .map((node) => node.attrs?.asset_id)
        .filter(isUuid),
    );
    return await this.removeAll(
      userId,
      candidates.filter((asset) => !referenced.has(asset.public_id)),
    );
  }

  /**
   * Removes every given asset through `EditorAssetsService.remove`, best effort. Used after a
   * journal delete with the list read before it: deleting the journal cascades only the pivot rows.
   */
  async removeAll(
    userId: number,
    assets: JournalLinkedAssetKeyRow[],
  ): Promise<JournalAssetCleanupResult> {
    const result: JournalAssetCleanupResult = { removed: 0, failures: [] };
    for (const asset of assets) {
      try {
        await this.editorAssets.remove(userId, asset.public_id);
        result.removed += 1;
      } catch (error) {
        result.failures.push({
          editor_asset_id: asset.public_id,
          error_name: editorAssetErrorName(error),
        });
      }
    }
    return result;
  }
}
