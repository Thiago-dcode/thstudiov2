jest.mock('../../../utils/critical-alert-mail', () => ({ criticalAlertMail: jest.fn() }));

import { AiService } from '../ai.service';
import type { LLMService } from '@repo/backend-lib/services/llm-service';
import type { FullCollection } from '@repo/common-lib/types/collection';

const collection = (description: string | null) =>
  ({ title: 'T', description, media: [] }) as unknown as FullCollection;

const contextFor = async (description: string | null) => {
  const service = AiService.instance({ complete: jest.fn() } as unknown as LLMService);
  const generate = jest
    .spyOn(service as unknown as { generateEntityMetadata: (args: unknown) => Promise<unknown> }, 'generateEntityMetadata')
    .mockResolvedValue({ translations: [] });
  await service.generateCollectionMetadata(
    collection(description),
    { display_name: 'Ana', profession: null } as never,
    { collection_id: 1, user_id: 2 },
  );
  return (generate.mock.calls[0][0] as { context: { description: string | null } }).context;
};

describe('AiService.generateCollectionMetadata description', () => {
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
