import { z } from 'zod'
// llmService.ts
export type LLMMessageRole = 'system' | 'user' | 'assistant';
export type LLMUsage = {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
};
export type LLMMessageContent = string | Array<{
  type: 'text' | 'image_url';
  text?: string;
  image_url?: {
    url: string;
  };
}>;

export interface LLMMessage {
  role: LLMMessageRole;
  content: LLMMessageContent;
}

/**
 * Constrains the reply to a JSON Schema (OpenAI Structured Outputs, strict mode). In strict mode
 * every object must list ALL its properties in `required` and set `additionalProperties: false`;
 * an optional field is a union with `null`. Keep a schema stable across calls: the provider
 * caches the processed schema, and a new one costs extra latency on its first request.
 */
export interface LLMJsonSchemaFormat {
  /** a-z, A-Z, 0-9, `_` and `-`, at most 64 chars. */
  name: string;
  schema: Record<string, unknown>;
  description?: string;
}

export interface LLMCompletionRequest {
  messages: LLMMessage[];
  maxTokens?: number;
  temperature?: number;
  /** When set, `text` is JSON matching this schema — unless the model refused (see `refusal`). */
  responseFormat?: LLMJsonSchemaFormat;
}

export interface LLMCompletionResponse {
  text: string;
  /** The model declined the request. A refusal does not follow `responseFormat`; `text` is empty. */
  refusal?: string;
  /** The reply was cut short (e.g. the token limit), so `text` may be partial, invalid JSON. */
  incomplete?: boolean;
  usage?: LLMUsage
}

/** Result of `completeToJson`: the parsed `data`, or the `error` why the reply is unusable. */
export type LLMJsonResult<T> =
  | { response: LLMCompletionResponse; data: T; error?: undefined }
  | { response: LLMCompletionResponse; data?: undefined; error: Error };

export abstract class LLMService {
  /** Optional setup: load API keys, initialize clients, etc. */
  public abstract setup(): Promise<void>;

  /** Main completion method: returns AI output + optional usage info */
  public abstract complete(
    request: LLMCompletionRequest
  ): Promise<LLMCompletionResponse>;


  /**
   * Like `complete`, but the reply is a validated object. The Zod `schema` is the whole contract:
   * it is converted to the provider's JSON-schema format (so `.describe()` text tells the model
   * what each field means) and the reply is parsed and validated against the same schema.
   *
   * Never throws for a bad reply: a refusal, a truncated reply, invalid JSON or a schema mismatch
   * comes back as `error`, with the raw `response` still there so the caller can record its token
   * usage. Provider/transport errors from `complete` still throw.
   */
  public async completeToJson<S extends z.ZodType>(
    request: Omit<LLMCompletionRequest, 'responseFormat'> & {
      schema: S;
      /** Name of the format (a-z, A-Z, 0-9, `_`, `-`). Keep it stable: the provider caches the schema. */
      name?: string;
    },
  ): Promise<LLMJsonResult<z.infer<S>>> {
    const { schema, name = 'response', ...rest } = request;
    const { $schema: _ignored, ...jsonSchema } = z.toJSONSchema(schema, { io: 'output' });
    const response = await this.complete({ ...rest, responseFormat: { name, schema: jsonSchema } });

    try {
      const validated = schema.safeParse(this.parseLlmJson(response));
      if (!validated.success) {
        throw new Error(`Model reply did not match the expected schema: ${z.prettifyError(validated.error)}`);
      }
      return { response, data: validated.data };
    } catch (error) {
      return { response, error: error instanceof Error ? error : new Error(String(error)) };
    }
  }

  private parseLlmJson({ text, refusal, incomplete }: LLMCompletionResponse): Record<string, unknown> {
    if (refusal) throw new Error(`Model refused: ${refusal}`);
    if (incomplete) throw new Error('Model reply was truncated');
    let jsonText = text.trim();
    if (jsonText.startsWith('```')) {
      jsonText = jsonText.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    }
    return JSON.parse(jsonText) as Record<string, unknown>;
  }
}
