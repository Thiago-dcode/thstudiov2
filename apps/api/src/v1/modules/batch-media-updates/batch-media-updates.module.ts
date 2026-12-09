import { Module } from '@nestjs/common';
import { BatchMediaUpdatesRepository } from './batch-media-updates.repository';
import { BatchMediaUpdatesService } from './batch-media-updates.service';

@Module({
  providers: [BatchMediaUpdatesRepository, BatchMediaUpdatesService],
  exports: [BatchMediaUpdatesService],
})
export class BatchMediaUpdatesModule {}
