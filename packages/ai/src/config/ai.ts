import { createOpenAI } from '@ai-sdk/openai';
import { config } from '@repo/common-lib/config';
import { requireEnv } from '@repo/common-lib/utils/require-env';
import type { LanguageModel } from 'ai';

export type { LanguageModel };

/** What `getAiModel()` returns: a model object (never a bare model-id string), so `.modelId` is always there. */
export type AiModel = Exclude<LanguageModel, string>;

/**
 * Kept on `globalThis` under a `Symbol.for` key: bundlers can load several copies of this module in
 * one process, and they must share one model.
 */
const MODEL_KEY = Symbol.for('@repo/ai/model');
type ModelHolder = typeof globalThis & { [MODEL_KEY]?: AiModel };
const holder = globalThis as ModelHolder;

/**
 * The language model named by `OPENAI_MODEL`, for `generateText({ model: getAiModel(), ... })`.
 * Built on first use, not at import: the root `.env` may not be loaded yet when this file is.
 */
export function getAiModel(): AiModel {
  let model = holder[MODEL_KEY];
  if (!model) {
    const { organization } = config().llm; // `config()` also loads the root `.env`
    const openai = createOpenAI({
      apiKey: requireEnv('OPENAI_API_KEY'),
      organization: organization || undefined,
    });
    model = openai(requireEnv('OPENAI_MODEL'));
    holder[MODEL_KEY] = model;
  }
  return model;
}
