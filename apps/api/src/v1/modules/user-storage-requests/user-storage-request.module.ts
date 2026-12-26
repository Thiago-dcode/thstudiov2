import { Module } from '@nestjs/common';
import { UserStorageRequestService } from './user-storage-request.service';
import { UserStorageRequestRepository } from './user-storage-request.repository';
import { StorageRequestProcessor } from './storage-request.processor';

@Module({
  imports: [
  ],
  providers: [
    UserStorageRequestService,
    UserStorageRequestRepository,
    StorageRequestProcessor,
  ],
  exports: [UserStorageRequestService],
})
export class UserStorageRequestModule {}
