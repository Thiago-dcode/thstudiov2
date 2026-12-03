import type { DeleteUserFolderQuery } from '@repo/common-lib/types/user-folder';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';

/** What happens to the media in the folder tree. Required: neither outcome is a safe default. */
export class DeleteUserFolderRequest implements DeleteUserFolderQuery {
  @ToBoolean()
  delete_items: boolean;
}
