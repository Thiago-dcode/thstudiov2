import { ENTITY_TITLE_MAX_LENGTH } from '@repo/common-lib/constants/validation';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { JOURNAL_MAX_CATEGORIES, JOURNAL_MIN_CATEGORIES } from '@repo/common-lib/constants/limits';
import type { TiptapContent } from '@repo/common-lib/types/journal';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';
import {
  IsTiptapContent,
  journalCategoryCountMessages,
  parseCategoryIdsField,
  parseJsonField,
  trimNullableString,
} from './create-journal.request';

export class UpdateJournalRequest {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(ENTITY_TITLE_MAX_LENGTH)
  title?: string;

  @IsOptional()
  @Transform(({ value }) => parseJsonField(value))
  @IsTiptapContent()
  content?: TiptapContent;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(500)
  cover_image?: string | null;

  @IsOptional()
  @ToBoolean()
  remove_cover_image?: boolean;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Transform(({ value }) => trimNullableString(value))
  @IsString()
  @MaxLength(70)
  seo_title?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Transform(({ value }) => trimNullableString(value))
  @IsString()
  @MaxLength(160)
  seo_description?: string | null;

  // Omitted = untouched. `null` is not "omitted": it fails IsArray below.
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => parseCategoryIdsField(value))
  @IsArray(journalCategoryCountMessages.min)
  @ArrayMinSize(JOURNAL_MIN_CATEGORIES, journalCategoryCountMessages.min)
  @ArrayMaxSize(JOURNAL_MAX_CATEGORIES, journalCategoryCountMessages.max)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  category_ids?: number[];

  @IsOptional()
  @ToBoolean()
  is_official?: boolean;

  @IsOptional()
  @ToBoolean()
  is_active?: boolean;
}
