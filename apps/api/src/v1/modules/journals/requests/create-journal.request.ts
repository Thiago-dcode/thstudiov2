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
  ValidateBy,
  ValidateIf,
  type ValidationOptions,
} from 'class-validator';
import type { TiptapContent } from '@repo/common-lib/types/journal';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';

export function parseJsonField(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

export function parseCategoryIdsField(value: unknown): unknown {
  if (value === undefined || value === null) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v));
      }
      if (typeof parsed === 'number') {
        return [parsed];
      }
      return parsed;
    } catch {
      return value;
    }
  }
  if (Array.isArray(value)) {
    return value.map((v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v));
  }
  return value;
}

export function trimNullableString(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function isValidTiptapContent(value: unknown): value is TiptapContent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const doc = value as Record<string, unknown>;
  if (doc.type !== 'doc') {
    return false;
  }
  if (doc.content !== undefined && !Array.isArray(doc.content)) {
    return false;
  }
  return true;
}

export function IsTiptapContent(validationOptions?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isTiptapContent',
      validator: {
        validate: (value: unknown) => isValidTiptapContent(value),
        defaultMessage: () => 'content must be a valid Tiptap document object with type "doc"',
      },
    },
    validationOptions,
  );
}

export class CreateJournalRequest {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title!: string;

  @Transform(({ value }) => parseJsonField(value))
  @IsTiptapContent()
  content!: TiptapContent;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(500)
  cover_image?: string | null;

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
