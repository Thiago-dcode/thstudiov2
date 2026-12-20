import { fakeLlm } from '../../__tests__/fake-llm';

const createLlmUsageJob = vi.hoisted(() => vi.fn());
type LoggedCall = { config: Record<string, unknown>; level: string; args: unknown[] };
const loggedCalls: LoggedCall[] = vi.hoisted(() => []);
const mockLibConfigs: Record<string, unknown>[] = vi.hoisted(() => []);

vi.mock('@repo/logging/config/logging', async () => ({
  ...(await vi.importActual<any>('@repo/logging/config/logging')),
  logService: {
    lib: (overrides: Record<string, unknown>) => {
      mockLibConfigs.push(overrides);
      const record =
        (level: string) =>
        (...args: unknown[]) => {
          loggedCalls.push({ config: overrides, level, args });
        };
      return {
        info: record('info'),
        warn: record('warn'),
        error: record('error'),
        critical: record('critical'),
      };
    },
  },
}));

vi.mock('@repo/messaging/job-dispatcher', () => ({
  JobDispatcher: {
    createLlmUsageJob: (...args: unknown[]) => createLlmUsageJob(...args),
    createMediaModerationJob: vi.fn(),
  },
}));

import { AiSeoService } from '../ai-seo.service';

const SIGNED_IMAGE_URL =
  'https://cdn.example.com/users/u-1/journals/my-slug/assets/img-abc.webp?X-Amz-Signature=SECRET_TOKEN_123';
const LOG = { service: 'api', id: 'TRACE-ALT-1' };
const USAGE = { promptTokens: 80, completionTokens: 40, totalTokens: 120 };

const assertStrictSchema = (node: unknown): void => {
  if (!node || typeof node !== 'object') return;
  const schema = node as Record<string, unknown>;
  if (schema.type === 'object') {
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(Object.keys(schema.properties as object));
  }
  Object.values(schema).forEach(assertStrictSchema);
};

const allLogPayloads = () => loggedCalls.map((c) => JSON.stringify(c.args)).join('\n');

const altTextLogs = (level?: string) =>
  loggedCalls.filter(
    (c) =>
      (c.config.defaultOptions as Record<string, unknown> | undefined)?.channel === 'ai' &&
      (c.config.defaultOptions as Record<string, unknown> | undefined)?.operation ===
        'generate-image-alt-text' &&
      (level ? c.level === level : true),
  );

describe('AiSeoService.generateImageAltText (AC-3, AC-9)', () => {
  beforeEach(() => {
    mockLibConfigs.length = 0;
    loggedCalls.length = 0;
    createLlmUsageJob.mockReset().mockResolvedValue(undefined);
  });

  it('AC-3: makes one vision structured-output call and returns translations for the requested languages', async () => {
    const complete = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        translations: {
          EN: 'A ceramic vase on a wooden table in morning light',
          ES: 'Un jarrón de cerámica sobre una mesa de madera con luz de mañana',
          PT: 'Um vaso de cerâmica sobre uma mesa de madeira sob a luz da manhã',
        },
      }),
      usage: USAGE,
    });
    const service = AiSeoService.instance(fakeLlm(complete));

    const result = await service.generateImageAltText(
      SIGNED_IMAGE_URL,
      ['EN', 'ES', 'PT'],
      { editor_asset_id: 42, user_id: 7 },
      LOG,
    );

    expect(complete).toHaveBeenCalledTimes(1);
    const callArg = complete.mock.calls[0][0];
    expect(callArg.responseFormat).toBeDefined();
    expect(callArg.responseFormat.schema).toBeDefined();
    assertStrictSchema(callArg.responseFormat.schema);
    expect(Object.keys(callArg.responseFormat.schema.properties.translations.properties)).toEqual([
      'EN',
      'ES',
      'PT',
    ]);

    // Vision message includes the image URL
    const userMsg = callArg.messages.find((m: { role: string }) => m.role === 'user');
    const serializedUser = JSON.stringify(userMsg);
    expect(serializedUser).toContain(SIGNED_IMAGE_URL);

    expect(result.translations).toEqual([
      { lang: 'EN', alt_text: 'A ceramic vase on a wooden table in morning light' },
      { lang: 'ES', alt_text: 'Un jarrón de cerámica sobre una mesa de madera con luz de mañana' },
      { lang: 'PT', alt_text: 'Um vaso de cerâmica sobre uma mesa de madeira sob a luz da manhã' },
    ]);
    expect(result.usage).toEqual(USAGE);
  });

  it('AC-3: sanitizes whitespace and truncates each alt_text to <= 125 characters', async () => {
    const longAlt = `  ${'A very descriptive sentence about a minimalist sculpture in a sunlit gallery '.repeat(3)}  `;
    const complete = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        translations: {
          EN: longAlt,
          ES: '  Línea uno\n\nLínea dos   con espacios  ',
        },
      }),
      usage: USAGE,
    });
    const service = AiSeoService.instance(fakeLlm(complete));

    const result = await service.generateImageAltText(SIGNED_IMAGE_URL, ['EN', 'ES']);

    const en = result.translations.find((t) => t.lang === 'EN')!;
    const es = result.translations.find((t) => t.lang === 'ES')!;
    expect(en.alt_text.length).toBeLessThanOrEqual(125);
    expect(en.alt_text.length).toBeGreaterThan(0);
    expect(es.alt_text).toBe('Línea uno Línea dos con espacios');
  });

  it('AC-3: falls back to EN when a requested language is empty and EN is requested and valid', async () => {
    const complete = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        translations: {
          EN: 'Charcoal portrait study on textured paper',
          ES: '   ',
          PT: '',
        },
      }),
      usage: USAGE,
    });
    const service = AiSeoService.instance(fakeLlm(complete));

    const result = await service.generateImageAltText(SIGNED_IMAGE_URL, ['EN', 'ES', 'PT']);

    expect(result.translations).toEqual([
      { lang: 'EN', alt_text: 'Charcoal portrait study on textured paper' },
      { lang: 'ES', alt_text: 'Charcoal portrait study on textured paper' },
      { lang: 'PT', alt_text: 'Charcoal portrait study on textured paper' },
    ]);
  });

  it('AC-3: throws on empty or whitespace-only imageUrl without calling the LLM', async () => {
    const complete = vi.fn();
    const service = AiSeoService.instance(fakeLlm(complete));

    await expect(service.generateImageAltText('', ['EN'])).rejects.toThrow();
    await expect(service.generateImageAltText('   ', ['EN'])).rejects.toThrow();
    expect(complete).not.toHaveBeenCalled();
  });

  it('AC-3: throws on empty languages array without calling the LLM', async () => {
    const complete = vi.fn();
    const service = AiSeoService.instance(fakeLlm(complete));

    await expect(service.generateImageAltText(SIGNED_IMAGE_URL, [])).rejects.toThrow();
    expect(complete).not.toHaveBeenCalled();
  });

  it('AC-3: emits LLM usage with usage_type GENERATE_EDITOR_ASSET_ALT_TEXT and forwards caller log trace carrier when meta.user_id is provided', async () => {
    const complete = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        translations: {
          EN: 'Monochrome architectural facade',
        },
      }),
      usage: USAGE,
    });
    const service = AiSeoService.instance(fakeLlm(complete));

    await service.generateImageAltText(
      SIGNED_IMAGE_URL,
      ['EN'],
      { editor_asset_id: 55, user_id: 9 },
      LOG,
    );

    expect(createLlmUsageJob).toHaveBeenCalledTimes(1);
    const [usagePayload, traceArg] = createLlmUsageJob.mock.calls[0];
    expect(usagePayload).toMatchObject({
      user_id: 9,
      usage_type: 'GENERATE_EDITOR_ASSET_ALT_TEXT',
    });
    expect(traceArg).toBe(LOG);
  });

  it('AC-3: does not emit LLM usage when meta.user_id is omitted', async () => {
    const complete = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        translations: {
          EN: 'Monochrome architectural facade',
        },
      }),
      usage: USAGE,
    });
    const service = AiSeoService.instance(fakeLlm(complete));

    await service.generateImageAltText(SIGNED_IMAGE_URL, ['EN'], undefined, LOG);

    expect(createLlmUsageJob).not.toHaveBeenCalled();
  });

  it('AC-9: logs warn "AI returned invalid JSON" on channel ai / operation generate-image-alt-text without leaking imageUrl', async () => {
    const complete = vi.fn().mockResolvedValue({ text: 'not valid json {', usage: USAGE });
    const service = AiSeoService.instance(fakeLlm(complete));

    const result = await service.generateImageAltText(
      SIGNED_IMAGE_URL,
      ['EN', 'ES'],
      { editor_asset_id: 42, user_id: 7 },
      LOG,
    );

    expect(result.translations).toEqual([]);
    const warns = altTextLogs('warn');
    expect(warns).toHaveLength(1);
    const [msg, opts] = warns[0].args;
    expect(msg).toBe('AI returned invalid JSON');
    expect(opts).toMatchObject({ editor_asset_id: 42, user_id: 7 });
    expect(allLogPayloads()).not.toContain('cdn.example.com');
    expect(allLogPayloads()).not.toContain('SECRET_TOKEN_123');
    expect(allLogPayloads()).not.toContain('https://');
  });

  it('AC-9: logs error "Failed to generate image alt text" with error_name and rethrows on LLM failure without leaking imageUrl', async () => {
    const boom = new Error('upstream timeout');
    boom.name = 'LlmTimeoutError';
    const complete = vi.fn().mockRejectedValue(boom);
    const service = AiSeoService.instance(fakeLlm(complete));

    await expect(
      service.generateImageAltText(
        SIGNED_IMAGE_URL,
        ['EN'],
        { editor_asset_id: 42, user_id: 7 },
        LOG,
      ),
    ).rejects.toBe(boom);

    const errors = altTextLogs('error');
    expect(errors).toHaveLength(1);
    const [msg, opts] = errors[0].args;
    expect(msg).toBe('Failed to generate image alt text');
    expect(opts).toMatchObject({
      editor_asset_id: 42,
      user_id: 7,
      error_name: 'LlmTimeoutError',
    });
    expect(allLogPayloads()).not.toContain('cdn.example.com');
    expect(allLogPayloads()).not.toContain('SECRET_TOKEN_123');
    expect(allLogPayloads()).not.toContain('https://');
  });
});
