const mockLog = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('@repo/logging/config/logging', async () => ({
  ...(await vi.importActual<any>('@repo/logging/config/logging')),
  logService: { lib: () => mockLog },
}));
vi.mock('@repo/messaging/job-dispatcher', () => ({ JobDispatcher: { createLlmUsageJob: vi.fn() } }));

import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { emitLlmUsage } from '../llm-usage';

const params = { tokens: 42, user_id: 7, usage_type: 'MODERATE_MEDIA_CONTENT' as const, matches_expected_response: true };
const enqueue = vi.mocked(JobDispatcher.createLlmUsageJob);

beforeEach(() => {
  enqueue.mockReset().mockResolvedValue(undefined);
  Object.values(mockLog).forEach((fn) => fn.mockReset());
});

describe('emitLlmUsage', () => {
  it('enqueues the usage job once with the model in use and the caller trace carrier', async () => {
    const log = { id: 'TRACE-1' };

    await emitLlmUsage('gpt-test', params, log);

    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledWith({ tokens: 42, model: 'gpt-test', user_id: 7, usage_type: 'MODERATE_MEDIA_CONTENT', matches_expected_response: true }, log);
    expect(mockLog.info).toHaveBeenCalledWith('LLM usage enqueued', expect.objectContaining({ model: 'gpt-test', user_id: 7, usage_total: 42 }));
  });

  it.each([0, undefined])('skips when tokens is %s', async (tokens) => {
    await emitLlmUsage('gpt-test', { ...params, tokens }, {});

    expect(enqueue).not.toHaveBeenCalled();
    expect(mockLog.info).not.toHaveBeenCalled();
  });

  it('logs one error line and rethrows when the enqueue fails', async () => {
    enqueue.mockRejectedValue(new Error('redis down SECRET'));

    await expect(emitLlmUsage('gpt-test', params, {})).rejects.toThrow('redis down');
    expect(mockLog.error).toHaveBeenCalledTimes(1);
    expect(mockLog.error).toHaveBeenCalledWith('LLM usage enqueue failed', expect.objectContaining({ user_id: 7, error_name: 'Error' }));
    expect(JSON.stringify(mockLog.error.mock.calls)).not.toContain('SECRET');
    expect(mockLog.info).not.toHaveBeenCalled();
  });
});
