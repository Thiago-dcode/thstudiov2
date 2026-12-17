import { BadRequestException, Body, Controller, Delete, Param, ParseIntPipe, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AdminGuard } from 'src/common/guards/admin.guard';
import { UserService } from '../users/users.service';
import { AdminUsersService } from './admin-users.service';
import { AdminCreateUserRequest } from './requests/admin-create-user.request';

const PG_INT_MAX = 2_147_483_647;

@Controller('users')
@UseGuards(AdminGuard)
export class AdminUsersController {
  constructor(
    private readonly userService: UserService,
    private readonly adminUsersService: AdminUsersService,
  ) { }

  @Post()
  @Throttle({
    short: { limit: 2, ttl: 1000 },
    medium: { limit: 10, ttl: 60000 },
    long: { limit: 30, ttl: 600000 },
  })
  async create(@Body() body: AdminCreateUserRequest) {
    return this.adminUsersService.create(body);
  }

  /** Immediate, irreversible hard delete (billing, storage, rows, caches), skipping the grace period. */
  @Delete(':id')
  @Throttle({
    short: { limit: 2, ttl: 1000 },
    medium: { limit: 10, ttl: 60000 },
    long: { limit: 30, ttl: 600000 },
  })
  async forceDelete(@Param('id', ParseIntPipe) id: number) {
    // Outside Postgres `integer`: a 400 here, not a DB error (500 + critical alert).
    if (id < 1 || id > PG_INT_MAX) {
      throw new BadRequestException('Invalid user id');
    }
    return this.userService.adminForceDeleteAccount(id);
  }
}
