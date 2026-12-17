import { Module } from '@nestjs/common';
import { AdminGuard } from 'src/common/guards/admin.guard';
import { AssetsModule } from '../assets/assets.module';
import { CategoriesModule } from '../categories/categories.module';
import { InvitationLinkModule } from '../invitation-links/invitation-link.module';
import { RolesModule } from '../roles/roles.module';
import { UsernameHistoryModule } from '../username-history/username-history.module';
import { WaitListModule } from '../wait-list/wait-list.module';
import { UserModule } from '../users/users.module';
import { AdminAssetsController } from '../assets/admin-assets.controller';
import { AdminCategoriesController } from './admin-categories.controller';
import { AdminInvitationLinksController } from './admin-invitation-links.controller';
import { AdminInvitationLinksService } from './admin-invitation-links.service';
import { AdminWaitListController } from './admin-wait-list.controller';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';

/** Mounted at `api/v1/admin` — use `@Controller('segment')` → `api/v1/admin/segment`. */
@Module({
  imports: [AssetsModule, CategoriesModule, InvitationLinkModule, RolesModule, UserModule, UsernameHistoryModule, WaitListModule],
  controllers: [AdminAssetsController, AdminCategoriesController, AdminInvitationLinksController, AdminUsersController, AdminWaitListController],
  providers: [AdminGuard, AdminInvitationLinksService, AdminUsersService],
})
export class AdminModule { }
