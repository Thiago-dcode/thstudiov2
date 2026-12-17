import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { ENUMS, type EnumType } from '@repo/common-lib/constants/enums';
import {
  NAME_MAX_LENGTH,
  SURNAME_MAX_LENGTH,
} from '@repo/common-lib/constants/validation';
import { AdminCreateUserInput } from '@repo/common-lib/types/user';
import { normalizeUsername } from '@repo/common-lib/utils/username';
import { ModelExist } from 'src/common/validators/model-exist.validtor';
import { ModelNotExist } from 'src/common/validators/model-not-exist.validtor';

const PG_INT_MAX = 2_147_483_647;

export class AdminCreateUserRequest implements AdminCreateUserInput {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @IsNotEmpty()
  @ModelNotExist('users', 'email')
  email: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(8)
  @MaxLength(20)
  @Matches(/\d/, { message: 'password must contain at least one number' })
  @Matches(/^\S+$/, { message: 'password cannot contain spaces' })
  password: string;

  @IsInt()
  @Min(1)
  @Max(PG_INT_MAX)
  @ModelExist('roles')
  role_id: number;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? normalizeUsername(value) : value,
  )
  @IsString()
  @MinLength(3)
  @MaxLength(20)
  @Matches(/^[a-z0-9]+$/, {
    message: 'username must be alphanumeric with no spaces',
  })
  username?: string;

  @IsOptional()
  @IsString()
  @MaxLength(NAME_MAX_LENGTH)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(SURNAME_MAX_LENGTH)
  surname?: string;

  @IsOptional()
  @IsIn(ENUMS.LANGUAGE_CODE)
  language?: EnumType<'LANGUAGE_CODE'>;
}
