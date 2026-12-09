import { fakeLlm } from '../../__tests__/fake-llm';
vi.mock('../../../utils/critical-alert-mail', () => ({ criticalAlertMail: vi.fn() }));

import { AiService } from '../ai.service';
import type { LLMService } from '@repo/backend-lib/services/llm-service';
import type { FullPortfolio } from '@repo/common-lib/types/portfolio';

const portfolio = (description: string | null) =>
  ({ title: 'T', description, categories: [], media: [], collections: [] }) as unknown as FullPortfolio;

const contextFor = async (description: string | null) => {
  const service = AiService.instance(fakeLlm(vi.fn()));
  const generate = vi
    .spyOn(service as unknown as { generateEntityMetadata: (args: unknown) => Promise<unknown> }, 'generateEntityMetadata')
    .mockResolvedValue({ translations: [] });
  await service.generatePortfolioMetadata(
    portfolio(description),
    { display_name: 'Ana', profession: null } as never,
    { portfolio_id: 1, user_id: 2 },
  );
  return (generate.mock.calls[0][0] as { context: { description: string | null } }).context;
};

describe('AiService.generatePortfolioMetadata description (AC-11)', () => {
  it('sends the rich-text description as plain text', async () => {
    expect((await contextFor('<p><strong>Bold</strong> &amp; text</p><ul><li>one</li></ul>')).description).toBe(
      'Bold & text one',
    );
  });

  it('sends legacy plain text with whitespace collapsed', async () => {
    expect((await contextFor('First\n\nSecond')).description).toBe('First Second');
  });

  it('keeps a missing description null', async () => {
    expect((await contextFor(null)).description).toBeNull();
  });
});
