import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { maskEmailAddresses } from '@repo/backend-lib/services/log-service';
import { NEW_USER_EVENT } from '@repo/common-lib/constants/events';
import { DEFAULT_LANGUAGE } from '@repo/common-lib/constants/language';
import { BaseUser } from '@repo/common-lib/types/user';
import { hash } from '@repo/common-lib/utils/hash';
import { isReservedUsername, normalizeUsername } from '@repo/common-lib/utils/username';
import { generateUUID } from '@repo/common-lib/utils/uuid';
import { DbUniqueViolationException } from '@repo/database/exceptions';
import { ApiException } from 'src/common/exceptions/api-exception';
import { ApiLogger, RequestService } from 'src/common/services/request.service';
import { RoleService } from '../roles/roles.service';
import { UsernameHistoryRepository } from '../username-history/username-history.repository';
import { NewUserEvent } from '../users/events/new-user.event';
import { UserRepository } from '../users/users.repository';
import { UserService } from '../users/users.service';
import { AdminCreateUserRequest } from './requests/admin-create-user.request';

const OPERATION = 'admin-create-user';

/**
 * Admin-created user accounts. Runs the standard `NEW_USER_EVENT` onboarding flow and enforces
 * reserved/taken username rules with no bypass.
 */
@Injectable()
export class AdminUsersService {
  private readonly logService: ApiLogger;

  constructor(
    private readonly userService: UserService,
    private readonly userRepository: UserRepository,
    private readonly usernameHistoryRepository: UsernameHistoryRepository,
    private readonly roleService: RoleService,
    private readonly eventEmitter: EventEmitter2,
    private readonly requestService: RequestService,
  ) {
    this.logService = this.requestService.log('users', { operation: OPERATION });
  }

  async create(dto: AdminCreateUserRequest): Promise<BaseUser> {
    const actor_user_id = this.requestService.user?.id;
    const username = dto.username ? normalizeUsername(dto.username) : undefined;
    const username_auto_generated = !username;

    this.logService.info('Admin user creation started', {
      operation: OPERATION,
      actor_user_id,
      role_id: dto.role_id,
      username_auto_generated,
    });

    let step: 'role' | 'username' | 'create-user' = 'role';
    let user: BaseUser;

    try {
      const role = await this.roleService.getById(dto.role_id);
      if (!role) {
        throw new BadRequestException('Role does not exist');
      }

      step = 'username';
      let finalUsername: string;
      if (username) {
        if (isReservedUsername(username)) {
          throw ApiException.usernameReserved();
        }
        // Uncached DB lookup: UserService.usernameExists uses a 7-day cache that could mask a live name.
        const [taken, reserved] = await Promise.all([
          this.userRepository.usernameExists(username),
          this.usernameHistoryRepository.isReservedForOtherUser(username),
        ]);
        if (taken || reserved) {
          throw ApiException.usernameTaken();
        }
        finalUsername = username;
      } else {
        const namePrefix = [dto.name, dto.surname].find((part) => UserService.usernameBase(part));
        finalUsername = await this.userService.generateUniqueUsername(namePrefix ?? role.name);
      }

      step = 'create-user';
      user = await this.userService.create({
        public_id: await generateUUID(),
        email: dto.email.trim().toLowerCase(),
        password: await hash(dto.password),
        username: finalUsername,
        username_auto_generated,
        funnel_step: username_auto_generated ? 1 : 2,
        // Explicit: never trust client input for email proof or internal counters.
        email_validated: false,
        username_reset_count: 0,
        password_reset_count: 0,
        benefit_id: null,
        invitation_link_id: null,
        role_id: role.id,
        language: dto.language ?? this.requestService.language ?? DEFAULT_LANGUAGE,
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.surname !== undefined ? { surname: dto.surname } : {}),
      });
    } catch (error: unknown) {
      if (error instanceof DbUniqueViolationException) {
        this.logService.warn('Admin user creation failed', {
          operation: OPERATION,
          step: 'create-user',
          reason: 'duplicate',
          actor_user_id,
          role_id: dto.role_id,
        });
        throw new ConflictException('Email or username is already in use');
      }
      if (error instanceof HttpException) {
        throw error;
      }
      this.logService.error('Admin user creation failed', {
        operation: OPERATION,
        step,
        actor_user_id,
        role_id: dto.role_id,
        error_name: error instanceof Error ? error.name : typeof error,
        error_message: maskEmailAddresses(
          error instanceof Error ? error.message : String(error),
        ).slice(0, 200),
      });
      throw error;
    }

    this.logService.success('Admin user created', {
      operation: OPERATION,
      actor_user_id,
      user_id: user.id,
      role_id: user.role.id,
      username_auto_generated,
    });
    this.eventEmitter.emit(NEW_USER_EVENT, new NewUserEvent(user));
    return user;
  }
}
