/**
 * Plan AC-24: the docs that described fleet-wide serialisation of the thumbnail queue are
 * rewritten to the seq + per-media-lock model.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../../../..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

describe('AC-24: stale thumbnail-queue comments', () => {
  it('AC-24: queue-helper.ts no longer documents a global concurrency of 1 or FIFO order', () => {
    const source = read('packages/backend-lib/src/utils/queue-helper.ts');
    expect(source).not.toMatch(/global concurrency of 1/i);
    expect(source).not.toMatch(/FIFO/);
    // The set-video-thumbnail doc describes the new model.
    expect(source).toMatch(/seq/);
    expect(source).toMatch(/lock/i);
  });

  it('AC-24: generate-user-thumbnails.ts no longer says "one job at a time"', () => {
    const source = read('packages/database/src/lib/scripts/generate-user-thumbnails.ts');
    expect(source).not.toMatch(/one (job )?at a time/i);
  });

  it('AC-24: concurrency.ts no longer says thumbnails run one at a time across the whole fleet', () => {
    const source = read('apps/worker/src/core/queue/concurrency.ts');
    expect(source).not.toMatch(/Thumbnails run one at a time/i);
    expect(source).not.toMatch(/across the whole fleet/i);
  });
});
