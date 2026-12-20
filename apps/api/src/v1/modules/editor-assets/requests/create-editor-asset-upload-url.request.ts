import { IsIn, IsInt, IsPositive, Max } from 'class-validator';
import {
  ALLOWED_EDITOR_IMAGE_FILE_TYPES,
  EDITOR_IMAGE_MAX_BYTES,
} from '@repo/common-lib/constants/limits';
import type { CreateEditorAssetUploadUrlInput } from '@repo/common-lib/types/editor-asset';
import { ToInt } from 'src/common/decorators/to-int.decorator';

/**
 * Body of an editor-asset presign call (`POST /journals/:journalId/assets/upload-url`): the
 * presigned PUT for one rich-text body image.
 */
export class CreateEditorAssetUploadUrlRequest implements CreateEditorAssetUploadUrlInput {
  @IsIn(ALLOWED_EDITOR_IMAGE_FILE_TYPES)
  content_type!: CreateEditorAssetUploadUrlInput['content_type'];

  @IsInt()
  @IsPositive()
  @Max(EDITOR_IMAGE_MAX_BYTES)
  @ToInt()
  size!: number;
}
