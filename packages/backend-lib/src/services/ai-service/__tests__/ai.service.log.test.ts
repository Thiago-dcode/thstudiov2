import { fakeLlm } from '../../__tests__/fake-llm';
const createLlmUsageJob = vi.hoisted(() => (vi.fn()));
const createMediaModerationJob = vi.hoisted(() => (vi.fn()));
const mockLogger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn() }));
const mockLibConfigs: Record<string, any>[] = vi.hoisted(() => []);
vi.mock('@repo/logging/config/logging', async () => ({
  ...(await vi.importActual<any>('@repo/logging/config/logging')),
  logService: {
    lib: (overrides: Record<string, any>) => {
      mockLibConfigs.push(overrides);
      return mockLogger;
    },
  },
}));
vi.mock('@repo/backend-lib/utils', () => ({
  QueueHelper: {
    createLlmUsageJob: (...args: unknown[]) => createLlmUsageJob(...args),
    createMediaModerationJob: (...args: unknown[]) => createMediaModerationJob(...args),
  },
}));
vi.mock('../../../utils/critical-alert-mail', () => ({ criticalAlertMail: vi.fn() }));

import { AiService } from '../ai.service';
import type { LLMService } from '@repo/backend-lib/services/llm-service';

const LOG = { id: 'TRACE-1' };
const usage = { totalTokens: 42 };

const setup = (text: string) => {
  const complete = vi.fn().mockResolvedValue({ text, usage });
  return AiService.instance(fakeLlm(complete));
};

describe('AiService logs through lib loggers built per operation (AC-5)', () => {
  beforeEach(() => {
    mockLibConfigs.length = 0;
    Object.values(mockLogger).forEach((fn) => fn.mockReset());
    createLlmUsageJob.mockReset().mockResolvedValue(undefined);
    createMediaModerationJob.mockReset().mockResolvedValue(undefined);
  });

  it('generateMediaMetadata logs under its own operation', async () => {
    const service = setup('not json');
    await service.generateMediaMetadata('https://img/1.webp', [], { media_id: 1, user_id: 3, media_type: 'IMAGE' }).catch(() => undefined);
    expect(mockLibConfigs.length).toBeGreaterThan(0);
    for (const config of mockLibConfigs) expect(config).toEqual({ defaultOptions: { channel: 'ai', operation: 'generate-media-metadata' } });
  });
});

describe('AiService forwards the caller log config to the jobs it creates', () => {
  beforeEach(() => {
    createLlmUsageJob.mockReset().mockResolvedValue(undefined);
    createMediaModerationJob.mockReset().mockResolvedValue(undefined);
  });

  it('AC-19: generateMediaMetadata passes `log` to the usage job', async () => {
    const service = setup(
      JSON.stringify({
        seo_filename: 'a-dog',
        category_ids: [],
        translations: { EN: { seo_title: 'A dog', seo_description: 'A dog runs.', seo_alt: 'A dog' } },
      }),
    );
    await service.generateMediaMetadata('https://img/1.webp', [], { media_id: 1, user_id: 3, media_type: 'IMAGE' }, undefined, [], LOG);
    expect(createLlmUsageJob).toHaveBeenCalledTimes(1);
    expect(createLlmUsageJob.mock.calls[0][1]).toBe(LOG);
  });

  it('AC-19: the entity metadata methods (user profile) pass `log` to the usage job', async () => {
    const service = setup(JSON.stringify({ translations: { EN: { seo_title: 'T', seo_description: 'D' } } }));
    await service.generateUserMetadata({ name: 'Ana', categories: [] } as never, { user_id: 3 }, LOG);
    expect(createLlmUsageJob).toHaveBeenCalledTimes(1);
    expect(createLlmUsageJob.mock.calls[0][1]).toBe(LOG);
  });
});
