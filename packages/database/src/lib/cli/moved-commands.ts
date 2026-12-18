/**
 * dbcli commands that moved to opscli (`@repo/ops`), old name -> new name. dbcli registers each old
 * name as a hidden command that prints the new one and exits 1.
 */
export const MOVED_TO_OPSCLI: Record<string, string> = {
  'db:backup': 'db:backup',
  restore: 'db:restore',
  'db:seed': 'db:seed',
  'db:fresh': 'db:fresh',
  'make:seeder': 'db:make-seeder',
  'clean:stripe': 'stripe:clean',
  'create:stripe-customers': 'stripe:create-customers',
  'clean:s3': 's3:clean',
  'fix:image-keys': 's3:fix-image-keys',
  'seo:requeue-user': 'seo:requeue-user',
  'generate-user-thumbnails': 'media:thumbnails',
  'generate-media-thumbnail': 'media:thumbnail',
};
