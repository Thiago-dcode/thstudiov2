import { AsyncLocalStorage } from 'node:async_hooks';
import { logService } from '@repo/backend-lib/config/logging';
import { maskEmailAddresses } from '@repo/backend-lib/services/log-service';
import type {
  IntelligenceLogContext,
  LogChannel,
} from '@repo/common-lib/types/log';

type LogTrace = { traceId: string; context: () => IntelligenceLogContext };

const traceStore = new AsyncLocalStorage<LogTrace>();

/** Runs `fn` so that every line logged inside it carries this trace id and request context. */
export const withLogTrace = <T>(trace: LogTrace, fn: () => T): T =>
  traceStore.run(trace, fn);

export type IntelligenceLogger = ReturnType<typeof logService.intelligence>;

/**
 * The only place this app builds a logger. The trace id and request are read per line, so a logger
 * built once at module level is safe to share between requests.
 */
export function intelligenceLogger(
  channel: LogChannel,
  { operation }: { operation?: string } = {},
): IntelligenceLogger {
  return logService.intelligence({
    id: () => traceStore.getStore()?.traceId ?? null,
    globalContext: () => traceStore.getStore()?.context(),
    defaultOptions: operation ? { channel, operation } : { channel },
  });
}

/**
 * The log details of an error, with email addresses masked. `code` matters: a refused connection
 * often has an empty message. Print this, never the error itself: an invalid-URL error carries the
 * whole URL, password included, as an extra property.
 */
export function errorDetails(error: unknown) {
  if (!(error instanceof Error)) {
    return { error_message: maskEmailAddresses(String(error)) };
  }
  return {
    error_name: error.name,
    error_code: (error as NodeJS.ErrnoException).code,
    error_message: maskEmailAddresses(error.message),
    stack: error.stack && maskEmailAddresses(error.stack),
  };
}
