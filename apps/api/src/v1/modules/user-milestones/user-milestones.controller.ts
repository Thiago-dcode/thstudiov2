import { Controller, HttpCode, Post } from '@nestjs/common';
import type { ClaimMilestonesResponse } from '@repo/common-lib/types/user-milestone';
import { AllowWhileStrikeBanned } from 'src/common/decorators/allow-while-strike-banned.decorator';
import { RequestService } from 'src/common/services/request.service';
import { UserMilestonesService } from './user-milestones.service';

@Controller('analytics/milestones')
export class UserMilestonesController {
  constructor(
    private readonly userMilestonesService: UserMilestonesService,
    private readonly requestService: RequestService,
  ) {}

  /**
   * The signed-in user's unsent milestones, once (the browser sends them to GA). Session-scoped on
   * purpose: no user id, so an admin token can only ever claim the admin's own rows. Allowed while
   * strike-banned: it only reads and marks the caller's own analytics rows.
   */
  @AllowWhileStrikeBanned()
  @HttpCode(200)
  @Post('claim')
  async claim(): Promise<ClaimMilestonesResponse> {
    return await this.userMilestonesService.claim(this.requestService.user.id);
  }
}
