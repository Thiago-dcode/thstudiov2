import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsString, Matches } from 'class-validator';
import { MAX_MEDIA_UPLOAD_FILES } from '@repo/common-lib/constants/limits';
import type { CheckMediaDuplicatesInput } from '@repo/common-lib/types/media';

export class CheckMediaDuplicatesRequest implements CheckMediaDuplicatesInput {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_MEDIA_UPLOAD_FILES, {
    message: `Up to ${MAX_MEDIA_UPLOAD_FILES} fingerprints can be checked at once`,
  })
  @IsString({ each: true })
  @Matches(/^[a-f0-9]{64}$/, { each: true })
  content_hashes: string[];
}
