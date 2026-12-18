import { QueueHelper } from '@repo/backend-lib/utils';
import { openAiLLMConfig } from '@repo/backend-lib/config/llm';
import type { EnumType } from '@repo/common-lib/constants/enums';
import type { LogTraceCarrier } from '@repo/messaging/utils/job-trace';

/** Records the tokens one LLM call used (skipped when the provider reported none). */
export const emitLlmUsage = async (params: {
  tokens?: number;
  user_id: number;
  usage_type: EnumType<'LLM_USAGE_TYPE'>;
  matches_expected_response: boolean;
}, log: LogTraceCarrier): Promise<void> => {
  if (!params.tokens) return;
  await QueueHelper.createLlmUsageJob({
    tokens: params.tokens,
    model: openAiLLMConfig.model,
    user_id: params.user_id,
    usage_type: params.usage_type,
    matches_expected_response: params.matches_expected_response,
  }, log);
};
