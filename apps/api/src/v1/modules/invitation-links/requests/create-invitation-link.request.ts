import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsInt, IsNotEmpty, IsOptional, IsPositive, IsString, MaxLength } from 'class-validator';
import type { EnumType } from '@repo/common-lib/constants/enums';
import { IsAvailableEnum } from 'src/common/validators/is-enum.validator';
import { ModelExist } from 'src/common/validators/model-exist.validtor';
import { ModelNotExist } from 'src/common/validators/model-not-exist.validtor';

export class CreateInvitationLinkRequest {

  @IsNotEmpty()
  @IsAvailableEnum('BENEFIT_TYPE')
  @ModelExist('benefits', 'type')
  benefit_type: EnumType<'BENEFIT_TYPE'>;

  @IsOptional()
  @IsInt()
  @IsPositive()
  max_uses?: number = 1;

  @IsOptional()
  @IsInt()
  @IsPositive()
  days_to_expire?: number = 12;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsEmail()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @ModelNotExist('users', 'email', {
    message: 'Email already claimed',
  })
  // Confirmed wait-list emails are refused in AdminInvitationLinksService: the rule needs
  // "no expiry OR expiry in the future", checked per request, which this decorator can't express.
  email?: string;

  /** Internal label for the admin list. Blank is stored as no name. */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  name?: string | null;

  @IsOptional()
  @IsAvailableEnum('LANGUAGE_CODE')
  language?: EnumType<'LANGUAGE_CODE'>;
}
