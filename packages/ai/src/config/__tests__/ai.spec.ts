vi.mock('@repo/common-lib/config', () => ({ config: () => ({ llm: { organization: 'org-test' } }) }));

const MODEL_KEY = Symbol.for('@repo/ai/model');

describe('getAiModel', () => {
  beforeEach(() => {
    vi.resetModules(); // the model is built once per module
    delete (globalThis as Record<symbol, unknown>)[MODEL_KEY];
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubEnv('OPENAI_MODEL', 'test-model');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('does nothing at import, even with the variables unset', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_MODEL', '');

    await expect(import('../ai')).resolves.toBeDefined();
    expect((globalThis as Record<symbol, unknown>)[MODEL_KEY]).toBeUndefined();
  });

  it('builds the model named by OPENAI_MODEL, once', async () => {
    const { getAiModel } = await import('../ai');

    expect(getAiModel()).toMatchObject({ modelId: 'test-model' });
    expect(getAiModel()).toBe(getAiModel());
  });

  it('is shared by every copy of the module', async () => {
    const first = (await import('../ai')).getAiModel();
    vi.resetModules();
    const second = (await import('../ai')).getAiModel();

    expect(second).toBe(first);
  });

  it('reads the organization from config().llm', async () => {
    const { getAiModel } = await import('../ai');

    expect(getAiModel()).toMatchObject({ config: { headers: expect.any(Function) } });
    const headers = (getAiModel() as unknown as { config: { headers: () => Record<string, string> } }).config.headers();
    expect(headers['openai-organization']).toBe('org-test');
  });

  it.each(['OPENAI_API_KEY', 'OPENAI_MODEL'])(
    'names %s when it is missing',
    async (name) => {
      vi.stubEnv(name, '');
      const { getAiModel } = await import('../ai');

      expect(() => getAiModel()).toThrow(name);
    },
  );
});
