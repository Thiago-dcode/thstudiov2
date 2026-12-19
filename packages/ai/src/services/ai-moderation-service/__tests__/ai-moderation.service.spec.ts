import { fakeLlm } from '../../__tests__/fake-llm';
import { AiModerationService } from '../ai-moderation.service';
vi.mock('@repo/messaging/job-dispatcher', () => ({
  JobDispatcher: { createLlmUsageJob: vi.fn(), createMediaModerationJob: vi.fn() },
}));
import { JobDispatcher } from '@repo/messaging/job-dispatcher';

vi.mock('@repo/logging/config/logging', async () => {
  const actual = (await vi.importActual<any>('@repo/logging/config/logging'));
  const logger: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn() };
  return { ...actual, logService: { api: () => logger, worker: () => logger, dbcli: () => logger, web: () => logger, lib: () => logger } };
});

describe('AiModerationService.moderateContent', () => {
  const moderate = (text: string) => {
    const complete = vi.fn().mockResolvedValue({ text, usage: undefined });
    return AiModerationService.instance(fakeLlm(complete)).moderateContent(
      'https://cdn.example.test/m.jpg',
      { user_id: 1 },
    );
  };

  beforeEach(() => vi.clearAllMocks());

  // A refusal or a reply without a numeric severity used to come back as "allowed, severity 0"
  // and the upload was published. It must fail closed, and must not record a verdict (no strike).
  it.each([
    ["a plain-text refusal", "I'm sorry, I can't help with that."],
    ['truncated JSON', '{"is_allowed": true, "sever'],
    ['a string severity', '{"is_allowed": true, "severity": "9"}'],
    ['a rejection without a severity', '{"is_allowed": false}'],
  ])('fails closed on %s', async (_label, text) => {
    await expect(moderate(text)).rejects.toThrow('no usable verdict');
    expect(JobDispatcher.createMediaModerationJob).not.toHaveBeenCalled();
  });

  it('still records a well-formed verdict', async () => {
    const result = await moderate('{"is_allowed": false, "severity": 9, "content_type": "unknown", "reason": "r"}');

    expect(result.moderation.is_allowed).toBe(false);
    expect(JobDispatcher.createMediaModerationJob).toHaveBeenCalledWith(
      expect.objectContaining({ is_allowed: false, severity: 9 }),
      {},
    );
  });
});

describe('AiModerationService structured outputs', () => {
  beforeEach(() => vi.clearAllMocks());

  /** Strict mode rejects any object that does not require every property and forbid extras. */
  const assertStrict = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const schema = node as Record<string, unknown>;
    if (schema.type === 'object') {
      expect(schema.additionalProperties).toBe(false);
      expect(schema.required).toEqual(Object.keys(schema.properties as object));
    }
    Object.values(schema).forEach(assertStrict);
  };

  it('asks for the moderation schema, and fails closed when the model refuses', async () => {
    const complete = vi.fn().mockResolvedValue({ text: '', refusal: "I can't help with that.", usage: undefined });

    await expect(
      AiModerationService.instance(fakeLlm(complete)).moderateContent('https://cdn.example.test/m.jpg', { user_id: 1 }),
    ).rejects.toThrow('no usable verdict');

    const { responseFormat } = complete.mock.calls[0][0];
    expect(responseFormat.name).toBe('content_moderation');
    assertStrict(responseFormat.schema);
    expect(JobDispatcher.createMediaModerationJob).not.toHaveBeenCalled();
  });
});
