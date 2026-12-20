vi.mock('@repo/messaging/job-dispatcher', () => ({
  JobDispatcher: { createLlmUsageJob: vi.fn(), createMediaModerationJob: vi.fn() },
}));
vi.mock('@repo/logging/config/logging', async () => {
  const actual = await vi.importActual<any>('@repo/logging/config/logging');
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn() };
  return { ...actual, logService: { api: () => logger, worker: () => logger, dbcli: () => logger, web: () => logger, lib: () => logger } };
});

import { createOpenAI } from '@ai-sdk/openai';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { AiSeoService } from '../services/ai-seo-service';
import { AiModerationService } from '../services/ai-moderation-service';

const body = (text: string, usage = { input_tokens: 10, output_tokens: 5, total_tokens: 15 }) => ({
  id: 'resp_1', object: 'response', created_at: 1, status: 'completed', model: 'gpt-5', error: null, incomplete_details: null,
  output: [{ type: 'message', id: 'm1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }],
  usage: { ...usage, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } },
});

const setup = (text: string, modelId = 'gpt-5-test') => {
  const fetch = vi.fn(async (_u: unknown, _i?: unknown) =>
    new Response(JSON.stringify(body(text)), { status: 200, headers: { 'content-type': 'application/json' } }));
  const model = createOpenAI({ apiKey: 'sk-test', fetch: fetch as unknown as typeof globalThis.fetch })(modelId);
  const sent = () => JSON.parse((fetch.mock.calls[0]![1] as { body: string }).body);
  return { model, sent };
};

const profile = { name: 'A', surname: 'B', profession: 'Photographer', short_biography: null, biography: null, categories: [], address: null } as never;
const T = { seo_title: 't', seo_description: 'd', seo_alt: 'a' };
const entityReply = JSON.stringify({ translations: { EN: T, ES: T, PT: T } });

beforeEach(() => vi.clearAllMocks());

describe('AiSeoService / AiModerationService through the real AI SDK', () => {
  it('AC-7: AiSeoService sends low reasoning effort, store:false and no temperature', async () => {
    const { model, sent } = setup(entityReply);
    await AiSeoService.instance(model).generateUserMetadata(profile, { user_id: 3 }).catch(() => undefined);

    expect(sent().reasoning).toEqual({ effort: 'low' });
    expect(sent().store).toBe(false);
    expect(sent()).not.toHaveProperty('temperature');
  });

  it('AC-7: AiModerationService.validateReview sends low reasoning effort and no temperature', async () => {
    const { model, sent } = setup('{"is_valid": true, "not_valid_reason": ""}');
    await AiModerationService.instance(model).validateReview({ id: 1, user_id: 2, rating: 5, review: 'nice work' } as never).catch(() => undefined);

    expect(sent().reasoning).toEqual({ effort: 'low' });
    expect(sent()).not.toHaveProperty('temperature');
    expect(sent().text.format.strict).toBe(true);
  });

  it('AC-11: usage goes through JobDispatcher with the model id, the user and the caller trace', async () => {
    const { model } = setup(entityReply, 'gpt-5-usage');
    const log = { traceparent: 'abc' } as never;
    await AiSeoService.instance(model).generateUserMetadata(profile, { user_id: 3 }, log);

    expect(JobDispatcher.createLlmUsageJob).toHaveBeenCalledTimes(1);
    expect(JobDispatcher.createLlmUsageJob).toHaveBeenCalledWith(
      expect.objectContaining({ tokens: 15, model: 'gpt-5-usage', user_id: 3, usage_type: 'GENERATE_USER_METADATA' }),
      log,
    );
  });

  it('AC-11: a reply with no usage records nothing', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ ...body(entityReply), usage: undefined }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const model = createOpenAI({ apiKey: 'sk-test', fetch: fetch as unknown as typeof globalThis.fetch })('gpt-5');
    await AiSeoService.instance(model).generateUserMetadata(profile, { user_id: 3 }).catch(() => undefined);

    expect(JobDispatcher.createLlmUsageJob).not.toHaveBeenCalled();
  });

  it('AC-11: a failing usage enqueue is not swallowed silently (rethrown as before)', async () => {
    vi.mocked(JobDispatcher.createLlmUsageJob).mockRejectedValueOnce(new Error('redis down'));
    const { model } = setup(entityReply);

    await expect(AiSeoService.instance(model).generateUserMetadata(profile, { user_id: 3 })).rejects.toThrow('redis down');
  });
});
