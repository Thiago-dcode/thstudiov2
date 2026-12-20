import { DESCRIPTION_MAX_CHARS, ENTITY_TITLE_MAX_LENGTH } from '@repo/common-lib/constants/validation';
import { MaxRichText } from 'src/common/decorators/max-rich-text.decorator';
import { IsNotEmpty, IsNumber, IsOptional, IsString, IsArray, ValidateNested, ArrayMaxSize, MaxLength } from 'class-validator';
import { Type } from 'class-transformer';
import { MAX_COLLECTION_ITEMS } from '@repo/common-lib/constants/limits';
import { COLLECTION_DESCRIPTION_ALLOWED_TAGS } from '@repo/common-lib/constants/rich-text';
import { ModelExist } from 'src/common/validators/model-exist.validtor';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';
import { SanitizeRichText } from 'src/common/decorators/sanitize-rich-text.decorator';

class CollectionMediaItem {
  @IsNotEmpty()
  @IsNumber()
  @Type(() => Number)
  @ModelExist('media')
  id: number;

  @IsNotEmpty()
  @IsNumber()
  @Type(() => Number)
  position: number;
}

export class UpdateCollectionRequest {
  // Renaming never re-slugs: the slug is frozen at creation so public URLs stay stable
  // (there is no redirect table). Deliberately no `slug` field here.
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(ENTITY_TITLE_MAX_LENGTH)
  title?: string;

  @IsOptional()
  @IsString()
  @SanitizeRichText(COLLECTION_DESCRIPTION_ALLOWED_TAGS)
  @MaxRichText(DESCRIPTION_MAX_CHARS)
  description?: string;

  @IsOptional()
  @ToBoolean()
  is_highlight?: boolean;

  @IsOptional()
  @ToBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_COLLECTION_ITEMS, { message: `Collections can have up to ${MAX_COLLECTION_ITEMS} media` })
  @ValidateNested({ each: true })
  @Type(() => CollectionMediaItem)
  media?: CollectionMediaItem[];
}
