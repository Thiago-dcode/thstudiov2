import type { UserFolderMediaQueryParams } from '@repo/common-lib/types/user-folder';
import type { EnumType } from '@repo/common-lib/constants/enums';
import { MAX_COLLECTION_ITEMS, MAX_PORTFOLIO_ITEMS } from '@repo/common-lib/constants/limits';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';
import { OffsetPaginationRequest } from 'src/common/requests/offset-pagination.request';
import { IsAvailableEnum } from 'src/common/validators/is-enum.validator';

/** Query options for listing media filed in one of the user's folders. */
export class IndexUserFolderMediaRequest extends OffsetPaginationRequest implements UserFolderMediaQueryParams {
  @IsOptional()
  @ToBoolean()
  includeChildren?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(Math.max(MAX_PORTFOLIO_ITEMS, MAX_COLLECTION_ITEMS))
  limit?: number;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsAvailableEnum('MEDIA_SHAPE')
  shape?: EnumType<'MEDIA_SHAPE'>;

  @IsOptional()
  @IsAvailableEnum('MEDIA_TYPE')
  media_type?: EnumType<'MEDIA_TYPE'>;
}
