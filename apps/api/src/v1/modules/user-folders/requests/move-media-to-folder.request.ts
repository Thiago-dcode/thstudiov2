import { MAX_MEDIA_MOVE_BATCH } from '@repo/common-lib/constants/limits';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsInt, IsPositive } from 'class-validator';

/** The media to move into the folder named in the path. */
export class MoveMediaToFolderRequest {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_MEDIA_MOVE_BATCH)
  @ArrayUnique()
  @Type(() => Number)
  @IsInt({ each: true })
  @IsPositive({ each: true })
  media_ids: number[];
}
