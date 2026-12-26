import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { QueryBuilder } from '@repo/database/queryBuilder';
import {
  NAME_MAX_LENGTH,
  SURNAME_MAX_LENGTH,
} from '@repo/common-lib/constants/validation';
import { AdminCreateUserRequest } from '../admin-create-user.request';

vi.mock('@repo/database/queryBuilder', () => ({
  QueryBuilder: {
    table: vi.fn(),
  },
}));

vi.mock('@repo/database/schemaBuilder', () => ({
  default: {
    tableIfExists: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('@repo/database/alterBuilder', () => ({
  default: {
    table: vi.fn(() => ({
      columnExist: vi.fn().mockResolvedValue(true),
    })),
  },
}));

describe('AdminCreateUserRequest (AC-2)', () => {
  const validPayload = () => ({
    email: '  Alice.Artist@Example.COM  ',
    password: 'Password1',
    role_id: 2,
  });

  let emailExists = false;
  let roleExists = true;

  const pipe = new ValidationPipe({
    whitelist: true,
    transform: true,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    emailExists = false;
    roleExists = true;

    vi.mocked(QueryBuilder.table).mockImplementation(((tableName: string) => {
      const chain = {
        where: vi.fn().mockReturnThis(),
        exists: vi.fn().mockImplementation(async () => {
          if (tableName === 'users') return emailExists;
          if (tableName === 'roles') return roleExists;
          return false;
        }),
      };
      return chain as never;
    }) as never);
  });

  async function transformAndValidate(raw: Record<string, unknown>) {
    return pipe.transform(raw, {
      type: 'body',
      metatype: AdminCreateUserRequest,
    }) as Promise<AdminCreateUserRequest>;
  }

  it('AC-2: accepts a valid payload, trims and lowercases email, and normalizes optional username', async () => {
    const dto = await transformAndValidate({
      ...validPayload(),
      username: '  JaneDoe99  ',
      name: 'Jane',
      surname: 'Doe',
      language: 'ES',
    });

    expect(dto.email).toBe('alice.artist@example.com');
    expect(dto.password).toBe('Password1');
    expect(dto.role_id).toBe(2);
    expect(dto.username).toBe('janedoe99');
    expect(dto.name).toBe('Jane');
    expect(dto.surname).toBe('Doe');
    expect(dto.language).toBe('ES');
  });

  it('AC-2: rejects missing, malformed, or already-existing email', async () => {
    const missing = plainToInstance(AdminCreateUserRequest, {
      password: 'Password1',
      role_id: 2,
    });
    expect((await validate(missing)).some((e) => e.property === 'email')).toBe(true);

    const malformed = plainToInstance(AdminCreateUserRequest, {
      email: 'not-an-email',
      password: 'Password1',
      role_id: 2,
    });
    expect((await validate(malformed)).some((e) => e.property === 'email')).toBe(true);

    // Duplicate email rejected by @ModelNotExist('users', 'email') -> 400
    emailExists = true;
    await expect(transformAndValidate(validPayload())).rejects.toBeInstanceOf(BadRequestException);
  });

  it('AC-2: enforces password rules (required, string, 8..20 chars, >=1 digit, no spaces)', async () => {
    const invalidPasswords: unknown[] = [
      undefined,
      '',
      'Short1', // 6 chars (< 8)
      '1234567', // 7 chars (< 8)
      'a'.repeat(20) + '1', // 21 chars (> 20)
      'NoDigitsHere', // missing digit
      'Has Space1', // contains space
      12345678, // not a string
    ];

    for (const password of invalidPasswords) {
      const dto = plainToInstance(AdminCreateUserRequest, {
        ...validPayload(),
        password,
      });
      const errors = await validate(dto);
      expect(errors.some((e) => e.property === 'password')).toBe(true);
    }

    // Boundary lengths 8 and 20 pass
    for (const password of ['abcdefg1', 'a'.repeat(19) + '1']) {
      const dto = plainToInstance(AdminCreateUserRequest, {
        ...validPayload(),
        password,
      });
      expect(await validate(dto)).toHaveLength(0);
    }
  });

  it('AC-2: enforces role_id as required int4 (1..2147483647) that exists in roles', async () => {
    const invalidRoleIds: unknown[] = [
      undefined,
      0,
      -1,
      2_147_483_648,
      1.5,
      'not-a-number',
    ];

    for (const role_id of invalidRoleIds) {
      const dto = plainToInstance(AdminCreateUserRequest, {
        ...validPayload(),
        role_id,
      });
      const errors = await validate(dto);
      expect(errors.some((e) => e.property === 'role_id')).toBe(true);
    }

    // Boundary int4 values pass when role exists
    for (const role_id of [1, 2_147_483_647]) {
      const dto = plainToInstance(AdminCreateUserRequest, {
        ...validPayload(),
        role_id,
      });
      expect(await validate(dto)).toHaveLength(0);
    }

    // Non-existent role rejected by @ModelExist('roles') -> 400
    roleExists = false;
    await expect(transformAndValidate(validPayload())).rejects.toBeInstanceOf(BadRequestException);
  });

  it('AC-2: validates optional username (3..20 chars, /^[a-z0-9]+$/)', async () => {
    // Omitted username is valid
    expect(await validate(plainToInstance(AdminCreateUserRequest, validPayload()))).toHaveLength(0);

    // Boundary lengths 3 and 20 pass
    for (const username of ['abc', 'a'.repeat(20)]) {
      const dto = plainToInstance(AdminCreateUserRequest, { ...validPayload(), username });
      expect(await validate(dto)).toHaveLength(0);
    }

    // Invalid usernames fail
    for (const username of ['ab', 'a'.repeat(21), 'jane_doe', 'jane-doe', 'jane.doe', 'jane doe']) {
      const dto = plainToInstance(AdminCreateUserRequest, { ...validPayload(), username });
      const errors = await validate(dto);
      expect(errors.some((e) => e.property === 'username')).toBe(true);
    }
  });

  it('AC-2: validates optional name, surname, and language (EN | ES | PT)', async () => {
    // Valid boundary values
    const ok = plainToInstance(AdminCreateUserRequest, {
      ...validPayload(),
      name: 'n'.repeat(NAME_MAX_LENGTH),
      surname: 's'.repeat(SURNAME_MAX_LENGTH),
      language: 'PT',
    });
    expect(await validate(ok)).toHaveLength(0);

    // Too long name
    const longName = plainToInstance(AdminCreateUserRequest, {
      ...validPayload(),
      name: 'n'.repeat(NAME_MAX_LENGTH + 1),
    });
    expect((await validate(longName)).some((e) => e.property === 'name')).toBe(true);

    // Too long surname
    const longSurname = plainToInstance(AdminCreateUserRequest, {
      ...validPayload(),
      surname: 's'.repeat(SURNAME_MAX_LENGTH + 1),
    });
    expect((await validate(longSurname)).some((e) => e.property === 'surname')).toBe(true);

    // Invalid language
    const badLang = plainToInstance(AdminCreateUserRequest, {
      ...validPayload(),
      language: 'FR',
    });
    expect((await validate(badLang)).some((e) => e.property === 'language')).toBe(true);

    // All supported languages pass
    for (const language of ['EN', 'ES', 'PT']) {
      const dto = plainToInstance(AdminCreateUserRequest, { ...validPayload(), language });
      expect(await validate(dto)).toHaveLength(0);
    }
  });

  it('AC-2: strips unknown fields like email_validated and bypass_reserved_usernames under whitelist: true', async () => {
    const dto = await transformAndValidate({
      ...validPayload(),
      email_validated: true,
      bypass_reserved_usernames: true,
      username_reset_count: 99,
      password_reset_count: 99,
      benefit_id: 5,
      invitation_link_id: 10,
      funnel_step: 99,
    });

    const raw = dto as unknown as Record<string, unknown>;
    expect(raw.email_validated).toBeUndefined();
    expect(raw.bypass_reserved_usernames).toBeUndefined();
    expect(raw.username_reset_count).toBeUndefined();
    expect(raw.password_reset_count).toBeUndefined();
    expect(raw.benefit_id).toBeUndefined();
    expect(raw.invitation_link_id).toBeUndefined();
    expect(raw.funnel_step).toBeUndefined();
  });
});
