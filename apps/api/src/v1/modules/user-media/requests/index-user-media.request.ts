import { MAX_MEDIA_IDS_FILTER } from '@repo/common-lib/constants/limits';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsOptional,
  IsPositive,
} from 'class-validator';
import { IndexMediaRequest } from './index-media.request';

/**
 * `GET /users/:id/media` only. `ids` lives here, not on `IndexMediaRequest`, so the public
 * `GET /media` and the folder routes never accept it (the whitelist pipe drops it there).
 */
export class IndexUserMediaRequest extends IndexMediaRequest {
  /**
   * Only these media, AND-ed with the path's owner: a foreign id is simply left out.
   * Accepts `ids[]=1&ids[]=2`, `ids=1,2` or a single `ids=1`.
   */
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined || value === null) return undefined;
    // `qs` turns a bracket list past its `arrayLimit` into an index-keyed object.
    const list: unknown[] = Array.isArray(value)
      ? value
      : typeof value === 'object'
        ? Object.values(value as Record<string, unknown>)
        : String(value).split(',');
    return list
      .map((item) => (typeof item === 'string' ? item.trim() : item))
      .filter((item) => item !== '')
      .map(Number);
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_MEDIA_IDS_FILTER, {
    message: `ids can list at most ${MAX_MEDIA_IDS_FILTER} media`,
  })
  @IsInt({ each: true })
  @IsPositive({ each: true })
  ids?: number[];
}
