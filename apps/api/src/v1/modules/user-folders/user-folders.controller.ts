import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { IsUserAuthPipe } from 'src/pipes/is-user-auth.pipe';
import { IsUserIdOwnerPipe } from 'src/pipes/is-user-id-owner.pipe';
import { ModelExistPipe } from 'src/pipes/model-exist.pipe';
import { IndexMediaRequest } from '../user-media/requests/index-media.request';
import { CreateUserFolderRequest } from './requests/create-user-folder.request';
import { DeleteUserFolderRequest } from './requests/delete-user-folder.request';
import { MoveMediaToFolderRequest } from './requests/move-media-to-folder.request';
import { RenameUserFolderRequest } from './requests/rename-user-folder.request';
import { UpdateFolderMediaRequest } from './requests/update-folder-media.request';
import { IndexUserFolderMediaRequest } from './requests/index-user-folder-media.request';
import { UserFoldersService } from './user-folders.service';

/** Owner-only (`IsUserAuthPipe`): a folder tree is never public, and only its owner changes it. */
@Controller('users')
export class UserFoldersController {
  constructor(private readonly userFoldersService: UserFoldersService) { }

  /** Every folder of the user, root first then by name (flat; `folder_id` links a child to its parent). */
  @Get(':id/folders')
  getAll(@Param('id', ParseIntPipe, new ModelExistPipe('users'), IsUserAuthPipe) id: number) {
    return this.userFoldersService.getAll(id);
  }

  /** The user's root folder with its media and subfolders; accepts the media list's filters. */
  @Get(':id/root-folder')
  getRoot(
    @Param('id', ParseIntPipe, new ModelExistPipe('users'), IsUserAuthPipe) id: number,
    @Query() query: IndexMediaRequest,
  ) {
    return this.userFoldersService.getContents(id, undefined, query);
  }

  /** One of the user's folders, by its public UUID, with its media and subfolders; accepts the media list's filters. */
  @Get(':id/folders/:public_id')
  getOne(
    @Param('id', ParseIntPipe, new ModelExistPipe('users'), IsUserAuthPipe) id: number,
    @Param('public_id', new ParseUUIDPipe({ version: '4' })) publicId: string,
    @Query() query: IndexMediaRequest,
  ) {
    return this.userFoldersService.getContents(id, { public_id: publicId }, query);
  }

  /** Media filed in one of the user's folders, optionally including its full descendant subtree. */
  @Get(':id/folders/:public_id/media')
  getAllFolderMedia(
    @Param('id', ParseIntPipe, new ModelExistPipe('users'), IsUserIdOwnerPipe) id: number,
    @Param('public_id', new ParseUUIDPipe({ version: '4' })) publicId: string,
    @Query() query: IndexUserFolderMediaRequest,
  ) {
    return this.userFoldersService.getAllFolderMedia(id, publicId, query);
  }

  /** Creates a folder inside one of the user's folders (`parent_public_id`), or in the root. */
  @Post(':id/folders')
  create(
    @Param('id', ParseIntPipe, new ModelExistPipe('users'), IsUserAuthPipe) id: number,
    @Body() body: CreateUserFolderRequest,
  ) {
    return this.userFoldersService.createIn(id, body);
  }

  /** Renames one of the user's folders, by its public UUID. The root can't be renamed. */
  @Patch(':id/folders/:public_id')
  rename(
    @Param('id', ParseIntPipe, new ModelExistPipe('users'), IsUserAuthPipe) id: number,
    @Param('public_id', new ParseUUIDPipe({ version: '4' })) publicId: string,
    @Body() body: RenameUserFolderRequest,
  ) {
    return this.userFoldersService.rename(id, publicId, body.name);
  }

  /**
   * Deletes a folder and its subfolders; `delete_items` deletes their media too, or moves it to
   * the root. The root can't be deleted.
   */
  @Delete(':id/folders/:public_id')
  remove(
    @Param('id', ParseIntPipe, new ModelExistPipe('users'), IsUserAuthPipe) id: number,
    @Param('public_id', new ParseUUIDPipe({ version: '4' })) publicId: string,
    @Query() query: DeleteUserFolderRequest,
  ) {
    return this.userFoldersService.remove(id, publicId, query.delete_items);
  }

  /** Moves some of the user's media into one of their folders. */
  @Patch(':id/folders/:public_id/media')
  moveMedia(
    @Param('id', ParseIntPipe, new ModelExistPipe('users'), IsUserAuthPipe) id: number,
    @Param('public_id', new ParseUUIDPipe({ version: '4' })) publicId: string,
    @Body() body: MoveMediaToFolderRequest,
  ) {
    return this.userFoldersService.moveMedia(id, publicId, body.media_ids);
  }

  /**
   * Queues the same edit for every live media in one of the user's folders, or its whole tree
   * with `include_children`. The edit runs in a job: answers `202` once it is queued, and the
   * counts arrive later as a `BATCH_MEDIA_UPDATE` notification.
   */
  @Patch(':id/folders/:public_id/media/batch')
  @HttpCode(HttpStatus.ACCEPTED)
  updateMedia(
    @Param('id', ParseIntPipe, new ModelExistPipe('users'), IsUserAuthPipe) id: number,
    @Param('public_id', new ParseUUIDPipe({ version: '4' })) publicId: string,
    @Body() body: UpdateFolderMediaRequest,
  ) {
    return this.userFoldersService.updateMedia(id, publicId, body);
  }
}
