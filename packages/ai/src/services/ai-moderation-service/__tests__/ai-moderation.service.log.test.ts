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
vi.mock('@repo/messaging/job-dispatcher', () => ({
  JobDispatcher: {
    createLlmUsageJob: (...args: unknown[]) => createLlmUsageJob(...args),
    createMediaModerationJob: (...args: unknown[]) => createMediaModerationJob(...args),
  },
}));
import { AiModerationService } from '../ai-moderation.service';

const LOG = { id: 'TRACE-1' };
const usage = { totalTokens: 42 };

const setup = (text: string) => {
  const complete = vi.fn().mockResolvedValue({ text, usage });
  return AiModerationService.instance(fakeLlm(complete));
};

describe('AiModerationService logs and forwards the caller log config', () => {
  beforeEach(() => {
    mockLibConfigs.length = 0;
    Object.values(mockLogger).forEach((fn) => fn.mockReset());
    createLlmUsageJob.mockReset().mockResolvedValue(undefined);
    createMediaModerationJob.mockReset().mockResolvedValue(undefined);
  });

  it('moderateContent logs on channel ai with operation moderate-content, in the defaults, with two-argument calls', async () => {
    const service = setup(JSON.stringify({ is_allowed: true, severity: 0, content_type: 'photograph', reason: '' }));
    await service.moderateContent('https://img/1.webp', { user_id: 3 });
    expect(mockLibConfigs.length).toBeGreaterThan(0);
    for (const config of mockLibConfigs) expect(config).toEqual({ defaultOptions: { channel: 'ai', operation: 'moderate-content' } });
    expect(mockLogger.warn.mock.calls[0][0]).toBe('Starting to moderate content');
    // The shared `llm-call` and `llm-usage` lines goes through the same mock logger: not this service's.
    const serviceInfo = mockLogger.info.mock.calls.filter(([message]) => !String(message).startsWith('LLM '));
    expect(serviceInfo[0][0]).toBe('Successfully moderated content');
    for (const call of [...mockLogger.warn.mock.calls, ...serviceInfo]) expect(call).toHaveLength(2);
  });

  it('a failure is a critical line with the Error passed alone as the options', async () => {
    const complete = vi.fn().mockRejectedValue(new Error('model down'));
    const service = AiModerationService.instance(fakeLlm(complete));
    await expect(service.moderateContent('https://img/1.webp', { user_id: 3 })).rejects.toThrow('model down');
    expect(mockLogger.critical).toHaveBeenCalledTimes(1);
    const [message, options] = mockLogger.critical.mock.calls[0];
    expect(message).toContain('Failed to moderate content for user [3]');
    expect(options).toBeInstanceOf(Error);
    expect(mockLogger.critical.mock.calls[0]).toHaveLength(2);
  });

  it('AC-19: moderateContent passes `log` to the usage job and to the moderation job', async () => {
    const service = setup(JSON.stringify({ is_allowed: true, severity: 0, content_type: 'photograph', reason: '' }));
    await service.moderateContent('https://img/1.webp', { user_id: 3 }, LOG);
    expect(createLlmUsageJob).toHaveBeenCalledTimes(1);
    expect(createLlmUsageJob.mock.calls[0][1]).toBe(LOG);
    expect(createMediaModerationJob).toHaveBeenCalledTimes(1);
    expect(createMediaModerationJob.mock.calls[0][1]).toBe(LOG);
  });

  it('AC-19: moderateContent without a log passes the default empty config, not undefined data loss', async () => {
    const service = setup(JSON.stringify({ is_allowed: true, severity: 0, content_type: 'photograph', reason: '' }));
    await service.moderateContent('https://img/1.webp', { user_id: 3 });
    expect(createMediaModerationJob.mock.calls[0][1]).toEqual({});
  });

  it('AC-6: includes moderated_for on "Successfully moderated content" when supplied, omits when null/omitted, and never logs moderation reason', async () => {
    const secretReason = 'SENSITIVE_MODEL_REASON_TEXT';
    const service = setup(
      JSON.stringify({ is_allowed: false, severity: 8, content_type: 'photograph', reason: secretReason }),
    );

    await service.moderateContent('https://img/1.webp', { user_id: 3, moderated_for: 'user_avatar' }, LOG);

    const successCall = mockLogger.info.mock.calls.find(([msg]) => msg === 'Successfully moderated content');
    expect(successCall).toBeDefined();
    expect(successCall![1]).toMatchObject({
      user_id: 3,
      moderated_for: 'user_avatar',
      is_allowed: false,
      severity: 8,
    });
    expect(JSON.stringify(mockLogger.info.mock.calls)).not.toContain(secretReason);
    expect(JSON.stringify(mockLogger.warn.mock.calls)).not.toContain(secretReason);

    // When moderated_for is omitted or blank, the key is omitted from extraInfo
    mockLogger.info.mockReset();
    await service.moderateContent('https://img/1.webp', { user_id: 3, moderated_for: '   ' }, LOG);
    const omittedCall = mockLogger.info.mock.calls.find(([msg]) => msg === 'Successfully moderated content');
    expect(omittedCall).toBeDefined();
    expect(omittedCall![1]).not.toHaveProperty('moderated_for');
  });

  it('AC-6: includes moderated_for on "AI returned invalid JSON" (warn) when supplied and omits when null/omitted', async () => {
    const service = setup('{not-valid-json');

    await expect(
      service.moderateContent('https://img/1.webp', { user_id: 3, moderated_for: 'user_media_42' }, LOG),
    ).rejects.toThrow('no usable verdict');

    const invalidJsonCall = mockLogger.warn.mock.calls.find(([msg]) => msg === 'AI returned invalid JSON');
    expect(invalidJsonCall).toBeDefined();
    expect(invalidJsonCall![1]).toMatchObject({
      user_id: 3,
      moderated_for: 'user_media_42',
    });

    mockLogger.warn.mockReset();
    await expect(
      service.moderateContent('https://img/1.webp', { user_id: 3 }, LOG),
    ).rejects.toThrow('no usable verdict');

    const omittedCall = mockLogger.warn.mock.calls.find(([msg]) => msg === 'AI returned invalid JSON');
    expect(omittedCall).toBeDefined();
    expect(omittedCall![1]).not.toHaveProperty('moderated_for');
  });
});
