import { DESCRIPTION_MAX_CHARS, ENTITY_TITLE_MAX_LENGTH } from '@repo/common-lib/constants/validation';
import { MaxRichText } from 'src/common/decorators/max-rich-text.decorator';
import { IsNotEmpty, IsNumber, IsOptional, IsString, IsArray, ValidateNested, ArrayMaxSize, MaxLength } from 'class-validator';
import { Type } from 'class-transformer';
import { MAX_COLLECTION_ITEMS } from '@repo/common-lib/constants/limits';
import { COLLECTION_DESCRIPTION_ALLOWED_TAGS } from '@repo/common-lib/constants/rich-text';
import { IsUserAuth } from 'src/common/validators/is-user-auth.validtor';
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

export class CreateCollectionRequest {
  // The slug is derived from this title by the service and frozen at creation — clients
  // never send one (`whitelist: true` strips it if an older client still does).
  @IsString()
  @IsNotEmpty()
  @MaxLength(ENTITY_TITLE_MAX_LENGTH)
  title: string;

  @IsString()
  @IsOptional()
  @SanitizeRichText(COLLECTION_DESCRIPTION_ALLOWED_TAGS)
  @MaxRichText(DESCRIPTION_MAX_CHARS)
  description?: string;

  @ModelExist('users')
  @IsUserAuth()
  @IsNotEmpty()
  @IsNumber()
  @Type(() => Number)
  user_id: number;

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
