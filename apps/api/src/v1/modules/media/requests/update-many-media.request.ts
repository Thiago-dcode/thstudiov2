import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDefined,
  IsInt,
  IsObject,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  MAX_CATEGORIES_MEDIA,
  MAX_MEDIA_UPDATE_BATCH,
} from '@repo/common-lib/constants/limits';
import type {
  UpdateManyMediaFields,
  UpdateManyMediaInput,
} from '@repo/common-lib/types/media';
import { LocationInputRequest } from '../../locations/requests/location-input.request';

/**
 * Absent leaves a field unchanged. `ValidateIf` rather than `IsOptional` on the non-nullable ones:
 * `IsOptional` would also wave `null` through.
 */
export class UpdateManyMediaFieldsRequest implements UpdateManyMediaFields {
  /** Trimmed by the service; empty removes the title. */
  @ValidateIf((fields: UpdateManyMediaFieldsRequest) => fields.title !== undefined)
  @IsString()
  @MaxLength(255)
  title?: string;

  /** Replaces each media's categories; an empty array clears them. */
  @ValidateIf((fields: UpdateManyMediaFieldsRequest) => fields.category_ids !== undefined)
  @IsArray()
  @ArrayMaxSize(MAX_CATEGORIES_MEDIA)
  @ArrayUnique()
  @IsInt({ each: true })
  @IsPositive({ each: true })
  category_ids?: number[];

  /** The place every listed media was made; `null` clears it. */
  @IsOptional()
  @ValidateNested()
  @Type(() => LocationInputRequest)
  location?: LocationInputRequest | null;

  @ValidateIf((fields: UpdateManyMediaFieldsRequest) => fields.is_active !== undefined)
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateManyMediaRequest implements UpdateManyMediaInput {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_MEDIA_UPDATE_BATCH, {
    message: `Up to ${MAX_MEDIA_UPDATE_BATCH} media can be updated at once`,
  })
  @IsInt({ each: true })
  @IsPositive({ each: true })
  @Type(() => Number)
  media: number[];

  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => UpdateManyMediaFieldsRequest)
  update: UpdateManyMediaFieldsRequest;
}
