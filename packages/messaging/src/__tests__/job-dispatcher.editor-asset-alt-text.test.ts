const producer = vi.hoisted(() => ({
  enqueue: vi.fn(async () => ({ id: 'j', queue: 'q', name: 'n' })),
  enqueueBulk: vi.fn(async () => []),
  close: vi.fn(async () => undefined),
}));

vi.mock('../config/messaging', () => ({
  jobProducer: () => producer,
  jobConsumer: vi.fn(),
  closeMessaging: vi.fn(),
  messaging: vi.fn(),
}));

const queueCtor = vi.hoisted(() => vi.fn());
vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation(function (name: string) {
    queueCtor(name);
    return { add: vi.fn(), addBulk: vi.fn(), close: vi.fn(), name, on: vi.fn() };
  }),
  QueueEvents: vi.fn(),
}));

vi.mock('@repo/common-lib/config', () => ({
  config: () => ({ redis: { url: 'redis://stub' } }),
}));

import {
  EDITOR_ASSETS_QUEUE,
  JOB_GENERATE_EDITOR_ASSET_ALT_TEXT,
} from '@repo/common-lib/constants/queues';
import { editorAssetsQueue } from '../queues';
import { JobDispatcher } from '../job-dispatcher';
import type { LogTraceCarrier } from '../utils/job-trace';

const carrier: LogTraceCarrier = { service: 'api', id: 'REQ-ALT-1' };

describe('JobDispatcher.createGenerateEditorAssetAltTextJob (AC-4)', () => {
  beforeEach(() => {
    producer.enqueue.mockClear();
    producer.enqueueBulk.mockClear();
    queueCtor.mockClear();
  });

  it('AC-4: declares EDITOR_ASSETS_QUEUE, JOB_GENERATE_EDITOR_ASSET_ALT_TEXT, and editorAssetsQueue', () => {
    expect(EDITOR_ASSETS_QUEUE).toBe('editor-assets');
    expect(JOB_GENERATE_EDITOR_ASSET_ALT_TEXT).toBe('generate-editor-asset-alt-text');
    expect(editorAssetsQueue.name).toBe(EDITOR_ASSETS_QUEUE);
  });

  it('AC-4: enqueues on editorAssetsQueue with deterministic jobId, 3 attempts, exponential backoff, removeOnComplete/Fail, and trace carrier', async () => {
    const dto = { editor_asset_id: 123, user_id: 7 };

    await JobDispatcher.createGenerateEditorAssetAltTextJob(dto, carrier);

    expect(producer.enqueue).toHaveBeenCalledTimes(1);
    const [queue, name, payload, options] = producer.enqueue.mock.calls[0] as unknown as [
      unknown,
      string,
      unknown,
      Record<string, unknown>,
    ];
    expect(queue).toBe(editorAssetsQueue);
    expect(name).toBe(JOB_GENERATE_EDITOR_ASSET_ALT_TEXT);
    expect(payload).toEqual(dto);
    expect(options).toMatchObject({
      jobId: 'editor-asset-alt-text-123',
      attempts: 3,
      backoff: { type: 'exponential', delayMs: expect.any(Number) },
      removeOnComplete: true,
      removeOnFail: true,
      trace: carrier,
    });
    expect(queueCtor).not.toHaveBeenCalled();
  });

  it('AC-4: passes an empty trace object when no carrier is provided', async () => {
    await JobDispatcher.createGenerateEditorAssetAltTextJob({ editor_asset_id: 45, user_id: 9 });

    expect(producer.enqueue).toHaveBeenCalledTimes(1);
    const [, , , options] = producer.enqueue.mock.calls[0] as unknown as [
      unknown,
      string,
      unknown,
      Record<string, unknown>,
    ];
    expect(options.trace).toEqual({});
  });
});
