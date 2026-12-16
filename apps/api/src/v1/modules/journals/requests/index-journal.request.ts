import { Type } from 'class-transformer';
import { IsInt, IsOptional, Min } from 'class-validator';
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
  is_internal?: boolean;

  @IsOptional()
  @ToBoolean()
  is_active?: boolean;
}

export class FindOwnerJournalRequest {
  @IsOptional()
  @ToBoolean()
  is_internal?: boolean;
}
