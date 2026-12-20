import { DESCRIPTION_MAX_CHARS, ENTITY_TITLE_MAX_LENGTH } from '@repo/common-lib/constants/validation';
import { MaxRichText } from 'src/common/decorators/max-rich-text.decorator';
import { IsNotEmpty, IsOptional, IsString, IsArray, ValidateNested, MaxLength } from 'class-validator';
import { Type } from 'class-transformer';
import { SERVICE_DESCRIPTION_ALLOWED_TAGS } from '@repo/common-lib/constants/rich-text';
import { ModelExist } from 'src/common/validators/model-exist.validtor';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';
import { ToInt } from 'src/common/decorators/to-int.decorator';
import { ToPrice } from 'src/common/decorators/to-price.decorator';
import { SanitizeRichText } from 'src/common/decorators/sanitize-rich-text.decorator';

class ServiceFeatureItem {
  @IsNotEmpty()
  @IsString()
  title: string;
}

class ServiceTermItem {
  @IsNotEmpty()
  @IsString()
  title: string;
}

export class UpdateServiceRequest {
  // Renaming never re-slugs: the slug is frozen at creation so public URLs stay stable
  // (there is no redirect table). Deliberately no `slug` field here.
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(ENTITY_TITLE_MAX_LENGTH)
  title?: string;

  @IsOptional()
  @IsString()
  @SanitizeRichText(SERVICE_DESCRIPTION_ALLOWED_TAGS)
  @MaxRichText(DESCRIPTION_MAX_CHARS)
  description?: string;

  @IsOptional()
  @ToInt()
  @ModelExist('portfolios')
  portfolio_id?: number;

  @IsOptional()
  thumbnail?: Express.Multer.File;

  @IsOptional()
  @ToPrice()
  price?: number;

  @IsOptional()
  @ToBoolean()
  is_active?: boolean;

  @IsOptional()
  @ToBoolean()
  show_price?: boolean;

  @IsOptional()
  @ToBoolean()
  is_highlight?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ServiceFeatureItem)
  features?: ServiceFeatureItem[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ServiceTermItem)
  terms?: ServiceTermItem[];
}
