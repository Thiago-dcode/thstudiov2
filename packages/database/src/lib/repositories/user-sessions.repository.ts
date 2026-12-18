import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { BaseRepository } from './base.repository';

/**
 * Nest-free, read-only user_sessions repository for services that only check a token.
 * Session writes live on the API's own repository.
 */
export class UserSessionsRepository extends BaseRepository {
  constructor() {
    super(TABLES_ENUM.USER_SESSIONS);
  }

  static instance() {
    return new UserSessionsRepository();
  }

  /**
   * `true` while the user's session on that device still holds exactly this token and hasn't
   * expired. Logout, a ban or a password change expire the row; a refresh replaces its token.
   */
  async hasActiveSession(session: {
    user_id: number;
    user_auth_device_id: number;
    token: string;
  }): Promise<boolean> {
    return await this.query()
      .where('user_id', '=', session.user_id)
      .where('user_auth_device_id', '=', session.user_auth_device_id)
      .where('token', '=', session.token)
      .where('expires_at', '>', new Date())
      .exists();
  }
}
