import { setLogProcessService } from '@repo/backend-lib/config/logging';
import { bootstrap, settleLogs } from './core/bootstrap.js';
import { errorDetails, intelligenceLogger } from './lib/logging.js';

// Before anything logs: backend-lib's own lines in this process go under `intelligence/` too.
setLogProcessService('intelligence');

const log = intelligenceLogger('intelligence');

process.on('uncaughtException', (error) => {
  log.critical('Uncaught exception', {
    operation: 'uncaught-exception',
    ...errorDetails(error),
  });
  console.error('[intelligence] uncaught exception:', errorDetails(error));
});

process.on('unhandledRejection', (reason) => {
  log.critical('Unhandled rejection', {
    operation: 'unhandled-rejection',
    ...errorDetails(reason),
  });
  console.error('[intelligence] unhandled rejection:', errorDetails(reason));
});

bootstrap().catch(async (error) => {
  log.critical('Bootstrap failed', {
    operation: 'bootstrap',
    ...errorDetails(error),
  });
  console.error('[intelligence] failed to start:', errorDetails(error));
  await settleLogs();
  process.exit(1);
});
