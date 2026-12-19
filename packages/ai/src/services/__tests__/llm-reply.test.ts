const mockLog = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
const mockFactoryCalls: { service: string | null; cfg: Record<string, unknown> }[] = vi.hoisted(() => []);

vi.mock('@repo/logging/config/logging', async () => {
  const actual = (await vi.importActual<any>('@repo/logging/config/logging'));
  // Every factory hands its service and overrides to one mock, as the real ones build one config.
  const factory = (service: string | null) => (overrides: Record<string, unknown> = {}) => {
    mockFactoryCalls.push({ service, cfg: overrides });
    return mockLog;
  };
  return {
    ...actual,
    logService: { api: factory('api'), worker: factory('worker'), dbcli: factory('dbcli'), web: factory('web'), lib: factory(null) },
  };
});

import { createOpenAI } from '@ai-sdk/openai';
import { generateText } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';
import { jsonCall, readReply, toModelMessages } from '../llm-reply';

const API_KEY = 'sk-test-SECRETKEY';
const PROMPT = 'SECRETPROMPT describe this private photo';
const IMAGE_URL = 'https://cdn.example.test/SECRETIMAGE.jpg';
const OUTPUT = { title: 'SECRETOUTPUT the model said this' };

const schema = z.object({ title: z.string().describe('The title') });
const messages = [
  { role: 'system' as const, content: 'You are a test.' },
  { role: 'user' as const, content: [{ type: 'text' as const, text: PROMPT }, { type: 'image_url' as const, image_url: { url: IMAGE_URL } }] },
];
const request = { messages, schema, name: 'test_reply', maxTokens: 100 };

/** A Responses API body: what the provider really sends back, so the real SDK mapping is exercised. */
const apiBody = (over: Record<string, unknown> = {}) => ({
  id: 'resp_1',
  object: 'response',
  created_at: 1,
  status: 'completed',
  model: 'gpt-4o',
  error: null,
  incomplete_details: null,
  output: [{ type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify(OUTPUT), annotations: [] }] }],
  usage: { input_tokens: 11, output_tokens: 22, total_tokens: 33, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } },
  ...over,
});
const messageOf = (content: unknown[], over: Record<string, unknown> = {}) =>
  apiBody({ output: [{ type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content }], ...over });

const fetchReturning = (body: unknown, status = 200) =>
  vi.fn(async (_url: unknown, _init?: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-request-id': 'req_provider_1' } }));

/** What a service does: its own `generateText` over `jsonCall`, settled by `readReply`. */
const run = (
  fetch: ReturnType<typeof fetchReturning>,
  model = 'gpt-4o',
  req: typeof request = request,
) => {
  const languageModel = createOpenAI({ apiKey: API_KEY, fetch: fetch as unknown as typeof globalThis.fetch })(model);
  return readReply(languageModel, () => generateText(jsonCall(languageModel, req)));
};

const sentBody = (fetch: ReturnType<typeof fetchReturning>) =>
  JSON.parse((fetch.mock.calls[0]![1] as { body: string }).body);

const everythingLogged = () => JSON.stringify(Object.values(mockLog).flatMap((fn) => fn.mock.calls));

beforeEach(() => {
  Object.values(mockLog).forEach((fn) => fn.mockReset());
});

describe('readReply valid reply ', () => {
  it('returns the parsed data and maps the token counts', async () => {
    const result = await run(fetchReturning(apiBody()));

    expect(result.error).toBeUndefined();
    expect(result.data).toEqual(OUTPUT);
    expect(result.response.usage).toEqual({ promptTokens: 11, completionTokens: 22, totalTokens: 33 });
  });

  it('sends store:false, the strict schema, the instructions and the output limit', async () => {
    const fetch = fetchReturning(apiBody());
    await run(fetch);

    const body = sentBody(fetch);
    expect(body.store).toBe(false);
    expect(body.model).toBe('gpt-4o');
    expect(body.max_output_tokens).toBe(100);
    expect(body.input[0]).toMatchObject({ role: expect.stringMatching(/system|developer/), content: 'You are a test.' });
    expect(body.text.format).toMatchObject({ type: 'json_schema', name: 'test_reply', strict: true });
    expect(body.text.format.schema.properties.title.description).toBe('The title');
  });
});

describe('readReply reasoning effort', () => {
  it.each(['gpt-5', 'gpt-5.2-mini', 'gpt-6', 'o3'])('%s: always low reasoning effort, never a temperature', async (model) => {
    const fetch = fetchReturning(apiBody());
    await run(fetch, model);

    const body = sentBody(fetch);
    expect(body.reasoning).toEqual({ effort: 'low' });
    expect(body).not.toHaveProperty('temperature');
  });

  it('jsonCall has no temperature option at all', () => {
    const options = jsonCall(createOpenAI({ apiKey: API_KEY })('gpt-5'), request);

    expect(options).not.toHaveProperty('temperature');
    expect(options.providerOptions.openai).toMatchObject({ store: false, reasoningEffort: 'low' });
  });
});

describe('readReply replies that cannot be used ', () => {
  const usage = { promptTokens: 11, completionTokens: 22, totalTokens: 33 };

  it('a refusal comes back as an error, with the usage', async () => {
    const fetch = fetchReturning(messageOf([{ type: 'refusal', refusal: "I can't help with that." }]));
    const result = await run(fetch);

    expect(result.data).toBeUndefined();
    expect(result.error?.message).toBe("Model refused: I can't help with that.");
    expect(result.response).toMatchObject({ refusal: "I can't help with that.", usage });
    expect(mockLog.warn).toHaveBeenCalledWith('LLM call incomplete', expect.objectContaining({ refusal: true, finish_reason: 'content-filter' }));
  });

  it('a content filter stop (incomplete_details content_filter) is a refusal too', async () => {
    const fetch = fetchReturning(messageOf([], { status: 'incomplete', incomplete_details: { reason: 'content_filter' } }));
    const result = await run(fetch);

    expect(result.error?.message).toMatch(/^Model refused/);
    expect(result.response.usage).toEqual(usage);
  });

  it('a truncated reply (max_output_tokens) comes back as an error, with the usage', async () => {
    const fetch = fetchReturning(messageOf(
      [{ type: 'output_text', text: '{"title": "cut of', annotations: [] }],
      { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } },
    ));
    const result = await run(fetch);

    expect(result.error?.message).toBe('Model reply was truncated');
    expect(result.response).toMatchObject({ incomplete: true, usage });
    expect(mockLog.warn).toHaveBeenCalledWith('LLM call incomplete', expect.objectContaining({ finish_reason: 'length', incomplete_reason: 'max_output_tokens' }));
  });

  it('a truncated reply with no text at all (reasoning ate the limit) is an error, not a throw', async () => {
    const fetch = fetchReturning(messageOf([], { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }));
    const result = await run(fetch);

    expect(result.error?.message).toBe('Model reply was truncated');
    expect(result.response.usage).toEqual(usage);
  });

  it('a completed reply with no content is an error, not a throw', async () => {
    const result = await run(fetchReturning(messageOf([])));

    expect(result.data).toBeUndefined();
    expect(result.error).toBeInstanceOf(Error);
    expect(result.response.usage).toEqual(usage);
  });

  it('invalid JSON comes back as an error with the reply text, and the usage', async () => {
    const fetch = fetchReturning(messageOf([{ type: 'output_text', text: 'not json at all', annotations: [] }]));
    const result = await run(fetch);

    expect(result.error?.message).toBe('Model reply was not valid JSON');
    expect(result.response).toMatchObject({ text: 'not json at all', usage });
  });

  it('a schema mismatch names the failed path, never the reply values', async () => {
    const fetch = fetchReturning(messageOf([{ type: 'output_text', text: JSON.stringify({ title: 42, secret: 'LEAKEDVALUE' }), annotations: [] }]));
    const result = await run(fetch);

    expect(result.error?.message).toMatch(/^Model reply did not match the expected schema:/);
    expect(result.error?.message).toContain('title');
    expect(result.error?.message).not.toContain('LEAKEDVALUE');
    expect(result.response.usage).toEqual(usage);
  });
});

describe('readReply provider errors ', () => {
  const apiError = { error: { message: 'Invalid schema SECRETBODY', type: 'invalid_request_error', code: 'bad' } };

  it('throws the provider error after one error line with status and request id', async () => {
    const fetch = fetchReturning(apiError, 400);

    await expect(run(fetch)).rejects.toMatchObject({ name: 'AI_APICallError', statusCode: 400 });
    expect(mockLog.error).toHaveBeenCalledTimes(1);
    expect(mockLog.error).toHaveBeenCalledWith('LLM call failed', expect.objectContaining({
      model: 'gpt-4o', step: 'generate', error_name: 'AI_APICallError', http_status: 400, request_id: 'req_provider_1',
    }));
    expect(mockLog.info).not.toHaveBeenCalled();
    expect(mockLog.warn).not.toHaveBeenCalled();
  });

  it('a transport failure throws too', async () => {
    const fetch = vi.fn(async () => { throw new TypeError('fetch failed'); });
    await expect(run(fetch as never)).rejects.toThrow();
    expect(mockLog.error).toHaveBeenCalledTimes(1);
  }, 20_000);
});

describe('readReply message input ', () => {
  it('fails with a clear error when a message has no content, before any provider call', async () => {
    const fetch = fetchReturning(apiBody());
    const bad = { ...request, messages: [{ role: 'system', content: undefined }, { role: 'user', content: 'hi' }] } as never;

    await expect(run(fetch, 'gpt-4o', bad)).rejects.toThrow('LLM system message has no content');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends image parts as input_image', async () => {
    const fetch = fetchReturning(apiBody());
    await run(fetch);

    const user = sentBody(fetch).input.find((item: { role?: string }) => item.role === 'user');
    expect(user.content).toEqual([
      { type: 'input_text', text: PROMPT },
      { type: 'input_image', image_url: IMAGE_URL },
    ]);
  });
});

describe('toModelMessages', () => {
  it('moves system messages to instructions and keeps string content as is', () => {
    expect(toModelMessages([
      { role: 'system', content: 'a' },
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'yo' },
    ])).toEqual({ instructions: 'a', messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo' }] });
  });

  it('turns image_url parts into image file parts and drops one without a URL', () => {
    const { messages } = toModelMessages([{
      role: 'user',
      content: [
        { type: 'text', text: 'look' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
        { type: 'image_url', image_url: { url: '' } },
        { type: 'image_url' },
      ],
    }]);

    expect(messages).toEqual([{
      role: 'user',
      content: [
        { type: 'text', text: 'look' },
        { type: 'file', mediaType: 'image', data: new URL('data:image/png;base64,AAAA') },
      ],
    }]);
  });

  it('flattens an assistant array message to text', () => {
    const { messages } = toModelMessages([{ role: 'assistant', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }]);

    expect(messages).toEqual([{ role: 'assistant', content: 'ab' }]);
  });

  it('throws a clear error when content is missing', () => {
    expect(() => toModelMessages([{ role: 'user', content: undefined } as never])).toThrow('LLM user message has no content');
  });
});

describe('readReply logging ', () => {
  it('the LLM logger is a lib logger on channel ai, operation llm-call', () => {
    expect(mockFactoryCalls).toEqual([{ service: null, cfg: { defaultOptions: { channel: 'ai', operation: 'llm-call' } } }]);
  });

  it('logs exactly one info line per successful call', async () => {
    await run(fetchReturning(apiBody()));

    expect(mockLog.info).toHaveBeenCalledTimes(1);
    expect(mockLog.warn).not.toHaveBeenCalled();
    expect(mockLog.error).not.toHaveBeenCalled();
    expect(mockLog.info).toHaveBeenCalledWith('LLM call completed', expect.objectContaining({
      model: 'gpt-4o', input_tokens: 11, output_tokens: 22, finish_reason: 'stop', refusal: false, request_id: 'req_provider_1',
      duration_ms: expect.any(Number),
    }));
  });

  it.each([
    ['success', () => fetchReturning(apiBody())],
    ['refusal', () => fetchReturning(messageOf([{ type: 'refusal', refusal: 'SECRETOUTPUT no' }]))],
    ['truncation', () => fetchReturning(messageOf([{ type: 'output_text', text: 'SECRETOUTPUT {', annotations: [] }], { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }))],
    ['invalid JSON', () => fetchReturning(messageOf([{ type: 'output_text', text: 'SECRETOUTPUT', annotations: [] }]))],
    ['provider error', () => fetchReturning({ error: { message: 'SECRETPROMPT SECRETIMAGE', type: 'x' } }, 400)],
  ])('writes one line and never the prompt, image URL, reply text or API key (%s)', async (_label, make) => {
    await run(make()).catch(() => undefined);

    const lines = Object.values(mockLog).reduce((n, fn) => n + fn.mock.calls.length, 0);
    expect(lines).toBe(1);
    const logged = everythingLogged();
    for (const secret of ['SECRETPROMPT', 'SECRETIMAGE', 'SECRETOUTPUT', 'SECRETBODY', API_KEY, 'sk-test']) {
      expect(logged).not.toContain(secret);
    }
  });
});

describe('the SDK mock model', () => {
  it('works with the SDK test model too (no HTTP)', async () => {
    const model = new MockLanguageModelV4({
      supportedUrls: { 'image/*': [/^https?:\/\//] },
      doGenerate: {
        content: [{ type: 'text', text: JSON.stringify(OUTPUT) }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 7, text: 7, reasoning: 0 },
        },
        warnings: [],
      },
    });
    const result = await readReply(model, () => generateText(jsonCall(model, request)));

    expect(result.data).toEqual(OUTPUT);
    expect(result.response.usage).toEqual({ promptTokens: 5, completionTokens: 7, totalTokens: 12 });
  });
});
