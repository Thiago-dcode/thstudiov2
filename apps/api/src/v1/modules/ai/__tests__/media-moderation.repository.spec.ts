import type {
  CreateMediaModerationInput,
  MediaModeration,
  UpdateMediaModerationInput,
} from '@repo/common-lib/types/media-moderation';
import { MediaModerationRepository } from '../media-moderation.repository';

const BASE_ROW = {
  id: 42,
  is_allowed: true,
  severity: 0,
  content_type: 'photograph',
  reason: null,
  user_id: 7,
  moderated_for: 'user_avatar',
  created_at: new Date('2026-12-20T10:00:00.000Z'),
  updated_at: new Date('2026-12-20T10:00:00.000Z'),
};

describe('MediaModerationRepository', () => {
  const buildRepo = (row: Record<string, unknown> = BASE_ROW) => {
    const repository = new MediaModerationRepository();
    const chain: Record<string, ReturnType<typeof vi.fn>> = {
      select: vi.fn(),
      where: vi.fn(),
      orderBy: vi.fn(),
      first: vi.fn().mockResolvedValue(row),
      get: vi.fn().mockResolvedValue([row]),
      insertAndGet: vi.fn().mockResolvedValue(row),
      update: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    chain.select.mockReturnValue(chain);
    chain.where.mockReturnValue(chain);
    chain.orderBy.mockReturnValue(chain);
    (repository as unknown as { query: () => unknown }).query = () => chain;
    return { repository, chain };
  };

  it('AC-2 & AC-3: create() persists moderated_for, selects media_moderations.moderated_for, and returns moderated_for', async () => {
    const { repository, chain } = buildRepo(BASE_ROW);
    const input: CreateMediaModerationInput = {
      is_allowed: true,
      severity: 0,
      content_type: 'photograph',
      reason: null,
      user_id: 7,
      moderated_for: 'user_avatar',
    };

    const result: MediaModeration = await repository.create(input);

    expect(chain.insertAndGet).toHaveBeenCalledTimes(1);
    const [columns, values, select] = chain.insertAndGet.mock.calls[0];
    expect(columns).toContain('moderated_for');
    expect(values[columns.indexOf('moderated_for')]).toBe('user_avatar');
    expect(select).toContain('media_moderations.moderated_for');
    expect(result.moderated_for).toBe('user_avatar');
  });

  it('AC-3: create() handles null moderated_for and formats it as null', async () => {
    const { repository } = buildRepo({ ...BASE_ROW, moderated_for: null });
    const result = await repository.create({
      is_allowed: true,
      severity: 0,
      content_type: 'photograph',
      reason: null,
      user_id: 7,
      moderated_for: null,
    });

    expect(result.moderated_for).toBeNull();
  });

  it('AC-2 & AC-3: findById() and updateById() select and return media_moderations.moderated_for', async () => {
    const { repository, chain } = buildRepo({ ...BASE_ROW, moderated_for: 'user_media_99' });

    const found = await repository.findById(42);
    expect(chain.select).toHaveBeenCalledWith(expect.arrayContaining(['media_moderations.moderated_for']));
    expect(found.moderated_for).toBe('user_media_99');

    const updateInput: UpdateMediaModerationInput = { moderated_for: 'user_media_99' };
    const updated = await repository.updateById(42, updateInput);
    expect(chain.update).toHaveBeenCalledWith(['moderated_for'], ['user_media_99']);
    expect(updated.moderated_for).toBe('user_media_99');
  });
});
