import { MockLanguageModelV4 } from 'ai/test';
import type { LlmUsage } from '../llm-reply';

type RawReply = { text?: string; refusal?: string; incomplete?: boolean; usage?: LlmUsage };

/**
 * A model for `AiSeoService.instance(model)` whose reply is the test's `complete` mock. The service
 * runs the real `generateText`, so parsing, schema validation and the refusal / truncation
 * mapping behave as in production. `complete` receives what the model was asked: `messages` (our
 * shape), `responseFormat` (the JSON schema and its name), `maxTokens`.
 */
export const fakeLlm = (complete: unknown, modelId = 'test-model') =>
  new MockLanguageModelV4({
    modelId,
    supportedUrls: { 'image/*': [/^https?:\/\//, /^data:/] },
    doGenerate: async (options) => {
      const messages = options.prompt.map((m) => {
        if (m.role === 'system') return { role: m.role, content: m.content };
        const parts = (m.content as Array<{ type: string; text?: string; data?: unknown }>).map((p) =>
          p.type === 'text'
            ? { type: 'text' as const, text: p.text }
            : { type: 'image_url' as const, image_url: { url: String(p.data instanceof URL ? p.data.href : (p.data as { url?: URL })?.url ?? p.data) } },
        );
        const onlyText = parts.length === 1 && parts[0]!.type === 'text';
        return { role: m.role, content: onlyText ? (parts[0] as { text: string }).text : parts };
      });
      const format = options.responseFormat as { schema?: Record<string, unknown>; name?: string } | undefined;
      const raw = await (complete as (req: unknown) => Promise<RawReply>)({
        messages,
        responseFormat: { name: format?.name, schema: format?.schema },
        maxTokens: options.maxOutputTokens,
      });

      const total = raw.usage?.totalTokens;
      const prompt = raw.usage?.promptTokens ?? total;
      const completion = raw.usage?.completionTokens ?? (raw.usage ? 0 : undefined);
      const text = raw.refusal ?? raw.text ?? '';
      return {
        content: text ? [{ type: 'text' as const, text }] : [],
        finishReason: {
          unified: raw.refusal ? ('content-filter' as const) : raw.incomplete ? ('length' as const) : ('stop' as const),
          raw: undefined,
        },
        usage: {
          inputTokens: { total: prompt, noCache: prompt, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: completion, text: completion, reasoning: undefined },
        },
        warnings: [],
      };
    },
  });
