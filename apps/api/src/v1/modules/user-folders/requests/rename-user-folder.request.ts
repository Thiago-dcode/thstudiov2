import { FOLDER_NAME_MAX_CHARS } from '@repo/common-lib/constants/limits';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** A folder's new name: same rules as when it was created. */
export class RenameUserFolderRequest {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(FOLDER_NAME_MAX_CHARS)
  name: string;
}
