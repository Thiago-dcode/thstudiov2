import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { MEDIA_FOLDER_UPDATE_QUEUE, USER_FOLDERS_QUEUE } from '@repo/common-lib/constants/queues';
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
    BullModule.registerQueue({ name: USER_FOLDERS_QUEUE }, { name: MEDIA_FOLDER_UPDATE_QUEUE }),
  ],
  controllers: [UserFoldersController],
  providers: [UserFoldersRepository, UserFoldersService, UserFoldersProcessor, UserFolderMediaProcessor, IsUserIdOwnerPipe],
  exports: [UserFoldersRepository, UserFoldersService],
})
export class UserFoldersModule {}
