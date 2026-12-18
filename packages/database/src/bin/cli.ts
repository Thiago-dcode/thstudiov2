#!/usr/bin/env ts-node

import { setLogProcessService, logBuffer } from '@repo/logging/config/logging';
import { audited } from './dbcli-audit';
import { Command } from 'commander';
import { migrate } from '../lib/scripts/migrate';
import { createMigration } from '../lib/scripts/create-migration';
import Logger from '@repo/logging/utils/console';
import { testDb } from '../lib/scripts/testDb';
import {
  applyWrites,
  getGenerators,
  introspectTables,
  loadConfig,
  readTextFile,
  runGen,
  type GenDeps,
  type GenFlags,
} from '../lib/gen';
import { Query } from '../lib/facades';
import { connectDb } from '../lib/scripts/utils';
import { killClient } from '../lib/client';
import { getConfigValue } from '@repo/common-lib/config/utils';
import { rollback } from '../lib/scripts/rollback';
import { confirmAction, promptDestructivePassword } from '../lib/cli/prompts';
import { MOVED_TO_OPSCLI } from '../lib/cli/moved-commands';
import { migrateRefresh } from '../lib/scripts/migrate-refresh';

// Migration directories are resolved in `../lib/paths`:
// scaffolding writes `.ts` to `src/**`, execution loads `.js` from `dist/src/**`.

// First: every line of this process goes to `dbcli/<date>.log`. dbcli is the one entrypoint that
// does not install the critical-alert mail: that lives in backend-lib, which the database package
// must not depend on. Nothing dbcli runs logs at `critical` (audit info/error and console output only).
setLogProcessService('dbcli');

const program = new Command();

program.name('dbcli').description('Database management CLI').version('1.0.0');
program
  .command('test')
  .description('Test the database')
  .action(() => {
    // Use positional argument or option, with positional taking precedence
    testDb();
  });

program
  .command('make:migration')
  .argument('<migrationName>', 'Migration name')
  .description('Create a new migration')
  .option('--gen-types <entity>', 'after `dbcli migrate` applies it, run gen:all for this gen.config.ts entity')
  .action((migrationName, options: { genTypes?: string }) => {
    createMigration(migrationName, { genTypes: options.genTypes });
  });

/**
 * After `migrate`: `gen:all` for the entities whose applied migrations export `gen` (local only,
 * no `--register`: the register lines are printed). The migration already succeeded, so a gen
 * problem is reported and does not fail `migrate`.
 */
async function genAfterMigrate(entities: string[]): Promise<void> {
  if (!entities.length) return;
  const env = getConfigValue('app').env.toLowerCase();
  if (env === 'production' || env === 'prod' || process.env.CI) {
    Logger.warn('gen skipped (production/CI)');
    return;
  }
  try {
    const config = await loadConfig();
    const known = entities.filter((entity) => {
      if (config.raw.entities[entity]) return true;
      Logger.warn(
        `gen: "${entity}" is not in gen.config.ts. Add it to \`entities\`, then run gen:all:\n  '${entity}': { tables: ['<table>', ...] },`,
      );
      return false;
    });
    if (known.length) await runGen({ actions: getGenerators().map((g) => g.name), entities: known, flags: {}, config }, genDeps());
  } catch (error) {
    Logger.error(`gen after migrate failed: ${error instanceof Error ? error.message : String(error)}. Fix it, then run gen:all.`);
  } finally {
    await killClient();
  }
}

program
  .command('migrate')
  .description('Migrate the database, then run gen:all for migrations that export `gen`')
  .action(audited('migrate', async () => {
    // Await it: `parseAsync(...).then(process.exit)` below ends the process as soon as the
    // action resolves, so a floating `migrate()` was killed right after "Db connected".
    const { genEntities } = await migrate({ exitProcess: false });
    // `migrate` closed its client; the gen introspection reconnects and `genAfterMigrate` closes it.
    await genAfterMigrate(genEntities);
  }));

program
  .command('rollback')
  .description('Rollback database migrations')
  .option('-s, --steps <number>', 'Number of migrations to rollback')
  .option('-a, --all', 'Rollback all migrations')
  .action(audited('rollback', async (options) => {
    const _steps = options.steps ? parseInt(options.steps) : null;
    const _all = options.all;
    const env = getConfigValue('app').env.toLowerCase();
    if (env === 'production' || env === 'prod') {
      Logger.error('❌ You cannot rollback migrations in production');
      process.exit(1);
    }
    // Check if both options are provided or neither
    if ((!_all && !_steps) || (_all && _steps)) {
      Logger.error('❌ You must specify either --steps=<number> or --all');
      process.exit(1);
    }
    if (_steps !== null && isNaN(_steps)) {
      Logger.error('❌ Steps must be a number: --steps=<number>');
      process.exit(1);
    }
    // Ask for confirmation when rolling back all migrations
    if (_all) {
      Logger.warn('⚠️  You are about to rollback ALL migrations!');
      const confirmed = await confirmAction('Are you sure?');
      if (!confirmed) {
        Logger.info('Rollback cancelled.');
        process.exit(0);
      }
    }
    await rollback(_steps);
  }));

program
  .command('migrate:refresh')
  .description(
    'Rollback all migrations, then migrate (password required; destructive)',
  )
  .action(audited('migrate:refresh', async () => {
    await promptDestructivePassword();
    Logger.warn(
      '⚠️  This will rollback ALL migrations (down), then run migrate (up). All data in migrated tables may be lost.',
    );
    const confirmed = await confirmAction('Are you sure?');
    if (!confirmed) {
      Logger.info('migrate:refresh cancelled.');
      process.exit(0);
    }
    try {
      await migrateRefresh();
      process.exit(0);
    } catch {
      process.exit(1);
    }
  }));

// `gen:*`: derived files from the migrated database + gen.config.ts. Local dev tooling: console
// output only (no audit line), and errors are thrown once to the parseAsync handler below.
type GenCommandOptions = GenFlags & { config?: string };

const genDeps = (): GenDeps => ({
  introspect: async (tables) => {
    if (!tables.length) return [];
    await connectDb();
    return introspectTables(tables, (sql, params) => Query.raw(sql, params as any[]));
  },
  read: readTextFile,
  write: applyWrites,
  log: Logger,
});

const runGenCommand = async (actions: string[], entities: string[], options: GenCommandOptions) => {
  const { config: configFile, ...flags } = options;
  const env = getConfigValue('app').env.toLowerCase();
  if ((env === 'production' || env === 'prod') && !flags.dryRun && !flags.check) {
    throw new Error('gen:* does not write files in production. Use --dry-run or --check.');
  }
  const config = await loadConfig(configFile);
  await runGen({ actions, entities, flags, config }, genDeps());
};

const withGenOptions = (command: Command) =>
  command
    .option('--config <file>', 'gen config (default: dist/gen.config.js, then gen.config.js)')
    .option('--dry-run', 'print what would be written, write nothing')
    .option('--check', 'exit 1 when a generated file is stale or missing, write nothing');

for (const generator of getGenerators()) {
  const command = program
    .command(`gen:${generator.name}`)
    .argument('<entity>', 'Entity from gen.config.ts, e.g. user-review')
    .argument('[tables...]', "Table names (default: the entity's tables in gen.config.ts)")
    .description(generator.description);
  for (const option of generator.options ?? []) command.option(option.flags, option.description);
  withGenOptions(command).action(async (entity: string, tables: string[], options: GenCommandOptions) => {
    await runGenCommand([generator.name], [entity], { ...options, tables });
  });
  if (generator.name === 'types') command.alias('make:types');
}

withGenOptions(
  program
    .command('gen:all')
    .argument('[entities...]', 'Entities from gen.config.ts (default: all)')
    .description('Run every gen action (types -> repo -> module) for the manifest entities')
    .option('--register', 'insert new modules between the gen markers in the app module'),
).action(async (entities: string[], options: GenCommandOptions) => {
  await runGenCommand(getGenerators().map((g) => g.name), entities, options);
});

// Commands that moved to opscli (`@repo/ops`): hidden, not audited, they print the new name and exit 1.
for (const [oldName, newName] of Object.entries(MOVED_TO_OPSCLI)) {
  program
    .command(oldName, { hidden: true })
    .allowUnknownOption()
    .allowExcessArguments()
    .action(() => {
      Logger.error(`"${oldName}" moved to opscli. Run: opscli ${newName}`);
      process.exit(1);
    });
}

// Settle, then exit: the log buffer's Redis socket would otherwise keep the CLI alive.
program.parseAsync(process.argv).then(
  () => logBuffer.settle().finally(() => process.exit(0)),
  (error: unknown) => {
    console.error(error);
    return logBuffer.settle().finally(() => process.exit(1));
  },
);
