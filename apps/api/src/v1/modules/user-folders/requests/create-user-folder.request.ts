import { FOLDER_NAME_MAX_CHARS } from '@repo/common-lib/constants/limits';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/**
 * A new folder inside one of the user's folders. The parent is named by its public UUID, so the
 * client never needs a numeric id; without one the folder goes into the user's root.
 */
export class CreateUserFolderRequest {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(FOLDER_NAME_MAX_CHARS)
  name: string;

  @IsOptional()
  @IsUUID('4')
  parent_public_id?: string;
}
