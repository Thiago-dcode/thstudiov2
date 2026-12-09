import { LLMService } from '../llm-service';

/**
 * A stand-in LLMService whose `complete` is the test's mock but whose `responseToObject` is the
 * real one, so AiService parses replies exactly as it does in production.
 */
export const fakeLlm = (complete: unknown): LLMService =>
  Object.assign(Object.create(LLMService.prototype), { complete }) as LLMService;
