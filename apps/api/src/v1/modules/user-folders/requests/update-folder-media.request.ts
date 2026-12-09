import { Type } from 'class-transformer';
import { IsBoolean, IsDefined, IsObject, ValidateNested } from 'class-validator';
import type { UpdateFolderMediaInput } from '@repo/common-lib/types/user-folder';
import { UpdateManyMediaFieldsRequest } from '../../media/requests/update-many-media.request';

/** The changes to apply to every live media in the folder named in the path. */
export class UpdateFolderMediaRequest implements UpdateFolderMediaInput {
  /** Also every media in the folder's subfolders, at any depth. */
  @IsDefined()
  @IsBoolean()
  include_children: boolean;

  /** The same fields and rules as `PATCH /media/batch`. */
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => UpdateManyMediaFieldsRequest)
  update: UpdateManyMediaFieldsRequest;
}
