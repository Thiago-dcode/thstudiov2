import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';
import type { UserData } from '@repo/common-lib/types/user-data';
import { IsUserAuthPipe } from 'src/pipes/is-user-auth.pipe';
import { UserDataService } from './user-data.service';

@Controller('users')
export class UserDataController {
  constructor(private readonly userDataService: UserDataService) {}

  /** The signed-in user's atelier data. `IsUserAuthPipe` rejects any id but the caller's own. */
  @Get(':user_id/data')
  async get(@Param('user_id', ParseIntPipe, IsUserAuthPipe) userId: number): Promise<UserData> {
    return await this.userDataService.get(userId);
  }
}
