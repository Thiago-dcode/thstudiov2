import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import type { EnumType } from '@repo/common-lib/constants/enums';
import {
  ALLOWED_FILE_TYPES,
  MAX_CATEGORIES_MEDIA,
  MAX_VIDEO_DURATION_SECONDS,
} from '@repo/common-lib/constants/limits';
import type { MimeTypes } from '@repo/common-lib/types/general';
import { IsAvailableEnum } from 'src/common/validators/is-enum.validator';
import { IsUserAuth } from 'src/common/validators/is-user-auth.validtor';
import { ModelExist } from 'src/common/validators/model-exist.validtor';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';
import { ToInt } from 'src/common/decorators/to-int.decorator';
import { LocationInputRequest } from '../../locations/requests/location-input.request';

/**
 * Body for `POST /media/async`, the only way to create a media. It carries no file: the browser
 * has already PUT the bytes straight to S3 via a presigned URL from `POST /media/upload-url`,
 * so this is plain JSON and nothing multipart reaches the API at all.
 *
 * There used to be a sibling `CreateMediaRequest` behind a multipart `POST /media` that took the
 * upload and compressed it inside the request. It is gone — see the note on the controller.
 */
export class CreateMediaAsyncRequest {
  /**
   * The user's folder to file the upload in, by its public UUID. Without one it goes into their
   * root; a folder that isn't theirs (or no longer exists) also falls back to the root, so an
   * already-uploaded file is never lost over it.
   */
  @IsOptional()
  @IsUUID('4')
  folder_public_id?: string;

  @IsString()
  @IsOptional()
  title?: string;

  @IsString()
  @IsOptional()
  description?: string;

  /** The place the work was made — resolved into a `locations` row, stored as `location_id`. */
  @IsOptional()
  @ValidateNested()
  @Type(() => LocationInputRequest)
  location?: LocationInputRequest;

  /**
   * Disciplines / art styles the artist picked. When absent or empty the AI metadata job chooses
   * them (if `generate_metadata` is on). Ids that are not active, selectable categories are dropped
   * by the service rather than failing the upload.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CATEGORIES_MEDIA)
  @ArrayUnique()
  @IsInt({ each: true })
  category_ids?: number[];

  @ModelExist('users')
  @IsUserAuth()
  @IsNotEmpty()
  @ToInt()
  user_id: number;

  @IsString()
  @IsOptional()
  seo_alt?: string;

  @IsString()
  @IsOptional()
  seo_title?: string;

  @IsString()
  @IsOptional()
  seo_description?: string;

  /** SHA-256 hex of the original file, computed by the client (`createFingerPrint`). */
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  @IsOptional()
  content_hash?: string;

  @IsOptional()
  @ToBoolean()
  replace_if_duplicated?: boolean;

  @IsOptional()
  @ToBoolean()
  generate_metadata?: boolean;

  @IsOptional()
  @IsAvailableEnum('COMPRESSION_LEVEL')
  compression_level: EnumType<'COMPRESSION_LEVEL'>;

  /**
   * VIDEO only: the second the artist picked as the cover. Bounded by the longest video accepted,
   * not by this one's length — that is unknown until the worker probes it, and it clamps there.
   * Dropped by the service for images and GIFs.
   */
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MAX_VIDEO_DURATION_SECONDS)
  thumbnail_time_seconds?: number;

  // The uuid `POST /media/upload-url` returned. `TempUploadService` rebuilds the full key in the
  // private bucket from this plus the authenticated user, so the client cannot express a storage
  // path — a stolen uuid from another session resolves under the CALLER's own prefix, where
  // nothing exists.
  @IsUUID('4')
  @IsNotEmpty()
  upload_id: string;

  // The upload's real filename, for the seo_filename slug and the stored object's extension —
  // same role `file.originalname` played on the multipart endpoint.
  @IsString()
  @IsNotEmpty()
  original_name: string;

  // Declared media type. Same trust level as the multipart endpoint's `file.mimetype`: both are
  // client-declared, and neither is trusted for the object's stored `Content-Type`, which is
  // always re-derived from the destination key (`S3StorageService.move`).
  @IsIn(ALLOWED_FILE_TYPES)
  content_type: MimeTypes;
}
