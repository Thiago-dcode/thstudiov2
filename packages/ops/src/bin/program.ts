import { Command } from 'commander';
import Logger from '@repo/logging/utils/console';
import {
  confirmAction,
  migrateRefresh,
  promptAppSecret,
  promptDestructivePassword,
} from '@repo/database/cli';
import { audited } from './opscli-audit';
import { seed } from '../lib/scripts/seed';
import { createSeeder } from '../lib/scripts/create-seed';
import { cleanStripe } from '../lib/scripts/clean-stripe';
import { cleanS3 } from '../lib/scripts/clean-s3';
import { createStripeCustomers } from '../lib/scripts/create-stripe-customers';
import { fixImageKeys } from '../lib/scripts/fix-image-keys';
import { requeueUserSeo } from '../lib/scripts/requeue-user-seo';
import { generateUserThumbnails } from '../lib/scripts/generate-user-thumbnails';
import { generateMediaThumbnail } from '../lib/scripts/generate-media-thumbnail';
import { resolveRestoreDate, restoreDatabase } from '../lib/scripts/restore';
import { backupDatabase } from '../lib/scripts/backup';

const parsePositiveId = (flag: string, raw: string): number => {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    Logger.error(`❌ ${flag} must be a positive integer id, got "${raw}".`);
    process.exit(1);
  }
  return id;
};

/**
 * The opscli commands. Split from `cli.ts` (which parses and exits) so a test can inspect them
 * without running the process tail. Each action is the one dbcli ran under its old name
 * (`MOVED_TO_OPSCLI` in `@repo/database/cli`).
 */
export function buildProgram(): Command {
  const program = new Command();

  program.name('opscli').description('Operations CLI (backups, Stripe, S3, media, seeds)').version('1.0.0');

  program
    .command('db:backup')
    .description('Run the database backup to S3 now, via the worker, and wait for the result')
    .action(audited('db:backup', async () => {
      await backupDatabase();
    }));

  program
    .command('db:restore')
    .argument('<date>', "Backup date, YYYY-MM-DD, or 'latest' for the most recent backup")
    .description('Restore the S3 database backup of a given day with pg_restore (APP_SECRET password required; destructive). Needs pg_restore: opscli-prod.sh runs it in the ops image')
    .option('--allow-production', 'allow restoring onto the production database')
    .action(audited('db:restore', async (date: string, options: { allowProduction?: boolean }) => {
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

  program
    .command('db:seed')
    .option('-n, --name <string>', 'Name to seed')
    .action(audited('db:seed', async (options) => {
      await seed(options.name);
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
        await migrateRefresh();
        await cleanS3({ exitProcess: false, password });
        await cleanStripe({ exitProcess: false, password });
        await seed('main', { exitProcess: false });
        process.exit(0);
      } catch {
        process.exit(1);
      }
    }));

  program
    .command('db:make-seeder')
    .argument('<seedName>', 'Seed name')
    .description('Create a new seeder')
    .action((seedName) => {
      createSeeder(seedName);
    });

  program
    .command('stripe:clean')
    .description('Delete all Stripe customers and subscriptions (password required; destructive)')
    .action(audited('stripe:clean', async () => {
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
    .command('stripe:create-customers')
    .description('Create Stripe customers for active users who do not have one')
    .action(audited('stripe:create-customers', async () => {
      await createStripeCustomers();
    }));

  program
    .command('s3:clean')
    .description('Empty the S3 bucket (password required; destructive)')
    .action(audited('s3:clean', async () => {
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
    .command('s3:fix-image-keys')
    .description(
      'Copy extensionless avatar/banner/about images to .webp keys under their owner and update the rows (dry run unless --apply)',
    )
    .option('--apply', 'write the copies and update the database')
    .option('--delete-old', 'delete the pre-fix originals (run a day after --apply)')
    .action(audited('s3:fix-image-keys', async (options: { apply?: boolean; deleteOld?: boolean }) => {
      await fixImageKeys({ apply: Boolean(options.apply), deleteOld: Boolean(options.deleteOld) });
    }));

  program
    .command('seo:requeue-user <username>')
    .description("Regenerate one artist's AI SEO on the next nightly run (bypasses the throttle)")
    .action(audited('seo:requeue-user', async (username: string) => {
      await requeueUserSeo(username);
    }, ['username']));

  program
    .command('media:thumbnails')
    .description(
      'Queue thumbnail regeneration via the worker for every image/GIF of one user (videos skipped)',
    )
    .requiredOption('--user <id>', 'numeric user id')
    .option('--dry-run', 'list the media that would be queued without queueing anything')
    .action(audited('media:thumbnails', async (options: { user: string; dryRun?: boolean }) => {
      await generateUserThumbnails({
        userId: parsePositiveId('--user', options.user),
        dryRun: Boolean(options.dryRun),
      });
    }));

  program
    .command('media:thumbnail')
    .description('Queue thumbnail regeneration via the worker for a single image/GIF')
    .requiredOption('--media-id <id>', 'numeric media id')
    .option('--dry-run', 'report what would be queued without queueing anything')
    .action(audited('media:thumbnail', async (options: { mediaId: string; dryRun?: boolean }) => {
      await generateMediaThumbnail({
        mediaId: parsePositiveId('--media-id', options.mediaId),
        dryRun: Boolean(options.dryRun),
      });
    }));

  return program;
}
