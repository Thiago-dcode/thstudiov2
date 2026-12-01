import { ABOUT_PAGE_DESCRIPTION_MAX_CHARS } from '@repo/common-lib/constants/validation';
import { MaxRichText } from 'src/common/decorators/max-rich-text.decorator';
import {
  IsNotEmpty,
  IsString,
  IsOptional,
  MaxLength,
} from 'class-validator';
import { ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS } from '@repo/common-lib/constants/rich-text';
import { IsUserAuth } from 'src/common/validators/is-user-auth.validtor';
import { ModelExist } from 'src/common/validators/model-exist.validtor';
import { ToInt } from 'src/common/decorators/to-int.decorator';
import { SanitizeRichText } from 'src/common/decorators/sanitize-rich-text.decorator';

export class CreateAboutPageRequest {
  @IsString()
  @IsOptional()
  @MaxLength(255)
  title?: string;

  @IsOptional()
  photo?: Express.Multer.File;

  @IsString()
  @IsNotEmpty()
  @SanitizeRichText(ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS)
  @MaxRichText(ABOUT_PAGE_DESCRIPTION_MAX_CHARS)
  description: string;
 
  @IsNotEmpty()
  @ToInt()
  @ModelExist('users')
  @IsUserAuth()
  user_id: number;
}
