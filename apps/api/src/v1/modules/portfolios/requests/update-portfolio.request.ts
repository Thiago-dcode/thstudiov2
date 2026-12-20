import { DESCRIPTION_MAX_CHARS, ENTITY_TITLE_MAX_LENGTH } from '@repo/common-lib/constants/validation';
import { MaxRichText } from 'src/common/decorators/max-rich-text.decorator';
import { IsNotEmpty, IsOptional, IsString, IsArray, ValidateNested, ArrayMaxSize, MaxLength } from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { MAX_CATEGORIES_PORTFOLIO } from '@repo/common-lib/constants/limits';
import { PORTFOLIO_DESCRIPTION_ALLOWED_TAGS } from '@repo/common-lib/constants/rich-text';
import { ModelExist } from 'src/common/validators/model-exist.validtor';
import { ModelArrayExist } from 'src/common/validators/model-array-exist.validtor';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';
import { ToInt } from 'src/common/decorators/to-int.decorator';
import { SanitizeRichText } from 'src/common/decorators/sanitize-rich-text.decorator';
import {
  PortfolioLayoutInput,
  TransformPortfolioLayout,
} from './portfolio-layout.input';

class PortfolioMediaItem {
  @IsNotEmpty()
  @ToInt()
  @ModelExist('media')
  id: number;

  @IsNotEmpty()
  @ToInt()
  position: number;
}

class PortfolioCollectionItem {
  @IsNotEmpty()
  @ToInt()
  @ModelExist('collections')
  id: number;

  @IsNotEmpty()
  @ToInt()
  position: number;
}

export class UpdatePortfolioRequest {
  // Renaming never re-slugs: the slug is frozen at creation so public URLs stay stable
  // (there is no redirect table). Deliberately no `slug` field here.
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(ENTITY_TITLE_MAX_LENGTH)
  title?: string;

  @IsOptional()
  @IsString()
  @SanitizeRichText(PORTFOLIO_DESCRIPTION_ALLOWED_TAGS)
  @MaxRichText(DESCRIPTION_MAX_CHARS)
  description?: string;

  @IsOptional()
  @ToBoolean()
  is_highlight?: boolean;

  @IsOptional()
  @ToBoolean()
  is_active?: boolean;

  @IsOptional()
  thumbnail?: Express.Multer.File;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PortfolioMediaItem)
  media?: PortfolioMediaItem[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PortfolioCollectionItem)
  collections?: PortfolioCollectionItem[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CATEGORIES_PORTFOLIO, {
    message: `Portfolios can have up to ${MAX_CATEGORIES_PORTFOLIO} categories`,
  })
  @Transform(({ value }) => value?.map((v: string) => parseInt(v, 10)))
  @ModelArrayExist('categories')
  categories?: number[];

  @IsOptional()
  @TransformPortfolioLayout()
  @ValidateNested()
  @Type(() => PortfolioLayoutInput)
  layout?: PortfolioLayoutInput;
}
