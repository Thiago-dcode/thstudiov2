import { PROFILE_STATUS_FLAGS } from '@repo/common-lib/constants/profile-status';
import { ProfileStatusService } from './profile-status.service';

const allTrue = () => Object.fromEntries(PROFILE_STATUS_FLAGS.map((flag) => [flag, true]));

/** AC-9: `profile_completed` comes from the row `applyUpdate` just wrote, never from `backfillAll`. */
const build = (written: Record<string, unknown>) => {
  const repository = {
    findByUserId: jest.fn().mockResolvedValue({ id: 1, user_id: 7, ...allTrue(), has_media: false }),
    updateByUserId: jest.fn().mockResolvedValue(written),
    backfillAllFromLiveData: jest.fn().mockResolvedValue(12),
    create: jest.fn(),
  };
  const helpers = {
    // cacheRemember runs the factory so findOneByUserId reads the repository.
    cacheRemember: jest.fn(async (_key: string, factory: () => Promise<unknown>) => factory()),
    deleteCached: jest.fn().mockResolvedValue(undefined),
  };
  const recorder = { recordProfileCompleted: jest.fn().mockResolvedValue(true) };
  const service = new ProfileStatusService(repository as never, helpers as never, recorder as never);
  return { service, repository, recorder };
};

describe('ProfileStatusService profile_completed (AC-9)', () => {
  it('AC-9: the row written has every flag true -> records profile_completed for that user', async () => {
    const { service, recorder } = build({ id: 1, user_id: 7, ...allTrue() });
    await service.applyUpdate(7, { has_media: true });
    expect(recorder.recordProfileCompleted).toHaveBeenCalledTimes(1);
    expect(recorder.recordProfileCompleted).toHaveBeenCalledWith(7);
  });

  it.each([...PROFILE_STATUS_FLAGS])('AC-9: the row written with only %s false records nothing', async (flag) => {
    const { service, recorder } = build({ id: 1, user_id: 7, ...allTrue(), [flag]: false });
    await service.applyUpdate(7, { has_media: true });
    expect(recorder.recordProfileCompleted).not.toHaveBeenCalled();
  });

  it('AC-9: a flag that is null/undefined in the row is not true', async () => {
    const { service, recorder } = build({ id: 1, user_id: 7, ...allTrue(), has_location: null });
    await service.applyUpdate(7, { has_media: true });
    expect(recorder.recordProfileCompleted).not.toHaveBeenCalled();
  });

  it('AC-9: the decision uses the row the write returned, not the patch (a patch of true alone is not enough)', async () => {
    const { service, repository, recorder } = build({ id: 1, user_id: 7, ...allTrue(), has_about_page: false });
    await service.applyUpdate(7, { has_about_page: true });
    expect(repository.updateByUserId).toHaveBeenCalledWith(7, { has_about_page: true });
    expect(recorder.recordProfileCompleted).not.toHaveBeenCalled();
  });

  it('AC-9: an empty patch (no known flag) writes nothing and records nothing', async () => {
    const { service, repository, recorder } = build({ id: 1, user_id: 7, ...allTrue() });
    await service.applyUpdate(7, { not_a_flag: true } as never);
    expect(repository.updateByUserId).not.toHaveBeenCalled();
    expect(recorder.recordProfileCompleted).not.toHaveBeenCalled();
  });

  it('AC-9: backfillAll records nothing', async () => {
    const { service, repository, recorder } = build({ id: 1, user_id: 7, ...allTrue() });
    await expect(service.backfillAll()).resolves.toBe(12);
    expect(repository.backfillAllFromLiveData).toHaveBeenCalledTimes(1);
    expect(recorder.recordProfileCompleted).not.toHaveBeenCalled();
  });

  it('AC-9: close() does not record (it only runs once the guide is already complete)', async () => {
    const { service, repository, recorder } = build({ id: 1, user_id: 7, ...allTrue(), is_closed: true });
    repository.findByUserId.mockResolvedValue({ id: 1, user_id: 7, ...allTrue() });
    await service.close(7);
    expect(recorder.recordProfileCompleted).not.toHaveBeenCalled();
  });
});
