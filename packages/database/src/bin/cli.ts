#!/usr/bin/env ts-node

import { setLogProcessService, logBuffer } from '@repo/logging/config/logging';
import { installCriticalAlertMail } from '@repo/backend-lib/utils/critical-alert-mail';
import { audited } from './dbcli-audit';
import { Command } from 'commander';
import { migrate } from '../lib/scripts/migrate';
import { createMigration } from '../lib/scripts/create-migration';
import { seed } from '../lib/scripts/seed';
import Logger from '@repo/backend-lib/utils/console';
import { testDb } from '../lib/scripts/testDb';
import { createSeeder } from '../lib/scripts/create-seed';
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
import * as readline from 'readline';
import { getConfigValue } from '@repo/common-lib/config/utils';
import { rollback } from '../lib/scripts/rollback';
import { cleanStripe } from '../lib/scripts/clean-stripe';
import { cleanS3 } from '../lib/scripts/clean-s3';
import { createStripeCustomers } from '../lib/scripts/create-stripe-customers';
import { fixImageKeys } from '../lib/scripts/fix-image-keys';
import { requeueUserSeo } from '../lib/scripts/requeue-user-seo';
import { generateUserThumbnails } from '../lib/scripts/generate-user-thumbnails';
import { generateMediaThumbnail } from '../lib/scripts/generate-media-thumbnail';
import { resolveRestoreDate, restoreDatabase } from '../lib/scripts/restore';
import { backupDatabase } from '../lib/scripts/backup';
import {
  APP_SECRET_ENV,
  DESTRUCTIVE_PASSWORD_ENV,
  verifyAppSecret,
  verifyDestructivePassword,
} from '../lib/scripts/utils/destructive-password';

// Migration/seed directories are resolved in `@repo/backend-lib/utils/paths`:
// scaffolding writes `.ts` to `src/**`, execution loads `.js` from `dist/src/**`.

// First: every line of this process, backend-lib's own included, goes to `dbcli/<date>.log`.
setLogProcessService('dbcli');
installCriticalAlertMail();

const program = new Command();

/** Requires the user to type the exact word "continue" — no accidental yes/y/enter. */
async function confirmAction(message: string): Promise<boolean> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(`${message} Type "continue" to proceed: `, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase() === 'continue');
    });
  });
}

/** Prompt for a password without echoing characters to the terminal. */
async function askPassword(message: string): Promise<string> {
  if (!process.stdin.isTTY) {
    Logger.error(
      '❌ No interactive TTY — cannot prompt for password. Re-run via dbcli-dev.sh / dbcli-prod.sh from a real terminal (those scripts allocate -it).',
    );
    process.exit(1);
  }

  return new Promise((resolve) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(`${message}: `);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let password = '';
    let inBracketedPaste = false;

    const finish = () => {
      stdin.setRawMode(false);
      stdin.removeListener('data', onData);
      stdin.pause();
      stdout.write('\n');
      resolve(password);
    };

    const onData = (chunk: string) => {
      // Pastes often arrive as one multi-char chunk (sometimes wrapped in
      // bracketed-paste markers). Walk byte-by-byte so typing and paste both work.
      for (let i = 0; i < chunk.length; i++) {
        if (chunk.startsWith('\u001b[200~', i)) {
          inBracketedPaste = true;
          i += 5; // loop +1 → skip full "\x1b[200~"
          continue;
        }
        if (chunk.startsWith('\u001b[201~', i)) {
          inBracketedPaste = false;
          i += 5;
          continue;
        }

        const char = chunk[i]!;
        switch (char) {
          case '\n':
          case '\r':
          case '\u0004':
            finish();
            return;
          case '\u0003':
            stdin.setRawMode(false);
            stdin.removeListener('data', onData);
            stdout.write('\n');
            process.exit(1);
            break;
          case '\u007f':
          case '\b':
            if (password.length > 0) {
              password = password.slice(0, -1);
              stdout.write('\b \b');
            }
            break;
          default:
            // Drop other escape sequences (arrows, etc.) outside of a paste.
            if (!inBracketedPaste && char === '\u001b') {
              while (i + 1 < chunk.length) {
                i += 1;
                const next = chunk[i]!;
                if ((next >= 'A' && next <= 'Z') || (next >= 'a' && next <= 'z') || next === '~') {
                  break;
                }
              }
              break;
            }
            if (char < ' ' && char !== '\t') {
              break;
            }
            password += char;
            stdout.write('*');
            break;
        }
      }
    };
    stdin.on('data', onData);
  });
}

/**
 * Prompts for the destructive-action password and validates it, returning the
 * plaintext so it can be forwarded to sub-scripts (clean:s3, clean:stripe), which
 * re-validate it themselves rather than trusting the CLI's check.
 */
async function promptDestructivePassword(): Promise<string> {
  if (!process.env[DESTRUCTIVE_PASSWORD_ENV]) {
    Logger.error(
      `❌ ${DESTRUCTIVE_PASSWORD_ENV} is not set. Refusing destructive CLI command.`,
    );
    process.exit(1);
  }

  const password = await askPassword('Enter migrate:refresh password');
  if (!password) {
    Logger.error('❌ No password entered');
    process.exit(1);
  }
  if (!verifyDestructivePassword(password)) {
    Logger.error('❌ Invalid password');
    process.exit(1);
  }
  return password;
}

/** Prompts for the `APP_SECRET` password and validates it, returning the plaintext for the script to re-check. */
async function promptAppSecret(): Promise<string> {
  if (!process.env[APP_SECRET_ENV]) {
    Logger.error(`❌ ${APP_SECRET_ENV} is not set. Refusing restore.`);
    process.exit(1);
  }

  const password = await askPassword(`Enter ${APP_SECRET_ENV} password`);
  if (!password || !verifyAppSecret(password)) {
    Logger.error('❌ Invalid password');
    process.exit(1);
  }
  return password;
}

async function migrateRefreshCore(): Promise<void> {
  await rollback(null, { exitProcess: false });
  await migrate({ exitProcess: false });
}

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
      await migrateRefreshCore();
      process.exit(0);
    } catch {
      process.exit(1);
    }
  }));

program
  .command('db:fresh')
  .description(
    'migrate:refresh, clean:s3, clean:stripe, then db:seed (main). Password required; destructive.',
  )
  .action(audited('db:fresh', async () => {
    const password = await promptDestructivePassword();
    Logger.warn(
      '⚠️  This will rollback ALL migrations, migrate, empty the S3 bucket, delete Stripe customers/subscriptions (test mode), then run the main seed.',
    );
    const confirmed = await confirmAction('Are you sure?');
    if (!confirmed) {
      Logger.info('db:fresh cancelled.');
      process.exit(0);
    }
    try {
      await migrateRefreshCore();
      await cleanS3({ exitProcess: false, password });
      await cleanStripe({ exitProcess: false, password });
      await seed('main', { exitProcess: false });
      process.exit(0);
    } catch {
      process.exit(1);
    }
  }));

program
  .command('db:backup')
  .description('Run the database backup to S3 now, via the worker, and wait for the result')
  .action(audited('db:backup', async () => {
    await backupDatabase();
  }));

program
  .command('restore')
  .argument('<date>', "Backup date, YYYY-MM-DD, or 'latest' for the most recent backup")
  .description('Restore the S3 database backup of a given day with pg_restore (APP_SECRET password required; destructive). Needs pg_restore: dbcli-*.sh run it in the worker container')
  .option('--allow-production', 'allow restoring onto the production database')
  .action(audited('restore', async (date: string, options: { allowProduction?: boolean }) => {
    const password = await promptAppSecret();
    const backupDate = await resolveRestoreDate(date);
    Logger.warn(`⚠️  This will REPLACE the data in the current database with the backup from ${backupDate}.`);
    const confirmed = await confirmAction('Are you sure?');
    if (!confirmed) {
      Logger.info('Restore cancelled.');
      process.exit(0);
    }
    await restoreDatabase({ date: backupDate, password, allowProduction: Boolean(options.allowProduction) });
  }, ['date']));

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

program
  .command('make:seeder')
  .argument('<seedName>', 'Seed name')
  .description('Create a new seeder')
  .action((seedName) => {
    createSeeder(seedName);
  });
program
  .command('db:seed')
  .option('-n, --name <string>', 'Name to seed')
  .action(audited('db:seed', async (options) => {
    await seed(options.name);
  }));
program
  .command('clean:stripe')
  .description('Delete all Stripe customers and subscriptions (password required; destructive)')
  .action(audited('clean:stripe', async () => {
    const password = await promptDestructivePassword();
    Logger.warn('⚠️  This will delete ALL Stripe customers and subscriptions!');
    const confirmed = await confirmAction('Are you sure?');
    if (!confirmed) {
      Logger.info('Stripe cleanup cancelled.');
      process.exit(0);
    }
    await cleanStripe({ password });
  }));

program
  .command('clean:s3')
  .description('Empty the S3 bucket (password required; destructive)')
  .action(audited('clean:s3', async () => {
    const password = await promptDestructivePassword();
    Logger.warn('⚠️  This will delete ALL objects in the S3 bucket!');
    const confirmed = await confirmAction('Are you sure?');
    if (!confirmed) {
      Logger.info('S3 cleanup cancelled.');
      process.exit(0);
    }
    await cleanS3({ password });
  }));

program
  .command('create:stripe-customers')
  .description('Create Stripe customers for active users who do not have one')
  .action(audited('create:stripe-customers', async () => {
    await createStripeCustomers();
  }));

program
  .command('fix:image-keys')
  .description(
    'Copy extensionless avatar/banner/about images to .webp keys under their owner and update the rows (dry run unless --apply)',
  )
  .option('--apply', 'write the copies and update the database')
  .option('--delete-old', 'delete the pre-fix originals (run a day after --apply)')
  .action(audited('fix:image-keys', async (options: { apply?: boolean; deleteOld?: boolean }) => {
    await fixImageKeys({ apply: Boolean(options.apply), deleteOld: Boolean(options.deleteOld) });
  }));

program
  .command('seo:requeue-user <username>')
  .description("Regenerate one artist's AI SEO on the next nightly run (bypasses the throttle)")
  .action(audited('seo:requeue-user', async (username: string) => {
    await requeueUserSeo(username);
  }, ['username']));

const parsePositiveId = (flag: string, raw: string): number => {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    Logger.error(`❌ ${flag} must be a positive integer id, got "${raw}".`);
    process.exit(1);
  }
  return id;
};

program
  .command('generate-user-thumbnails')
  .description(
    'Queue thumbnail regeneration via the worker for every image/GIF of one user (videos skipped)',
  )
  .requiredOption('--user <id>', 'numeric user id')
  .option('--dry-run', 'list the media that would be queued without queueing anything')
  .action(audited('generate-user-thumbnails', async (options: { user: string; dryRun?: boolean }) => {
    await generateUserThumbnails({
      userId: parsePositiveId('--user', options.user),
      dryRun: Boolean(options.dryRun),
    });
  }));

program
  .command('generate-media-thumbnail')
  .description('Queue thumbnail regeneration via the worker for a single image/GIF')
  .requiredOption('--media-id <id>', 'numeric media id')
  .option('--dry-run', 'report what would be queued without queueing anything')
  .action(audited('generate-media-thumbnail', async (options: { mediaId: string; dryRun?: boolean }) => {
    await generateMediaThumbnail({
      mediaId: parsePositiveId('--media-id', options.mediaId),
      dryRun: Boolean(options.dryRun),
    });
  }));

// Settle, then exit: the log buffer's Redis socket would otherwise keep the CLI alive.
program.parseAsync(process.argv).then(
  () => logBuffer.settle().finally(() => process.exit(0)),
  (error: unknown) => {
    console.error(error);
    return logBuffer.settle().finally(() => process.exit(1));
  },
);
