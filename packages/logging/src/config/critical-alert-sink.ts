import type { AppBaseLogEntry } from '@repo/common-lib/types/log';
import type { LogEntryBase } from '../services/log-service/types';

/** The line a sink receives: `buildLogEntry`'s output (same shape as `LogEntry` in `config/logging.ts`). */
type CriticalLogEntry = AppBaseLogEntry & LogEntryBase;

/**
 * Delivers a `critical` line to the admins (backend-lib's `criticalAlertMail`). `@repo/logging`
 * knows nothing about mail or queues: each entrypoint installs the sink right after
 * `setLogProcessService(...)` with `installCriticalAlertMail()` from `@repo/backend-lib`.
 */
export type CriticalAlertSink = (entry: CriticalLogEntry) => Promise<void>;

/**
 * On `globalThis` under a registry symbol, so every bundle copy of this module (Next.js gives
 * each server bundle its own) sees the sink one of them installed. Writable: the last call wins.
 */
const CRITICAL_ALERT_SINK_KEY = Symbol.for('@repo/logging/criticalAlertSink');

type SinkRegistry = { [CRITICAL_ALERT_SINK_KEY]?: CriticalAlertSink };

export function setCriticalAlertSink(sink: CriticalAlertSink): void {
  (globalThis as SinkRegistry)[CRITICAL_ALERT_SINK_KEY] = sink;
}

export function getCriticalAlertSink(): CriticalAlertSink | undefined {
  return (globalThis as SinkRegistry)[CRITICAL_ALERT_SINK_KEY];
}
