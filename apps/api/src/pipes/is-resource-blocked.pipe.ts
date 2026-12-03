import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ModelExistPipe } from './model-exist.pipe';
import { Query } from '@repo/database/facades';
import { TABLES_ENUM } from '@repo/common-lib/constants/enums';

@Injectable()
export class IsResourceBlockedPipe extends ModelExistPipe {
  async transform(value: any) {
    const _value = parseInt(value);

    const query = Query.table(this.tableName)
      .where(this.column, _value)
      .where('blocked_at', null);
    // Only media owns the deletion tombstone column; other resource tables do not.
    if (this.tableName === TABLES_ENUM.MEDIA) {
      query.where('requested_to_delete_at', 'IS', null);
    }
    const isNotBlocked = await query.exists();

    if (!isNotBlocked) {

      throw new UnauthorizedException(`This content is blocked ${this.tableName}`);
    }

    return value;
  }
}
