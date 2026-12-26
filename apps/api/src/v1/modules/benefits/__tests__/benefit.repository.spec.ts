import { BenefitRepository } from '../benefit.repository';

const BENEFIT_ROW = {
  id: 3,
  active: true,
  name: 'Early Access',
  stripe_coupon_id: 'coup_123',
  trial_days: 90,
  type: 'EARLY_ACCESS',
  u_id: 11,
  redeemed: false,
};

describe('BenefitRepository.findByIdAndUser', () => {
  const buildRepo = (row: unknown) => {
    const repository = new BenefitRepository();
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'where', 'join']) chain[method] = vi.fn(() => chain);
    chain.first = vi.fn().mockResolvedValue(row);
    (repository as unknown as { query: () => unknown }).query = () => chain;
    return { repository, chain };
  };

  it('returns the formatted benefit when a matching user_benefits row exists', async () => {
    const { repository, chain } = buildRepo(BENEFIT_ROW);

    const result = await repository.findByIdAndUser(3, 15);

    expect(result).toEqual({
      id: 3,
      active: true,
      name: 'Early Access',
      stripe_coupon_id: 'coup_123',
      trial_days: 90,
      type: 'EARLY_ACCESS',
      redeemed: false,
    });
    expect(chain.where).toHaveBeenCalledWith('benefits.id', 3);
    expect(chain.where).toHaveBeenCalledWith('user_benefits.user_id', 15);
  });

  it('returns null instead of throwing when no matching user_benefits row exists', async () => {
    const { repository } = buildRepo(null);

    await expect(repository.findByIdAndUser(3, 15)).resolves.toBeNull();
  });
});
