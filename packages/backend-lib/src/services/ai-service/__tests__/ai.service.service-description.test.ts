jest.mock('../../../utils/critical-alert-mail', () => ({ criticalAlertMail: jest.fn() }));

import { AiService } from '../ai.service';
import type { LLMService } from '@repo/backend-lib/services/llm-service';
import type { FullService } from '@repo/common-lib/types/service';

const service = (description: string | null) =>
  ({
    title: 'T',
    description,
    features: [],
    terms: [],
    portfolio: null,
    show_price: false,
    price: null,
  }) as unknown as FullService;

const contextFor = async (description: string | null) => {
  const ai = AiService.instance({ complete: jest.fn() } as unknown as LLMService);
  const generate = jest
    .spyOn(ai as unknown as { generateEntityMetadata: (args: unknown) => Promise<unknown> }, 'generateEntityMetadata')
    .mockResolvedValue({ translations: [] });
  await ai.generateServiceMetadata(
    service(description),
    { display_name: 'Ana', profession: null } as never,
    { service_id: 1, user_id: 2 },
  );
  return (generate.mock.calls[0][0] as { context: { description: string | null } }).context;
};

describe('AiService.generateServiceMetadata description', () => {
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
