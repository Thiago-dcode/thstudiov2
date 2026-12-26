import fs from 'node:fs';
import path from 'node:path';
import * as queues from '@repo/messaging/queues';

/**
 * The api consumes exactly these 21 queues, under the names already in Redis (blue/green replicas
 * interoperate). Read from the sources: each consumer declares `readonly queue = <handle>`.
 */
const SRC = path.resolve(__dirname, '../../..');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [full] : [];
  });

const EXPECTED = [
  'account-deletion',
  'ai',
  'ai-media',
  'complete-account-invitation',
  'edge-cache',
  'editor-assets',
  'email-preferences',
  'location',
  'mail',
  'media-folder-update',
  'media-update',
  'plan-subscriptions',
  'profile-status',
  'storage-requests',
  'stripe-webhooks',
  'user-contacts',
  'user-folders',
  'user-metrics',
  'user-notifications',
  'user-reviews',
  'wait-list',
];

describe('consumed queues', () => {
  it('the api consumers cover exactly the 21 expected queue names, each once', () => {
    const names: string[] = [];
    for (const file of walk(SRC)) {
      const source = fs.readFileSync(file, 'utf8');
      if (!/extends QueueConsumer</.test(source)) continue;
      for (const match of source.matchAll(/readonly queue = (\w+);/g)) {
        const handle = (queues as unknown as Record<string, { name: string }>)[match[1]!];
        expect(handle, `${path.relative(SRC, file)} uses unknown handle ${match[1]}`).toBeDefined();
        names.push(handle!.name);
      }
    }
    expect(names.sort()).toEqual([...EXPECTED].sort());
  });
});
