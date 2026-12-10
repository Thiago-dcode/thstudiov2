import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsPositive, IsString, Matches } from 'class-validator';
import { ALLOWED_FILE_TYPES } from '@repo/common-lib/constants/limits';
import type { MimeTypes } from '@repo/common-lib/types/general';
import { IsUserAuth } from 'src/common/validators/is-user-auth.validtor';
import { ModelExist } from 'src/common/validators/model-exist.validtor';
import { ToInt } from 'src/common/decorators/to-int.decorator';

export class CreateMediaUploadUrlRequest {
  @ModelExist('users')
  @IsUserAuth()
  @IsNotEmpty()
  @ToInt()
  user_id: number;

  @IsString()
  @IsNotEmpty()
  filename: string;

  // The per-type cap (`MediaHelper.maxUploadBytes`) is checked in the service against `size`,
  // not here: it needs both fields at once, and class-validator's single-property decorators
  // are the wrong tool for a cross-field check this simple.
  @IsIn(ALLOWED_FILE_TYPES)
  content_type: MimeTypes;

  @IsInt()
  @IsPositive()
  @ToInt()
  size: number;

  /**
   * SHA-256 hex of the file, computed by the client (`createFingerPrint`). Optional: when sent,
   * the upload is refused if the owner already holds the same file.
   */
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  @IsOptional()
  content_hash?: string;

  /** With a duplicate, the URL is still issued and `createAsync` updates the existing media. */
  @IsBoolean()
  @IsOptional()
  replace_if_duplicated?: boolean;
}
