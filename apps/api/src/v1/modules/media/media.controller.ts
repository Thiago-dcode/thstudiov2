import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from 'src/common/decorators/public.decorator';
import { PublicArtistGuard } from 'src/common/guards/public-artist.guard';
import { IsResourceBlockedPipe } from 'src/pipes/is-resource-blocked.pipe';
import { ModelExistPipe } from 'src/pipes/model-exist.pipe';
import { IndexMediaRequest } from '../user-media/requests/index-media.request';
import { MediaService } from './media.service';
import { CreateMediaAsyncRequest } from './requests/create-media-async.request';
import { CreateMediaUploadUrlRequest } from './requests/create-media-upload-url.request';
import { CheckMediaDuplicatesRequest } from './requests/check-media-duplicates.request';
import { DeleteManyMediaRequest } from './requests/delete-many-media.request';
import { UpdateManyMediaRequest } from './requests/update-many-media.request';
import { UpdateMediaRequest } from './requests/update-media.request';
import { UpdateMediaThumbnailTimeRequest } from './requests/update-media-thumbnail-time.request';
import { PUBLIC_UNPAGINATED_MAX_ROWS } from 'src/common/utils/public-entity';

@Throttle({
  short: { limit: 50, ttl: 1000 },
  medium: { limit: 100, ttl: 10000 },
  long: { limit: 300, ttl: 60000 }
})
@Controller('media')
export class MediaController {
  constructor(private readonly mediaService: MediaService) { }

  // Anonymous read: the visibility filters are forced, not taken from the query. Left to the
  // caller, `?user_id=N` returned that artist's blocked, switched-off and unprocessed media
  // with signed asset URLs. Owners list everything through `users/:id/media`.
  @Public()
  @Get()
  async findAll(@Query() query: IndexMediaRequest) {
    return await this.mediaService.findAll({
      ...query,
      blocked: false,
      is_active: true,
      completed: true,
      failed: undefined,
      compact: false,
    }, { maxRows: PUBLIC_UNPAGINATED_MAX_ROWS });
  }

  // PublicArtistGuard: 404 for a hidden artist's media, except to its (deactivated) owner.
  @Public()
  @UseGuards(PublicArtistGuard)
  @Get(':public_id/metadata')
  async getMediaMetadata(@Param('public_id') public_id: string) {
    return await this.mediaService.getSeoMetadata(public_id);
  }

  @Public()
  @UseGuards(PublicArtistGuard)
  @Get(':public_id')
  async getOneByPublicId(@Param('public_id', new ModelExistPipe('media', 'public_id')) public_id: string) {

    return await this.mediaService.getOneByPublicId(public_id);


  }

  // There is deliberately no multipart `POST /media`, and no file ever reaches this process.
  // That route accepted the upload itself and ran the thumbnail, the moderation call and the
  // FULL compression inline in the request — a 201-frame 1080p GIF is ~12s of libvips on the
  // process serving every other route. It had no callers left once the browser started PUTting
  // to S3 directly, so it was pure exposure.
  //
  // The MIME allowlist that multer's `fileFilter` and `MediaTypeGuard` used to apply lives on
  // the DTOs now: both this body and `upload-url`'s carry `@IsIn(ALLOWED_FILE_TYPES)`.
  @Post('async')
  async createAsync(@Body() createMediaRequest: CreateMediaAsyncRequest) {
    return await this.mediaService.createAsync(createMediaRequest);
  }

  // Issues the presigned PUT the browser uploads directly to, ahead of the `async` call above.
  @Post('upload-url')
  async createUploadUrl(@Body() createUploadUrlRequest: CreateMediaUploadUrlRequest) {
    return await this.mediaService.createUploadUrl(createUploadUrlRequest);
  }
  /**
   * Which of these content fingerprints the caller already holds live, as `[hash, duplicated]`
   * pairs. Read-only; a literal segment, so it never reads as a media id.
   */
  @Post('duplicates')
  async checkDuplicates(@Body() body: CheckMediaDuplicatesRequest) {
    return await this.mediaService.checkDuplicates(body);
  }

  /** Many media removed in one request. A literal segment, so it never reads as a media id. */
  @Post('delete-many')
  async deleteMany(@Body() body: DeleteManyMediaRequest) {
    return await this.mediaService.deleteMany(body);
  }

  /**
   * The same edit applied to many media. Declared before `:id` so `batch` is a literal segment
   * rather than a media id.
   */
  @Patch('batch')
  async updateMany(@Body() body: UpdateManyMediaRequest) {
    return await this.mediaService.updateMany(body);
  }

  @Patch(':id')
  async update(
    @Param('id', ParseIntPipe, new IsResourceBlockedPipe('media')) id: number,
    @Body() updateMediaRequest: UpdateMediaRequest,
  ) {
    return await this.mediaService.update(id, updateMediaRequest);
  }

  @Patch(':id/async')
  async updateAsync(
    @Param('id', ParseIntPipe, new IsResourceBlockedPipe('media')) id: number,
    @Body() updateMediaRequest: UpdateMediaRequest,
  ) {
    return await this.mediaService.updateAsync(id, updateMediaRequest);
  }

  // A video's cover, picked by the second. Its own route rather than a field on `:id/async`: a
  // new cover is a frame to extract and moderate, which the generic update job does not do.
  // Tighter than the controller's limits because every call buys a vision-model moderation.
  @Throttle({
    short: { limit: 2, ttl: 1000 },
    medium: { limit: 5, ttl: 10000 },
    long: { limit: 20, ttl: 60000 },
  })
  @Patch(':id/thumbnail-time')
  async updateThumbnailTime(
    @Param('id', ParseIntPipe, new IsResourceBlockedPipe('media')) id: number,
    @Body() body: UpdateMediaThumbnailTimeRequest,
  ) {
    return await this.mediaService.updateThumbnailTime(id, body);
  }

  @Delete(':id')
  async delete(@Param('id', ParseIntPipe) id: number) {
    await this.mediaService.delete(id);
    return { message: 'Media deleted successfully' };
  }
}
