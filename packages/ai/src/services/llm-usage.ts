import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import type { LogTraceCarrier } from '@repo/messaging/utils/job-trace';
import { logService } from '@repo/logging/config/logging';
import type { EnumType } from '@repo/common-lib/constants/enums';

const usageLog = logService.lib({ defaultOptions: { channel: 'ai', operation: 'llm-usage' } });

/**
 * Records the tokens one LLM call used (skipped when the provider reported none) by enqueueing the
 * `llm-usage` job under the caller's trace. The model name is the model in use. A failed enqueue is
 * logged and rethrown, as the queue call it wraps always did.
 */
export async function emitLlmUsage(model: string, params: {
  tokens?: number;
  user_id: number;
  usage_type: EnumType<'LLM_USAGE_TYPE'>;
  matches_expected_response: boolean;
}, log: LogTraceCarrier): Promise<void> {
  if (!params.tokens) return;
  try {
    await JobDispatcher.createLlmUsageJob({
      tokens: params.tokens,
      model,
      user_id: params.user_id,
      usage_type: params.usage_type,
      matches_expected_response: params.matches_expected_response,
    }, log);
  } catch (error) {
    usageLog.error('LLM usage enqueue failed', {
      model,
      user_id: params.user_id,
      usage_type: params.usage_type,
      error_name: error instanceof Error ? error.name : typeof error,
    });
    throw error;
  }
  usageLog.info('LLM usage enqueued', {
    model,
    user_id: params.user_id,
    usage_type: params.usage_type,
    usage_total: params.tokens,
    matches_expected_response: params.matches_expected_response,
  });
}
