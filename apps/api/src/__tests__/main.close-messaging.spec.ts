/**
 * Plan AC-33: the api signal handler and the dbcli thumbnail scripts close the shared message
 * producer. Booting the Nest app or running the scripts needs Redis and Postgres, so (like the
 * existing log-buffer acceptance spec does for the settle step) this reads the source order.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../../../..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

/** The body of the first `process.once(signal, ...)` handler in main.ts. */
const signalHandler = (source: string) => {
  const start = source.indexOf("for (const signal of ['SIGTERM', 'SIGINT']");
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf('process.exit(0)', start);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end + 'process.exit(0)'.length);
};

describe('AC-33: closeMessaging in the shutdown paths', () => {
  it('AC-33: the api SIGTERM/SIGINT handler runs disconnectFromRedis -> closeMessaging -> logBuffer.settle -> process.exit, inside the existing .catch', () => {
    const main = read('apps/api/src/main.ts');
    expect(main).toMatch(/import \{ closeMessaging \} from '@repo\/backend-lib\/config\/messaging'/);
    const handler = signalHandler(main);
    const order = ['disconnectFromRedis()', 'closeMessaging()', 'logBuffer.settle()', '.catch(', 'process.exit(0)'].map((token) =>
      handler.indexOf(token),
    );
    order.forEach((index) => expect(index).toBeGreaterThan(-1));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Chained with .then, so a failure falls into the one .catch and exit still runs (.finally).
    expect(handler).toMatch(/\.then\(\(\) => closeMessaging\(\)\)/);
    expect(handler).toMatch(/\.finally\(\(\) => process\.exit\(0\)$/);
  });

  it.each(['generate-user-thumbnails.ts', 'generate-media-thumbnail.ts'])(
    'AC-33: dbcli %s awaits closeMessaging() after enqueueing and before the success exit',
    (file) => {
      const source = read(`packages/database/src/lib/scripts/${file}`);
      const enqueue = source.search(/await QueueHelper\.createRegenerateMediaThumbnailJobs?\(/);
      const close = source.indexOf('await closeMessaging()');
      expect(enqueue).toBeGreaterThan(-1);
      expect(close).toBeGreaterThan(enqueue);
      const exitAfter = source.indexOf('process.exit(0)', close);
      expect(exitAfter).toBeGreaterThan(close);
      // No success exit between the enqueue and the close.
      expect(source.slice(enqueue, close)).not.toContain('process.exit(0)');
    },
  );
});
