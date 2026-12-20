import {
  IMAGE_BYTES,
  NOT_IMAGE_BYTES,
  USER,
  buildEditorAssets,
  captureConsole,
  find,
  uuid,
  type Line,
} from './editor-assets.harness';

const PREFIX = `users/${USER.public_id}/journals/my-slug/assets`;
const input = (uploadId: string) => ({
  user: USER,
  uploadId,
  pathPrefix: PREFIX,
  nameParts: ['my-slug'],
  logContext: { context_kind: 'journal', context_id: 12 },
});

let output: Line[] = [];
const confirmLines = () =>
  output.filter(
    (l) => find(l.entry, 'operation') === 'editor-asset-confirm' && find(l.entry, 'channel') === 'editor-assets',
  );
const failureLines = () =>
  confirmLines().filter(
    (l) => l.text.includes('Editor asset rejected') || l.text.includes('Editor asset processing failed'),
  );

/** No URL, presigned link, storage key, inline bytes or file name in any line. */
const expectNoSecrets = (lines: Line[]) => {
  for (const line of lines) {
    expect(line.text).not.toMatch(/https?:\/\//);
    expect(line.text).not.toContain('SECRETSIG');
    expect(line.text).not.toContain('data:image');
    expect(line.text).not.toContain('base64');
    expect(line.text).not.toContain(`users/${USER.public_id}/`);
    expect(line.text).not.toContain('uploads/');
    expect(line.text).not.toContain('.webp');
  }
};

describe('EditorAssetsService logging (tiptap-image-upload AC-24)', () => {
  beforeEach(() => {
    output = captureConsole();
  });
  afterEach(() => vi.restoreAllMocks());

  it('AC-24: success writes started -> compressed -> moderated -> exactly one success line', async () => {
    const h = buildEditorAssets();
    const uploadId = h.putUpload(IMAGE_BYTES);
    const { row } = await h.service.confirm(input(uploadId));

    const messages = confirmLines().map((l) => l.text);
    const order = [
      'Editor asset processing started',
      'Editor asset compressed',
      'Editor asset moderated',
      'Editor asset created',
    ].map((m) => messages.findIndex((t) => t.includes(m)));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    const started = confirmLines().find((l) => l.text.includes('Editor asset processing started'))!;
    expect(find(started.entry, 'user_id')).toBe(USER.id);
    expect(find(started.entry, 'upload_id')).toBe(uploadId);
    expect(find(started.entry, 'context_kind')).toBe('journal');
    expect(find(started.entry, 'context_id')).toBe(12);

    const success = confirmLines().filter((l) => l.text.includes('Editor asset created'));
    expect(success).toHaveLength(1);
    expect(success[0].level).toBe('SUCCESS');
    expect(find(success[0].entry, 'editor_asset_id')).toBe(row.public_id);
    expect(find(success[0].entry, 'context_kind')).toBe('journal');
    expect(find(success[0].entry, 'width')).toBe(1600);
    expect(failureLines()).toHaveLength(0);
    expectNoSecrets(confirmLines());
  });

  it('AC-24: an unknown upload writes one warn failure line with step download and status 400', async () => {
    const h = buildEditorAssets();
    await h.service.confirm(input(uuid())).catch(() => undefined);

    const failures = failureLines();
    expect(failures).toHaveLength(1);
    expect(failures[0].level).toBe('WARN');
    expect(find(failures[0].entry, 'step')).toBe('download');
    expect(find(failures[0].entry, 'status_code')).toBe(400);
    expect(find(failures[0].entry, 'user_id')).toBe(USER.id);
    expect(find(failures[0].entry, 'context_kind')).toBe('journal');
    expect(find(failures[0].entry, 'context_id')).toBe(12);
    expectNoSecrets(confirmLines());
  });

  it('AC-24: non-image bytes write one warn failure line with step compress', async () => {
    const h = buildEditorAssets();
    await h.service.confirm(input(h.putUpload(NOT_IMAGE_BYTES))).catch(() => undefined);
    const failures = failureLines();
    expect(failures).toHaveLength(1);
    expect(failures[0].level).toBe('WARN');
    expect(find(failures[0].entry, 'step')).toBe('compress');
  });

  it('AC-24: a moderation rejection is exactly one warn (reason moderation), never critical', async () => {
    const h = buildEditorAssets();
    h.moderation.moderateContent.mockResolvedValueOnce({
      moderation: { is_allowed: false, reason: 'not allowed' },
    });
    await h.service.confirm(input(h.putUpload(IMAGE_BYTES))).catch(() => undefined);

    const failures = failureLines();
    expect(failures).toHaveLength(1);
    expect(failures[0].level).toBe('WARN');
    expect(find(failures[0].entry, 'reason')).toBe('moderation');
    expect(find(failures[0].entry, 'step')).toBe('moderation');
    expect(output.some((l) => l.level === 'CRITICAL')).toBe(false);
    expectNoSecrets(confirmLines());
  });

  it('AC-24: a moderation provider failure is one error line with step moderation and error_name', async () => {
    const h = buildEditorAssets();
    const err = new Error('provider down');
    err.name = 'ProviderTimeout';
    h.moderation.moderateContent.mockRejectedValueOnce(err);
    await h.service.confirm(input(h.putUpload(IMAGE_BYTES))).catch(() => undefined);

    const failures = failureLines();
    expect(failures).toHaveLength(1);
    expect(failures[0].level).toBe('ERROR');
    expect(find(failures[0].entry, 'step')).toBe('moderation');
    expect(find(failures[0].entry, 'error_name')).toBe('ProviderTimeout');
    expect(output.some((l) => l.level === 'CRITICAL')).toBe(false);
  });

  it('AC-24: a store failure is one error line with step store', async () => {
    const h = buildEditorAssets();
    h.publicStorage.uploadFile.mockRejectedValueOnce(new Error('s3 down'));
    await h.service.confirm(input(h.putUpload(IMAGE_BYTES))).catch(() => undefined);
    const failures = failureLines();
    expect(failures).toHaveLength(1);
    expect(failures[0].level).toBe('ERROR');
    expect(find(failures[0].entry, 'step')).toBe('store');
  });

  it('AC-24: an insert failure is one error line with step insert and object_cleanup', async () => {
    const h = buildEditorAssets();
    h.editorAssetsRepository.create.mockRejectedValueOnce(new Error('db down'));
    await h.service.confirm(input(h.putUpload(IMAGE_BYTES))).catch(() => undefined);
    const failures = failureLines();
    expect(failures).toHaveLength(1);
    expect(failures[0].level).toBe('ERROR');
    expect(find(failures[0].entry, 'step')).toBe('insert');
    expect(find(failures[0].entry, 'object_cleanup')).toBe(true);
    expectNoSecrets(confirmLines());
  });

  it('AC-8 / AC-24: a storage failure on delete logs error step storage_delete on editor-assets', async () => {
    const h = buildEditorAssets();
    const { row } = await h.service.confirm(input(h.putUpload(IMAGE_BYTES)));
    h.publicStorage.delete.mockResolvedValueOnce(false);
    await h.service.remove(USER.id, row.public_id).catch(() => undefined);

    const lines = output.filter(
      (l) => find(l.entry, 'operation') === 'editor-asset-delete' && l.text.includes('Editor asset delete failed'),
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].level).toBe('ERROR');
    expect(find(lines[0].entry, 'channel')).toBe('editor-assets');
    expect(find(lines[0].entry, 'step')).toBe('storage_delete');
    expect(find(lines[0].entry, 'editor_asset_id')).toBe(row.public_id);
    expectNoSecrets(lines);
  });

  it('AC-5: an alt-text enqueue failure logs one error line with step enqueue_alt_text and no URL/secret', async () => {
    const h = buildEditorAssets();
    const err = new Error('redis down');
    err.name = 'RedisTimeoutError';
    h.enqueueAltTextJob.mockRejectedValueOnce(err);

    const { row } = await h.service.confirm(input(h.putUpload(IMAGE_BYTES)));

    const enqueueErrors = confirmLines().filter((l) =>
      l.text.includes('Editor asset alt text enqueue failed'),
    );
    expect(enqueueErrors).toHaveLength(1);
    expect(enqueueErrors[0].level).toBe('ERROR');
    expect(find(enqueueErrors[0].entry, 'channel')).toBe('editor-assets');
    expect(find(enqueueErrors[0].entry, 'operation')).toBe('editor-asset-confirm');
    expect(find(enqueueErrors[0].entry, 'step')).toBe('enqueue_alt_text');
    expect(find(enqueueErrors[0].entry, 'editor_asset_id')).toBe(row.public_id);
    expect(find(enqueueErrors[0].entry, 'user_id')).toBe(USER.id);
    expect(find(enqueueErrors[0].entry, 'context_kind')).toBe('journal');
    expect(find(enqueueErrors[0].entry, 'context_id')).toBe(12);
    expect(find(enqueueErrors[0].entry, 'error_name')).toBe('RedisTimeoutError');
    expectNoSecrets(confirmLines());
  });
});
