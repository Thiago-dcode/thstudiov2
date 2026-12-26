vi.mock('@repo/common-lib/utils/hash', () => ({
  hash: vi.fn(async (val: string) => `hashed:${val}`),
}));

vi.mock('@repo/common-lib/utils/uuid', () => ({
  generateUUID: vi.fn(async () => '11111111-2222-4333-8444-555555555555'),
}));

import { BadRequestException, ConflictException, HttpStatus } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { API_ERRORS } from '@repo/common-lib/constants/api-errors';
import { NEW_USER_EVENT } from '@repo/common-lib/constants/events';
import { DEFAULT_LANGUAGE } from '@repo/common-lib/constants/language';
import { hash } from '@repo/common-lib/utils/hash';
import { generateUUID } from '@repo/common-lib/utils/uuid';
import { DbUniqueViolationException } from '@repo/database/exceptions';
import { ApiException } from 'src/common/exceptions/api-exception';
import { requestStorage } from 'src/common/services/request-storage';
import { RequestService } from 'src/common/services/request.service';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { RoleService } from '../../roles/roles.service';
import { UsernameHistoryRepository } from '../../username-history/username-history.repository';
import { NewUserEvent } from '../../users/events/new-user.event';
import { UserRepository } from '../../users/users.repository';
import { UserService } from '../../users/users.service';
import { AdminUsersService } from '../admin-users.service';
import { AdminCreateUserRequest } from '../requests/admin-create-user.request';

type CapturedLog = {
  level: string;
  channel?: string;
  operation?: string;
  message: string;
  extraInfo?: Record<string, unknown>;
  [key: string]: unknown;
};

describe('AdminUsersService (AC-3, AC-4, AC-5, AC-6, AC-7, AC-9)', () => {
  let service: AdminUsersService;
  let capturedLogs: CapturedLog[];
  let requestService: RequestService;

  const userService = {
    create: vi.fn(),
    generateUniqueUsername: vi.fn(),
  };
  const userRepository = {
    usernameExists: vi.fn(),
  };
  const usernameHistoryRepository = {
    isReservedForOtherUser: vi.fn(),
  };
  const roleService = {
    getById: vi.fn(),
  };
  const eventEmitter = {
    emit: vi.fn(),
  };

  const adminActor = {
    id: 1,
    email: 'admin@a11studio.com',
    username: 'adminuser',
    role: { id: 1, name: 'ADMIN' },
  };

  const baseRole = { id: 2, name: 'ARTIST' };

  const makeCreatedUser = (overrides: Record<string, unknown> = {}) => ({
    id: 42,
    public_id: '11111111-2222-4333-8444-555555555555',
    email: 'newartist@example.com',
    username: 'janedoe',
    username_auto_generated: false,
    email_validated: false,
    funnel_step: 2,
    language: 'EN',
    name: 'Jane',
    surname: 'Doe',
    role: { id: 2, name: 'ARTIST' },
    ...overrides,
  });

  function runInRequest<T>(
    fn: () => Promise<T>,
    opts: { language?: 'EN' | 'ES' | 'PT' | null } = {},
  ): Promise<T> {
    return requestStorage.run(
      {
        requestId: 'req-trace-123',
        user: adminActor as never,
        language: opts.language ?? null,
        user_agent: 'vitest',
        method: 'POST',
        ip_address: '127.0.0.1',
        path: '/api/v1/admin/users',
        pagination: null,
        unattributed_app_call: false,
        bearer_token: 'secret-bearer-token',
      },
      fn,
    );
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    capturedLogs = [];

    const capture = (raw: unknown) => {
      if (typeof raw === 'string') {
        try {
          capturedLogs.push(JSON.parse(raw) as CapturedLog);
        } catch {
          // ignore non-JSON console output
        }
      }
    };
    vi.spyOn(console, 'log').mockImplementation(capture);
    vi.spyOn(console, 'warn').mockImplementation(capture);
    vi.spyOn(console, 'error').mockImplementation(capture);

    requestService = consoleRequestService();

    roleService.getById.mockResolvedValue(baseRole);
    userRepository.usernameExists.mockResolvedValue(false);
    usernameHistoryRepository.isReservedForOtherUser.mockResolvedValue(false);
    userService.generateUniqueUsername.mockResolvedValue('jane123');
    userService.create.mockImplementation(async (input: Record<string, unknown>) =>
      makeCreatedUser({
        email: input.email,
        username: input.username,
        username_auto_generated: input.username_auto_generated,
        email_validated: input.email_validated,
        funnel_step: input.funnel_step,
        language: input.language,
        name: input.name,
        surname: input.surname,
        role: baseRole,
      }),
    );

    const module = await Test.createTestingModule({
      providers: [
        AdminUsersService,
        { provide: UserService, useValue: userService },
        { provide: UserRepository, useValue: userRepository },
        { provide: UsernameHistoryRepository, useValue: usernameHistoryRepository },
        { provide: RoleService, useValue: roleService },
        { provide: EventEmitter2, useValue: eventEmitter },
        { provide: RequestService, useValue: requestService },
      ],
    }).compile();

    service = module.get(AdminUsersService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AC-3: creates user with explicit available username, hashes password, generates public_id, sets safe defaults, emits NEW_USER_EVENT, and returns BaseUser without secrets', async () => {
    const dto = {
      email: 'newartist@example.com',
      password: 'SuperSecret1',
      role_id: 2,
      username: 'JaneDoe',
      name: 'Jane',
      surname: 'Doe',
      language: 'ES',
      // Attempted privilege/counter injection should be ignored
      email_validated: true,
      username_reset_count: 9,
      password_reset_count: 9,
      benefit_id: 77,
      invitation_link_id: 88,
    } as unknown as AdminCreateUserRequest;

    const result = await runInRequest(() => service.create(dto));

    expect(hash).toHaveBeenCalledWith('SuperSecret1');
    expect(generateUUID).toHaveBeenCalledTimes(1);
    expect(userRepository.usernameExists).toHaveBeenCalledWith('janedoe');
    expect(usernameHistoryRepository.isReservedForOtherUser).toHaveBeenCalledWith('janedoe');
    expect(userService.generateUniqueUsername).not.toHaveBeenCalled();

    expect(userService.create).toHaveBeenCalledWith({
      public_id: '11111111-2222-4333-8444-555555555555',
      email: 'newartist@example.com',
      password: 'hashed:SuperSecret1',
      role_id: 2,
      username: 'janedoe',
      username_auto_generated: false,
      email_validated: false,
      funnel_step: 2,
      username_reset_count: 0,
      password_reset_count: 0,
      benefit_id: null,
      invitation_link_id: null,
      language: 'ES',
      name: 'Jane',
      surname: 'Doe',
    });

    // Emits NEW_USER_EVENT with NewUserEvent instance
    expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
    const [eventName, eventPayload] = eventEmitter.emit.mock.calls[0];
    expect(eventName).toBe(NEW_USER_EVENT);
    expect(eventPayload).toBeInstanceOf(NewUserEvent);
    expect(eventPayload.user).toEqual(result);

    // Returns BaseUser with role and no secrets
    expect(result.role).toEqual({ id: 2, name: 'ARTIST' });
    expect((result as unknown as Record<string, unknown>).password).toBeUndefined();
    expect((result as unknown as Record<string, unknown>).twofa_code).toBeUndefined();
    expect((result as unknown as Record<string, unknown>).twofa_attempts).toBeUndefined();
  });

  it('AC-3: defaults language to requestService.language when dto.language is omitted, and DEFAULT_LANGUAGE when both are absent', async () => {
    const dto = {
      email: 'lang1@example.com',
      password: 'Password1',
      role_id: 2,
      username: 'languser1',
    } as AdminCreateUserRequest;

    await runInRequest(() => service.create(dto), { language: 'PT' });
    expect(userService.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ language: 'PT' }),
    );

    await runInRequest(() => service.create({ ...dto, email: 'lang2@example.com', username: 'languser2' }), {
      language: null,
    });
    expect(userService.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ language: DEFAULT_LANGUAGE }),
    );
  });

  it('AC-4: generates username from name -> surname -> role.name fallback when username is omitted, sets username_auto_generated: true and funnel_step: 1, emits NEW_USER_EVENT', async () => {
    // 1. Name prefix
    await runInRequest(() =>
      service.create({
        email: 'a1@example.com',
        password: 'Password1',
        role_id: 2,
        name: 'Clara',
        surname: 'Oswald',
      } as AdminCreateUserRequest),
    );
    expect(userService.generateUniqueUsername).toHaveBeenLastCalledWith('Clara');
    expect(userService.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        username: 'jane123',
        username_auto_generated: true,
        funnel_step: 1,
        email_validated: false,
      }),
    );
    expect(eventEmitter.emit).toHaveBeenCalledWith(NEW_USER_EVENT, expect.any(NewUserEvent));

    // 2. Surname fallback when name is absent or punctuation-only
    await runInRequest(() =>
      service.create({
        email: 'a2@example.com',
        password: 'Password1',
        role_id: 2,
        name: '---',
        surname: 'Picasso',
      } as AdminCreateUserRequest),
    );
    expect(userService.generateUniqueUsername).toHaveBeenLastCalledWith('Picasso');

    // 3. Role name fallback when both name and surname are absent/empty
    await runInRequest(() =>
      service.create({
        email: 'a3@example.com',
        password: 'Password1',
        role_id: 2,
      } as AdminCreateUserRequest),
    );
    expect(userService.generateUniqueUsername).toHaveBeenLastCalledWith('ARTIST');
  });

  it('AC-4: throws BadRequestException when role_id does not resolve to an existing role', async () => {
    roleService.getById.mockResolvedValueOnce(null);

    await expect(
      runInRequest(() =>
        service.create({
          email: 'norole@example.com',
          password: 'Password1',
          role_id: 999,
        } as AdminCreateUserRequest),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(userService.create).not.toHaveBeenCalled();
    expect(eventEmitter.emit).not.toHaveBeenCalled();
  });

  it('AC-5: rejects reserved usernames with ApiException.usernameReserved() (400, USERNAME_RESERVED) before any DB write and with no bypass', async () => {
    const dto = {
      email: 'reserved@example.com',
      password: 'Password1',
      role_id: 2,
      username: 'Admin',
      bypass_reserved_usernames: true,
    } as unknown as AdminCreateUserRequest;

    let caught: unknown;
    try {
      await runInRequest(() => service.create(dto));
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiException);
    const apiErr = caught as ApiException;
    expect(apiErr.getStatus()).toBe(HttpStatus.BAD_REQUEST);
    expect(apiErr.getResponse()).toMatchObject({
      errorCode: API_ERRORS.USERNAME_RESERVED,
    });
    expect(userRepository.usernameExists).not.toHaveBeenCalled();
    expect(usernameHistoryRepository.isReservedForOtherUser).not.toHaveBeenCalled();
    expect(userService.create).not.toHaveBeenCalled();
    expect(eventEmitter.emit).not.toHaveBeenCalled();
  });

  it('AC-6: rejects username already in users via userRepository.usernameExists with ApiException.usernameTaken() (409, USERNAME_TAKEN)', async () => {
    userRepository.usernameExists.mockResolvedValueOnce(true);

    let caught: unknown;
    try {
      await runInRequest(() =>
        service.create({
          email: 'taken@example.com',
          password: 'Password1',
          role_id: 2,
          username: 'existinguser',
        } as AdminCreateUserRequest),
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiException);
    const apiErr = caught as ApiException;
    expect(apiErr.getStatus()).toBe(HttpStatus.CONFLICT);
    expect(apiErr.getResponse()).toMatchObject({
      errorCode: API_ERRORS.USERNAME_TAKEN,
    });
    expect(userRepository.usernameExists).toHaveBeenCalledWith('existinguser');
    expect(userService.create).not.toHaveBeenCalled();
    expect(eventEmitter.emit).not.toHaveBeenCalled();
  });

  it('AC-6: rejects username reserved in username_history with ApiException.usernameTaken() (409, USERNAME_TAKEN)', async () => {
    userRepository.usernameExists.mockResolvedValueOnce(false);
    usernameHistoryRepository.isReservedForOtherUser.mockResolvedValueOnce(true);

    let caught: unknown;
    try {
      await runInRequest(() =>
        service.create({
          email: 'hist@example.com',
          password: 'Password1',
          role_id: 2,
          username: 'formerhandle',
        } as AdminCreateUserRequest),
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiException);
    const apiErr = caught as ApiException;
    expect(apiErr.getStatus()).toBe(HttpStatus.CONFLICT);
    expect(apiErr.getResponse()).toMatchObject({
      errorCode: API_ERRORS.USERNAME_TAKEN,
    });
    expect(usernameHistoryRepository.isReservedForOtherUser).toHaveBeenCalledWith('formerhandle');
    expect(userService.create).not.toHaveBeenCalled();
    expect(eventEmitter.emit).not.toHaveBeenCalled();
  });

  it('AC-7: maps concurrent DbUniqueViolationException to 409 ConflictException and does not emit NEW_USER_EVENT', async () => {
    userService.create.mockRejectedValueOnce(
      new DbUniqueViolationException('duplicate key value violates unique constraint "users_email_key" (email)=(race@example.com)'),
    );

    await expect(
      runInRequest(() =>
        service.create({
          email: 'race@example.com',
          password: 'Password1',
          role_id: 2,
          username: 'raceuser',
        } as AdminCreateUserRequest),
      ),
    ).rejects.toMatchObject({
      status: HttpStatus.CONFLICT,
      message: 'Email or username is already in use',
    });

    await expect(
      (async () => {
        userService.create.mockRejectedValueOnce(new DbUniqueViolationException('duplicate'));
        return runInRequest(() =>
          service.create({
            email: 'race2@example.com',
            password: 'Password1',
            role_id: 2,
            username: 'raceuser2',
          } as AdminCreateUserRequest),
        );
      })(),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(eventEmitter.emit).not.toHaveBeenCalled();
  });

  describe('AC-9: structured logging on users channel (operation: admin-create-user)', () => {
    it('AC-9: logs info on start and success on completion with actor_user_id, user_id, role_id, username_auto_generated, and never logs password or raw email', async () => {
      const secretPassword = 'MyUltraSecretPassword9';
      const rawEmail = 'sensitive.artist@example.com';

      await runInRequest(() =>
        service.create({
          email: rawEmail,
          password: secretPassword,
          role_id: 2,
          username: 'cleanhandle',
        } as AdminCreateUserRequest),
      );

      const started = capturedLogs.find(
        (l) => l.level === 'INFO' && l.message === 'Admin user creation started',
      );
      expect(started).toBeDefined();
      expect(started?.channel).toBe('users');
      expect(started?.operation).toBe('admin-create-user');
      expect(started?.extraInfo).toMatchObject({
        actor_user_id: adminActor.id,
        role_id: 2,
        username_auto_generated: false,
      });

      const created = capturedLogs.find(
        (l) => l.level === 'SUCCESS' && l.message === 'Admin user created',
      );
      expect(created).toBeDefined();
      expect(created?.channel).toBe('users');
      expect(created?.operation).toBe('admin-create-user');
      expect(created?.extraInfo).toMatchObject({
        actor_user_id: adminActor.id,
        user_id: 42,
        role_id: 2,
        username_auto_generated: false,
      });

      const serialized = JSON.stringify(capturedLogs);
      expect(serialized).not.toContain(secretPassword);
      expect(serialized).not.toContain(rawEmail);
    });

    it('AC-9: logs one warn line on DbUniqueViolationException with step, reason, actor_user_id, role_id, and no secrets or raw email', async () => {
      const secretPassword = 'RaceSecretPassword7';
      const rawEmail = 'duplicate.race@example.com';

      userService.create.mockRejectedValueOnce(
        new DbUniqueViolationException(`Key (email)=(${rawEmail}) already exists.`),
      );

      await expect(
        runInRequest(() =>
          service.create({
            email: rawEmail,
            password: secretPassword,
            role_id: 2,
            username: 'racehandle',
          } as AdminCreateUserRequest),
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      const warns = capturedLogs.filter((l) => l.level === 'WARN');
      expect(warns).toHaveLength(1);
      expect(warns[0]).toMatchObject({
        channel: 'users',
        operation: 'admin-create-user',
        message: 'Admin user creation failed',
      });
      expect(warns[0].extraInfo).toMatchObject({
        step: 'create-user',
        reason: 'duplicate',
        actor_user_id: adminActor.id,
        role_id: 2,
      });
      expect(capturedLogs.some((l) => l.level === 'SUCCESS' || l.level === 'ERROR')).toBe(false);

      const serialized = JSON.stringify(capturedLogs);
      expect(serialized).not.toContain(secretPassword);
      expect(serialized).not.toContain(rawEmail);
    });

    it('AC-9: writes no duplicate error/warn/success log line on reserved or taken username rejection', async () => {
      await expect(
        runInRequest(() =>
          service.create({
            email: 'res@example.com',
            password: 'Password1',
            role_id: 2,
            username: 'admin',
          } as AdminCreateUserRequest),
        ),
      ).rejects.toBeInstanceOf(ApiException);

      expect(
        capturedLogs.filter((l) => l.level === 'ERROR' || l.level === 'WARN' || l.level === 'SUCCESS'),
      ).toHaveLength(0);

      capturedLogs.length = 0;
      userRepository.usernameExists.mockResolvedValueOnce(true);

      await expect(
        runInRequest(() =>
          service.create({
            email: 'taken2@example.com',
            password: 'Password1',
            role_id: 2,
            username: 'takenname',
          } as AdminCreateUserRequest),
        ),
      ).rejects.toBeInstanceOf(ApiException);

      expect(
        capturedLogs.filter((l) => l.level === 'ERROR' || l.level === 'WARN' || l.level === 'SUCCESS'),
      ).toHaveLength(0);
    });

    it('AC-9: logs error with masked email and no password on unexpected non-HttpException failure', async () => {
      const secretPassword = 'UnexpectedSecret1';
      const rawEmail = 'leak.check@example.com';

      userService.create.mockRejectedValueOnce(
        new Error(`Unexpected failure for ${rawEmail} during insert`),
      );

      await expect(
        runInRequest(() =>
          service.create({
            email: rawEmail,
            password: secretPassword,
            role_id: 2,
            username: 'unexpecteduser',
          } as AdminCreateUserRequest),
        ),
      ).rejects.toThrow('Unexpected failure');

      const errors = capturedLogs.filter((l) => l.level === 'ERROR');
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({
        channel: 'users',
        operation: 'admin-create-user',
        message: 'Admin user creation failed',
      });
      expect(errors[0].extraInfo).toMatchObject({
        step: 'create-user',
        actor_user_id: adminActor.id,
        role_id: 2,
        error_name: 'Error',
      });

      const serialized = JSON.stringify(capturedLogs);
      expect(serialized).not.toContain(secretPassword);
      expect(serialized).not.toContain(rawEmail);
    });
  });
});
