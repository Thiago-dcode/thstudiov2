import { logBuffer, type LogEntry } from '@repo/backend-lib/config/logging';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';
import { getAiModel } from '../../config/ai.config.js';
import { translate } from '../translation.service.js';

vi.mock('../../config/ai.config.js', () => ({ getAiModel: vi.fn() }));

const schema = z.object({
  title: z.string(),
  description: z.string().nullable(),
});
const content = { title: 'Mar en calma', description: null };
const EN = { title: 'Calm sea', description: null };
const PT = { title: 'Mar calmo', description: null };

let lines: LogEntry[];

/** Makes the model reply with `reply` and returns it, to inspect what it was asked. */
function modelReplies(reply: unknown) {
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: 'text', text: JSON.stringify(reply) }],
      finishReason: { unified: 'stop', raw: undefined },
      usage: {
        inputTokens: {
          total: 10,
          noCache: 10,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: { total: 20, text: 20, reasoning: undefined },
      },
      warnings: [],
    }),
  });
  vi.mocked(getAiModel).mockReturnValue(model);
  return model;
}

describe('translate', () => {
  beforeEach(() => {
    lines = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_context, entry) => {
      lines.push(entry);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('returns one translation per language, from a single call', async () => {
    const model = modelReplies({ EN, PT });

    const result = await translate({
      schema,
      content,
      languages: ['EN', 'PT', 'EN'],
    });

    expect(result).toEqual({ EN, PT });
    expectTypeOf(result).toEqualTypeOf<{
      EN: z.infer<typeof schema>;
      PT: z.infer<typeof schema>;
    }>();
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it('asks for exactly the requested languages, with the content, unstored', async () => {
    const model = modelReplies({ EN, PT });

    await translate({ schema, content, languages: ['EN', 'PT'] });

    const call = model.doGenerateCalls[0]!;
    expect(call.responseFormat).toMatchObject({
      type: 'json',
      schema: { required: ['EN', 'PT'] },
    });
    expect(JSON.stringify(call.prompt)).toContain('Mar en calma');
    expect(call.providerOptions).toEqual({ openai: { store: false } });
  });

  it('does not call the model when no language is requested', async () => {
    const model = modelReplies({});

    expect(await translate({ schema, content, languages: [] })).toEqual({});
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  it.each([
    ['a missing language', { EN }],
    ['a wrong field', { EN, PT: { title: 1, description: null } }],
  ])('throws when the reply has %s', async (_case, reply) => {
    modelReplies(reply);

    await expect(
      translate({ schema, content, languages: ['EN', 'PT'] }),
    ).rejects.toThrow();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'ERROR',
      channel: 'ai',
      operation: 'translate',
    });
  });

  it('logs the tokens used, never the text', async () => {
    modelReplies({ EN });

    await translate({ schema, content, languages: ['EN'] });

    expect(lines[0]).toMatchObject({
      message: 'Translation completed',
      extraInfo: { languages: ['EN'], usage_input: 10, usage_output: 20 },
    });
    expect(JSON.stringify(lines)).not.toMatch(/Mar en calma|Calm sea/);
  });
});
