import { DEFAULT_DATABASE_SETTINGS } from '@repo/common-lib/constants/database';
import { DatabaseSettings } from '@repo/common-lib/types/database';
import { distMigrationsDirectory } from '../../paths';

// Database client config, allow migrations and seeds have more control over the database
let databaseCliConfig: DatabaseSettings = {
  ...DEFAULT_DATABASE_SETTINGS,
  allowTruncate: true,
  allowDrop: true,
  allowUpdateWithoutWhere: true,
  allowDeleteWithoutWhere: true,
  // An *execution* directory: `migrate` and `rollback` only ever load compiled
  // `.js`. Scaffolding uses the `source*` paths instead — see `../../paths`. The
  // default in `DEFAULT_DATABASE_SETTINGS` points at `src` and is deliberately
  // overridden here so the CLI can never run TypeScript. `seedDirectory` keeps
  // its default: seeds live in `@repo/ops`, which resolves its own paths.
  migrationsDirectory: distMigrationsDirectory,
};

const setDatabaseCliConfig = (config: DatabaseSettings) => {
  databaseCliConfig = {
    ...DEFAULT_DATABASE_SETTINGS,
    ...config,
  };
};

export { setDatabaseCliConfig, databaseCliConfig };
