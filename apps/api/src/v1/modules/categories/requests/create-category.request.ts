import { Type } from 'class-transformer';
import {
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import type { EnumType } from '@repo/common-lib/constants/enums';
import { ModelExist } from 'src/common/validators/model-exist.validtor';
import { CategoryTranslationItem } from './category-translation-item.request';
import { ModelNotExist } from 'src/common/validators/model-not-exist.validtor';
import { IsAvailableEnum } from 'src/common/validators/is-enum.validator';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';
import { ToInt } from 'src/common/decorators/to-int.decorator';

export class CreateCategoryRequest {
  @IsString()
  @IsNotEmpty()
  @ModelNotExist('categories', 'name')
  name: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CategoryTranslationItem)
  translations?: CategoryTranslationItem[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @ToInt()
  @ModelExist('categories')
  parent_id?: number;

  @IsOptional()
  @ToBoolean()
  is_featured?: boolean;

  @IsOptional()
  @ToBoolean()
  is_active?: boolean;

  @IsOptional()
  @ToBoolean()
  is_internal_only?: boolean;

  @IsOptional()
  @IsAvailableEnum('CATEGORY_TYPE')
  type?: EnumType<'CATEGORY_TYPE'>;

  @IsOptional()
  thumbnail?: Express.Multer.File;
}
