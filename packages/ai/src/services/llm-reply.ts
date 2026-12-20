import {
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
  RetryError,
  APICallError,
  type FinishReason,
  type GenerateTextResult,
  type FilePart,
  type LanguageModelUsage,
  type ModelMessage,
  type OutputInterface,
  type TextPart,
} from 'ai';
import { z } from 'zod';
import { logService } from '@repo/logging/config/logging';
import type { AiModel } from '../config/ai';

/**
 * What `AiSeoService` and `AiModerationService` share around their direct `generateText` calls:
 * the call options every JSON call needs (`jsonCall`), the one log line per call and the mapping of
 * a refusal, a truncated reply, bad JSON or a schema mismatch to an `error` result (`readReply`).
 * The services call the SDK themselves.
 */

export type LlmMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string | Array<{ type: 'text' | 'image_url'; text?: string; image_url?: { url: string } }>;
};

export type LlmUsage = { promptTokens?: number; completionTokens?: number; totalTokens?: number };

/** What the provider said about one call, whether or not its reply was usable. */
export interface LlmReplyMeta {
  usage?: LlmUsage;
  /** The model declined the request. */
  refusal?: string;
  /** The reply was cut short (e.g. the token limit). */
  incomplete?: boolean;
  /** The unusable reply (invalid JSON or schema mismatch), for the caller's own log line. */
  text?: string;
}

/** Result of `readReply`: the parsed `data`, or the `error` why the reply is unusable. */
export type LlmJsonResult<T> =
  | { response: LlmReplyMeta; data: T; error?: undefined }
  | { response: LlmReplyMeta; data?: undefined; error: Error };

/** One line per LLM call. Never prompts, images or reply text: model, timing, tokens, ids. */
const llmLog = logService.lib({ defaultOptions: { channel: 'ai', operation: 'llm-call' } });

/**
 * Our messages -> `generateText` input. System messages become `instructions`. Assistant and system
 * turns only accept text, so an array is flattened to a string; an image part without a URL is
 * dropped rather than sent as `null` (a 400).
 */
export const toModelMessages = (messages: LlmMessage[]): { instructions?: string; messages: ModelMessage[] } => {
  const instructions: string[] = [];
  const out: ModelMessage[] = [];

  for (const msg of messages) {
    // A prompt constant that failed to load arrives here as `undefined`: say so, instead of a
    // `flatMap` TypeError that points nowhere.
    if (msg.content == null) throw new Error(`LLM ${msg.role} message has no content`);
    const text = typeof msg.content === 'string' ? msg.content : msg.content.map((part) => part.text ?? '').join('');

    if (msg.role === 'system') {
      instructions.push(text);
    } else if (msg.role === 'assistant' || typeof msg.content === 'string') {
      out.push({ role: msg.role, content: text });
    } else {
      out.push({
        role: 'user',
        content: msg.content.flatMap((part): Array<TextPart | FilePart> => {
          if (part.type !== 'image_url') return [{ type: 'text', text: part.text ?? '' }];
          return part.image_url?.url ? [{ type: 'file', mediaType: 'image', data: new URL(part.image_url.url) }] : [];
        }),
      });
    }
  }

  return { ...(instructions.length > 0 && { instructions: instructions.join('\n\n') }), messages: out };
};

/**
 * The `generateText` options of a structured-output call: the Zod schema is the whole contract (the
 * SDK sends it as a strict JSON schema, so `.describe()` text tells the model what a field means,
 * and validates the reply against it).
 */
export function jsonCall<S extends z.ZodType>(model: AiModel, request: {
  messages: LlmMessage[];
  schema: S;
  /** Name of the format (a-z, A-Z, 0-9, `_`, `-`). Keep it stable: the provider caches the schema. */
  name?: string;
  maxTokens?: number;
}) {
  const { instructions, messages } = toModelMessages(request.messages);
  return {
    model,
    ...(instructions !== undefined && { instructions }),
    messages,
    output: Output.object({ schema: request.schema, name: request.name ?? 'response' }) as OutputInterface<z.infer<S>, unknown, never>,
    maxOutputTokens: request.maxTokens,
    // One-shot calls; nothing reads the response back from the provider later.
    // Reasoning models only: no `temperature` is ever sent. Reasoning tokens count against the output
    // limit, so effort stays low for these extraction-style calls (no reasoning summary requested).
    providerOptions: { openai: { store: false, reasoningEffort: 'low' as const, reasoningSummary: null } },
  };
}

const toUsage = (usage: LanguageModelUsage | undefined): LlmUsage | undefined => {
  if (!usage) return undefined;
  const { inputTokens, outputTokens } = usage;
  const totalTokens = usage.totalTokens ?? (inputTokens !== undefined && outputTokens !== undefined ? inputTokens + outputTokens : undefined);
  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) return undefined;
  return { promptTokens: inputTokens, completionTokens: outputTokens, totalTokens };
};

/** Why a generated reply is not usable. A mismatch names the failed paths, never the reply's values. */
const unusableReason = (error: NoObjectGeneratedError): Error => {
  const issues = (error.cause as { cause?: { issues?: z.core.$ZodIssue[] } } | undefined)?.cause?.issues;
  return issues
    ? new Error(`Model reply did not match the expected schema: ${z.prettifyError(new z.ZodError(issues))}`)
    : new Error('Model reply was not valid JSON');
};

type Answer = {
  finishReason: FinishReason | undefined;
  usage: LanguageModelUsage | undefined;
  text: string | undefined;
  requestId: string | undefined;
};

const lineFields = (model: string, startedAt: number, answer: Answer) => ({
  model,
  duration_ms: Date.now() - startedAt,
  finish_reason: answer.finishReason ?? null,
  input_tokens: answer.usage?.inputTokens ?? null,
  output_tokens: answer.usage?.outputTokens ?? null,
  refusal: false,
  request_id: answer.requestId ?? null,
});

/** A reply we cannot use: logged once, returned as `error` with the usage the provider reported. */
function unusable(model: string, startedAt: number, answer: Answer, fallback: () => Error): LlmJsonResult<never> {
  const response: LlmReplyMeta = { usage: toUsage(answer.usage) };
  const fields = lineFields(model, startedAt, answer);

  if (answer.finishReason === 'content-filter') {
    // OpenAI's refusal arrives as the reply text (finish reason `content-filter`).
    response.refusal = (answer.text ?? '').trim() || 'content filtered';
    llmLog.warn('LLM call incomplete', { ...fields, refusal: true });
    return { response, error: new Error(`Model refused: ${response.refusal}`) };
  }
  if (answer.finishReason === 'length') {
    response.incomplete = true;
    llmLog.warn('LLM call incomplete', { ...fields, incomplete_reason: 'max_output_tokens' });
    return { response, error: new Error('Model reply was truncated') };
  }
  // Invalid JSON or a schema mismatch: the call itself went through.
  llmLog.info('LLM call completed', fields);
  response.text = answer.text;
  return { response, error: fallback() };
}

/**
 * Runs a service's `generateText(jsonCall(...))` and settles it: the parsed `data`, or `error` for a
 * reply we cannot use (refusal, truncation, bad JSON, schema mismatch), with `response.usage` set
 * whenever the provider reported it. Provider and transport errors (HTTP, timeout, network) are
 * logged once and rethrown.
 */
export async function readReply<T>(
  model: AiModel,
  call: () => Promise<GenerateTextResult<any, any, OutputInterface<T, any, any>>>,
): Promise<LlmJsonResult<T>> {
  const name = model.modelId;
  const startedAt = Date.now();

  let result;
  try {
    result = await call();
  } catch (raw) {
    const error = RetryError.isInstance(raw) ? raw.lastError : raw;
    if (NoObjectGeneratedError.isInstance(error)) {
      return unusable(name, startedAt, {
        finishReason: error.finishReason,
        usage: error.usage,
        text: error.text,
        requestId: error.response?.headers?.['x-request-id'],
      }, () => unusableReason(error));
    }
    const apiError = APICallError.isInstance(error) ? error : undefined;
    llmLog.error('LLM call failed', {
      model: name,
      duration_ms: Date.now() - startedAt,
      step: 'generate',
      error_name: error instanceof Error ? error.name : typeof error,
      http_status: typeof apiError?.statusCode === 'number' ? apiError.statusCode : null,
      request_id: apiError?.responseHeaders?.['x-request-id'] ?? null,
    });
    throw error;
  }

  const answer: Answer = {
    finishReason: result.finishReason,
    usage: result.usage,
    text: result.text,
    requestId: result.response.headers?.['x-request-id'],
  };

  // A refusal or a cut-off reply is judged before the output is read: with an empty text the SDK
  // has nothing to parse and `output` would throw.
  if (answer.finishReason === 'content-filter' || answer.finishReason === 'length') {
    return unusable(name, startedAt, answer, () => new Error('Model returned no usable reply'));
  }

  let data: T;
  try {
    data = result.output;
  } catch (error) {
    if (!NoOutputGeneratedError.isInstance(error)) throw error;
    return unusable(name, startedAt, answer, () => new Error('Model returned no reply'));
  }

  llmLog.info('LLM call completed', lineFields(name, startedAt, answer));
  return { response: { usage: toUsage(result.usage) }, data };
}
