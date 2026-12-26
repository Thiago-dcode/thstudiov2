import { Module } from '@nestjs/common';
import { UsernameHistoryModule } from '../username-history/username-history.module';
import { UserRepository } from '../users/users.repository';
import { EdgeCacheProcessor } from './edge-cache.processor';
import { EdgeCacheService } from './edge-cache.service';
import { EdgePurgeLedger } from './edge-purge-ledger';

/**
 * Purges an artist's edge-cached public pages, and the homepage when its featured portfolio changes,
 * from Cloudflare (no HTTP surface). Takes the user repository directly rather than importing
 * `UserModule`; `Helpers` comes from the global `ServicesModule`.
 */
@Module({
  imports: [
    UsernameHistoryModule,
  ],
  providers: [
    EdgeCacheService,
    EdgeCacheProcessor,
    EdgePurgeLedger,
    UserRepository,
  ],
})
export class EdgeCacheModule {}
