import { createOpenAI } from '@ai-sdk/openai';
import { config } from '@repo/common-lib/config';
import { requireEnv } from '@repo/common-lib/utils/require-env';
import type { LanguageModel } from 'ai';

let model: LanguageModel | null = null;

/**
 * The language model named by `OPENAI_MODEL`, for `generateText({ model: getAiModel(), ... })`.
 * Built on first use, not at import: the root `.env` may not be loaded yet when this file is.
 */
export function getAiModel(): LanguageModel {
    if (!model) {
        const { organization } = config().llm; // `config()` also loads the root `.env`
        const openai = createOpenAI({
            apiKey: requireEnv('OPENAI_API_KEY'),
            organization: organization || undefined,
        });
        model = openai(requireEnv('OPENAI_MODEL'));
    }
    return model;
}
