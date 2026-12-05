import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { USER_FOLDERS_QUEUE } from '@repo/common-lib/constants/queues';
import { IsUserIdOwnerPipe } from 'src/pipes/is-user-id-owner.pipe';
import { MediaModule } from '../media/media.module';
import { UserFoldersController } from './user-folders.controller';
import { UserFoldersProcessor } from './user-folders.processor';
import { UserFoldersRepository } from './user-folders.repository';
import { UserFoldersService } from './user-folders.service';

@Module({
  imports: [MediaModule, BullModule.registerQueue({ name: USER_FOLDERS_QUEUE })],
  controllers: [UserFoldersController],
  providers: [UserFoldersRepository, UserFoldersService, UserFoldersProcessor, IsUserIdOwnerPipe],
  exports: [UserFoldersRepository, UserFoldersService],
})
export class UserFoldersModule {}
