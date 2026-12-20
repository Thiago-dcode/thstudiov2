import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';
import { OffsetPaginationRequest } from 'src/common/requests/offset-pagination.request';

export class IndexJournalRequest extends OffsetPaginationRequest {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  category_id?: number;

  @IsOptional()
  @ToBoolean()
  is_official?: boolean;

  @IsOptional()
  @ToBoolean()
  is_active?: boolean;
}

/**
 * Public `/journals` list and the artist list (`/users/:username/journals`): adds the
 * category-slug filter and free-text search.
 */
export class IndexPublicJournalRequest extends IndexJournalRequest {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  category_slug?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(80)
  @Matches(/^[^\u0000]*$/, { message: 'q must not contain null characters' })
  q?: string;
}

export class FindOwnerJournalRequest {
  @IsOptional()
  @ToBoolean()
  is_official?: boolean;
}
