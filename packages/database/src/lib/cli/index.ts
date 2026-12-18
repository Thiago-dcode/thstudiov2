// The CLI surface `@repo/database/cli`: what dbcli and opscli (`@repo/ops`) share.
export { connectDb } from '../scripts/utils';
export { migrate, type MigrateResult } from '../scripts/migrate';
export { rollback, type MigrationScriptOptions } from '../scripts/rollback';
export { migrateRefresh } from '../scripts/migrate-refresh';
export {
  APP_SECRET_ENV,
  DESTRUCTIVE_PASSWORD_ENV,
  verifyAppSecret,
  verifyDestructivePassword,
} from '../scripts/utils/destructive-password';
export { askPassword, confirmAction, promptAppSecret, promptDestructivePassword } from './prompts';
export { MOVED_TO_OPSCLI } from './moved-commands';
