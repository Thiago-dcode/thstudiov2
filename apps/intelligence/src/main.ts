import { setLogProcessService } from '@repo/logging/config/logging';
import { installCriticalAlertMail } from '@repo/backend-lib/utils/critical-alert-mail';
import { bootstrap, settleLogs } from './core/bootstrap.js';
import { errorDetails, intelligenceLogger } from './lib/logging.js';

// Before anything logs: backend-lib's own lines in this process go under `intelligence/` too.
setLogProcessService('intelligence');
installCriticalAlertMail();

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
