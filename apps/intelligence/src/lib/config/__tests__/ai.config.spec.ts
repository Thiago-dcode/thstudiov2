vi.mock('@repo/common-lib/config', () => ({ config: () => ({ llm: {} }) }));

describe('getAiModel', () => {
  beforeEach(() => {
    vi.resetModules(); // the model is built once per module
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubEnv('OPENAI_MODEL', 'test-model');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('builds the model named by OPENAI_MODEL, once', async () => {
    const { getAiModel } = await import('../ai.config.js');

    expect(getAiModel()).toMatchObject({ modelId: 'test-model' });
    expect(getAiModel()).toBe(getAiModel());
  });

  it.each(['OPENAI_API_KEY', 'OPENAI_MODEL'])(
    'names %s when it is missing',
    async (name) => {
      vi.stubEnv(name, '');
      const { getAiModel } = await import('../ai.config.js');

      expect(() => getAiModel()).toThrow(name);
    },
  );
});
