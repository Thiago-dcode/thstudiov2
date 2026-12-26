import { Module } from '@nestjs/common';
import { IsUserIdOwnerPipe } from 'src/pipes/is-user-id-owner.pipe';
import { MediaModule } from '../media/media.module';
import { BatchMediaUpdatesModule } from '../batch-media-updates/batch-media-updates.module';
import { UserFoldersController } from './user-folders.controller';
import { UserFolderMediaProcessor } from './user-folder-media.processor';
import { UserFoldersProcessor } from './user-folders.processor';
import { UserFoldersRepository } from './user-folders.repository';
import { UserFoldersService } from './user-folders.service';

@Module({
  imports: [
    MediaModule,
    BatchMediaUpdatesModule,
  ],
  controllers: [UserFoldersController],
  providers: [UserFoldersRepository, UserFoldersService, UserFoldersProcessor, UserFolderMediaProcessor, IsUserIdOwnerPipe],
  exports: [UserFoldersRepository, UserFoldersService],
})
export class UserFoldersModule {}
