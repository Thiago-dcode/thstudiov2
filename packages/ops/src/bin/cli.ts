#!/usr/bin/env node

import { setLogProcessService, logBuffer } from '@repo/logging/config/logging';
import { installCriticalAlertMail } from '@repo/backend-lib/utils/critical-alert-mail';
import { buildProgram } from './program';

// Seeds load compiled `.js` from `dist/src/seeds` and read their assets from `process.cwd()/src/seeds`,
// so opscli runs with cwd `packages/ops` (the pnpm script, the image's WORKDIR).

// First: every line of this process, backend-lib's own included, goes to `opscli/<date>.log`.
setLogProcessService('opscli');
installCriticalAlertMail();

// Settle, then exit: the log buffer's Redis socket would otherwise keep the CLI alive.
buildProgram().parseAsync(process.argv).then(
  () => logBuffer.settle().finally(() => process.exit(0)),
  (error: unknown) => {
    console.error(error);
    return logBuffer.settle().finally(() => process.exit(1));
  },
);
