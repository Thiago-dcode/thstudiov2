import { Transform } from 'class-transformer';
import {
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
import type { TiptapContent } from '@repo/common-lib/types/journal';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';
import {
  IsTiptapContent,
  parseCategoryIdsField,
  parseJsonField,
  trimNullableString,
} from './create-journal.request';

export class UpdateJournalRequest {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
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

  @IsOptional()
  @Transform(({ value }) => parseCategoryIdsField(value))
  @IsArray()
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
