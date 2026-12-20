import {
  Body,
  Controller,
  Delete,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { EditorAsset } from '@repo/common-lib/types/editor-asset';
import type { CreateMediaUploadUrl } from '@repo/common-lib/types/media';
import { IsUserOwnerPipe } from 'src/pipes/is-user-owner';
import { JournalAssetsService } from './journal-assets.service';
import { CreateEditorAssetUploadUrlRequest } from '../editor-assets/requests/create-editor-asset-upload-url.request';
import { CreateEditorAssetRequest } from '../editor-assets/requests/create-editor-asset.request';

/**
 * Images in a journal body, nested under `journals/:journalId/assets`. Its own class so these
 * routes never compete with `JournalsController`'s `GET :slug`.
 *
 * Throttle (per route, per IP), tighter than the global 20/s, 50/10s, 150/min because each confirm
 * buys a vision-model moderation, but wide enough for the editor: 3 concurrent uploads
 * (`short` 6/s), a drop of up to the 30-image body cap plus retries in one burst (`medium` 40/10s),
 * and a full journal (60 assets) plus retries per minute (`long` 120/min). Abuse is bounded by the
 * per-journal cap of 60, checked at presign and again at confirm.
 */
@Throttle({
  short: { limit: 6, ttl: 1000 },
  medium: { limit: 40, ttl: 10000 },
  long: { limit: 120, ttl: 60000 },
})
@Controller('journals')
export class JournalAssetsController {
  constructor(private readonly journalAssetsService: JournalAssetsService) {}

  /** Presigned PUT for one body image (private bucket, 15 min, bound to `size`). */
  @Post(':journalId/assets/upload-url')
  async createUploadUrl(
    @Param('journalId', ParseIntPipe, IsUserOwnerPipe('journals')) journalId: number,
    @Body() body: CreateEditorAssetUploadUrlRequest,
  ): Promise<CreateMediaUploadUrl> {
    return await this.journalAssetsService.createUploadUrl(journalId, body);
  }

  /** Claims the upload (re-encode, moderate, store, insert `editor_assets`), then links it to the journal. */
  @Post(':journalId/assets')
  async create(
    @Param('journalId', ParseIntPipe, IsUserOwnerPipe('journals')) journalId: number,
    @Body() body: CreateEditorAssetRequest,
  ): Promise<EditorAsset> {
    return await this.journalAssetsService.create(journalId, body);
  }

  @Delete(':journalId/assets/:assetId')
  async delete(
    @Param('journalId', ParseIntPipe, IsUserOwnerPipe('journals')) journalId: number,
    @Param('assetId', ParseUUIDPipe) assetId: string,
  ): Promise<{ deleted: true }> {
    return await this.journalAssetsService.delete(journalId, assetId);
  }
}
