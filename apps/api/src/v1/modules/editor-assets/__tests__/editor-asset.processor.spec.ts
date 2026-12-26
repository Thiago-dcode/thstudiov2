import { ENUMS } from '@repo/common-lib/constants/enums';
import {
  EDITOR_ASSETS_QUEUE,
  JOB_GENERATE_EDITOR_ASSET_ALT_TEXT,
} from '@repo/common-lib/constants/queues';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { EditorAssetProcessor } from '../editor-asset.processor';
import { captureConsole, find, type Line } from './editor-assets.harness';
import { runHandler } from 'src/common/testing/message-job';

const SIGNED_URL =
  'https://cdn.example.com/users/11111111-1111-4111-8111-111111111111/journals/my-slug/assets/img-1.webp?X-Amz-Signature=SECRETSIG';
const STORAGE_PATH =
  'users/11111111-1111-4111-8111-111111111111/journals/my-slug/assets/img-1.webp';

const assetRow = (overrides: Record<string, unknown> = {}) => ({
  id: 42,
  public_id: 'aaaaaaaa-bbbb-4ccc-8ddd-000000000042',
  user_id: 7,
  type: 'image',
  mime_type: 'image/webp',
  path: STORAGE_PATH,
  size_bytes: 1024,
  width: 1600,
  height: 900,
  ...overrides,
});

const makeJob = (
  name: string = JOB_GENERATE_EDITOR_ASSET_ALT_TEXT,
  data: Record<string, unknown> = { editor_asset_id: 42, user_id: 7 },
) =>
  ({
    id: 'editor-asset-alt-text-42',
    name,
    queueName: EDITOR_ASSETS_QUEUE,
    attemptsMade: 0,
    opts: { attempts: 3 },
    data,
  }) as never;

const expectNoSecrets = (lines: Line[]) => {
  for (const line of lines) {
    expect(line.text).not.toMatch(/https?:\/\//);
    expect(line.text).not.toContain('SECRETSIG');
    expect(line.text).not.toContain('.webp');
    expect(line.text).not.toContain('users/11111111-');
  }
};

describe('EditorAssetProcessor (AC-6, AC-9)', () => {
  let output: Line[] = [];

  const build = (overrides: {
    asset?: Record<string, unknown> | null;
    url?: string;
    aiResult?: { translations: { lang: string; alt_text: string | null }[] };
    aiError?: Error;
    upsertError?: Error;
  } = {}) => {
    const requestService = consoleRequestService();
    const editorAssetsRepository = {
      findById: vi.fn(async () => ('asset' in overrides ? overrides.asset : assetRow())),
      upsertSeoTranslations: vi.fn(async () => {
        if (overrides.upsertError) throw overrides.upsertError;
      }),
    };
    const editorAssetsService = {
      resolveUrl: vi.fn(async () => ('url' in overrides ? overrides.url : SIGNED_URL)),
    };
    const aiSeoService = {
      generateImageAltText: vi.fn(async () => {
        if (overrides.aiError) throw overrides.aiError;
        return (
          overrides.aiResult ?? {
            translations: [
              { lang: 'EN', alt_text: 'Ceramic bowl on linen cloth' },
              { lang: 'ES', alt_text: 'Cuenco de cerámica sobre tela de lino' },
              { lang: 'PT', alt_text: 'Tigela de cerâmica sobre tecido de linho' },
            ],
          }
        );
      }),
    };

    const processor = new EditorAssetProcessor(
      editorAssetsRepository as never,
      editorAssetsService as never,
      aiSeoService as never,
      requestService,
    );

    return { processor, editorAssetsRepository, editorAssetsService, aiSeoService };
  };

  const processorLines = () =>
    output.filter(
      (l) =>
        find(l.entry, 'channel') === 'editor-assets' &&
        find(l.entry, 'operation') === 'generate-editor-asset-alt-text',
    );

  beforeEach(() => {
    output = captureConsole();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AC-6 / AC-9: fetches asset, resolves URL, calls AiSeoService for all LANGUAGE_CODE values with trace carrier, upserts translations, and logs success', async () => {
    const { processor, editorAssetsRepository, editorAssetsService, aiSeoService } = build();

    await runHandler(processor, makeJob());

    expect(editorAssetsRepository.findById).toHaveBeenCalledWith(42);
    expect(editorAssetsService.resolveUrl).toHaveBeenCalledWith(STORAGE_PATH);
    expect(aiSeoService.generateImageAltText).toHaveBeenCalledTimes(1);
    const [urlArg, langsArg, metaArg, traceArg] = aiSeoService.generateImageAltText.mock.calls[0];
    expect(urlArg).toBe(SIGNED_URL);
    expect(langsArg).toEqual([...ENUMS.LANGUAGE_CODE]);
    expect(metaArg).toEqual({ editor_asset_id: 42, user_id: 7 });
    expect(traceArg).toEqual(expect.objectContaining({ service: 'api' }));

    expect(editorAssetsRepository.upsertSeoTranslations).toHaveBeenCalledTimes(1);
    expect(editorAssetsRepository.upsertSeoTranslations).toHaveBeenCalledWith(42, [
      { lang: 'EN', alt_text: 'Ceramic bowl on linen cloth' },
      { lang: 'ES', alt_text: 'Cuenco de cerámica sobre tela de lino' },
      { lang: 'PT', alt_text: 'Tigela de cerâmica sobre tecido de linho' },
    ]);

    const lines = processorLines();
    const saved = lines.filter((l) => l.text.includes('Editor asset alt text translations saved'));
    expect(saved).toHaveLength(1);
    expect(saved[0].level).toBe('SUCCESS');
    expect(find(saved[0].entry, 'editor_asset_id')).toBe(42);
    expect(find(saved[0].entry, 'user_id')).toBe(7);
    expect(find(saved[0].entry, 'count')).toBe(3);
    // Does not duplicate the QueueConsumer start/completed/failed lines
    expect(lines).toHaveLength(1);
    expectNoSecrets(lines);
  });

  it('AC-6 / AC-9: skips with warn when editor asset is not found', async () => {
    const { processor, editorAssetsService, aiSeoService, editorAssetsRepository } = build({
      asset: null,
    });

    await runHandler(processor, makeJob());

    expect(editorAssetsService.resolveUrl).not.toHaveBeenCalled();
    expect(aiSeoService.generateImageAltText).not.toHaveBeenCalled();
    expect(editorAssetsRepository.upsertSeoTranslations).not.toHaveBeenCalled();

    const lines = processorLines();
    expect(lines).toHaveLength(1);
    expect(lines[0].level).toBe('WARN');
    expect(lines[0].text).toContain('Editor asset not found, skipping alt text generation');
    expect(find(lines[0].entry, 'editor_asset_id')).toBe(42);
    expect(find(lines[0].entry, 'user_id')).toBe(7);
    expectNoSecrets(lines);
  });

  it('AC-6 / AC-9: skips with warn when resolved URL is empty', async () => {
    const { processor, aiSeoService, editorAssetsRepository } = build({ url: '' });

    await runHandler(processor, makeJob());

    expect(aiSeoService.generateImageAltText).not.toHaveBeenCalled();
    expect(editorAssetsRepository.upsertSeoTranslations).not.toHaveBeenCalled();

    const lines = processorLines();
    expect(lines).toHaveLength(1);
    expect(lines[0].level).toBe('WARN');
    expect(lines[0].text).toContain(
      'Editor asset URL could not be resolved, skipping alt text generation',
    );
    expect(find(lines[0].entry, 'editor_asset_id')).toBe(42);
    expect(find(lines[0].entry, 'user_id')).toBe(7);
    expectNoSecrets(lines);
  });

  it('AC-6 / AC-9: skips with warn when AI returns no usable (non-null) translations', async () => {
    const { processor, editorAssetsRepository } = build({
      aiResult: {
        translations: [
          { lang: 'EN', alt_text: null },
          { lang: 'ES', alt_text: null },
        ],
      },
    });

    await runHandler(processor, makeJob());

    expect(editorAssetsRepository.upsertSeoTranslations).not.toHaveBeenCalled();

    const lines = processorLines();
    expect(lines).toHaveLength(1);
    expect(lines[0].level).toBe('WARN');
    expect(lines[0].text).toContain('No usable alt text translations generated');
    expect(find(lines[0].entry, 'editor_asset_id')).toBe(42);
    expect(find(lines[0].entry, 'user_id')).toBe(7);
    expectNoSecrets(lines);
  });

  it('AC-6 / AC-9: treats FK violation 23503 (deleted in flight) as a clean warn skip without rethrowing', async () => {
    const fkError = Object.assign(new Error('insert or update violates foreign key constraint'), {
      code: '23503',
    });
    const { processor } = build({ upsertError: fkError });

    await expect(runHandler(processor, makeJob())).resolves.toBeDefined();

    const lines = processorLines();
    expect(lines).toHaveLength(1);
    expect(lines[0].level).toBe('WARN');
    expect(lines[0].text).toContain('Editor asset deleted before alt text save, skipping');
    expect(find(lines[0].entry, 'editor_asset_id')).toBe(42);
    expect(find(lines[0].entry, 'user_id')).toBe(7);
    expectNoSecrets(lines);
  });

  it('AC-6: rethrows AI errors so BullMQ retries the job', async () => {
    const aiErr = new Error('OpenAI 503');
    const { processor, editorAssetsRepository } = build({ aiError: aiErr });

    await expect(runHandler(processor, makeJob())).rejects.toBe(aiErr);
    expect(editorAssetsRepository.upsertSeoTranslations).not.toHaveBeenCalled();
  });

  it('AC-6: rethrows non-23503 database errors so BullMQ retries the job', async () => {
    const dbErr = Object.assign(new Error('connection reset'), { code: '57P01' });
    const { processor } = build({ upsertError: dbErr });

    await expect(runHandler(processor, makeJob())).rejects.toBe(dbErr);
  });

  it('AC-6: throws on unknown job names', async () => {
    const { processor } = build();

    await expect(runHandler(processor, makeJob('unknown-job-name', {}))).rejects.toThrow(
      /not recognized/i,
    );
  });
});
