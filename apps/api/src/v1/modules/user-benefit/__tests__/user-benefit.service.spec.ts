import { HttpException } from '@nestjs/common';
import type { BenefitWithRedeemed } from '@repo/common-lib/types/benefit';
import { UserBenefitService } from '../user-benefit.service';

const BENEFIT: BenefitWithRedeemed = {
  id: 3,
  active: true,
  name: 'Early Access',
  stripe_coupon_id: null,
  trial_days: 90,
  type: 'EARLY_ACCESS' as BenefitWithRedeemed['type'],
  redeemed: false,
};

describe('UserBenefitService', () => {
  const build = () => {
    const userService = { getCompactedById: vi.fn() };
    const userBenefitRepository = {
      isRedeemed: vi.fn(),
      redeem: vi.fn(),
      create: vi.fn(),
    };
    const benefitRepository = { findByIdAndUser: vi.fn() };
    const helpers = {
      getCached: vi.fn().mockResolvedValue(undefined),
      setCached: vi.fn().mockResolvedValue(undefined),
      deleteCached: vi.fn().mockResolvedValue(undefined),
    };
    const service = new UserBenefitService(
      userService as never,
      userBenefitRepository as never,
      benefitRepository as never,
      helpers as never,
    );
    return { service, userService, userBenefitRepository, benefitRepository, helpers };
  };

  describe('findCurrentByUserId', () => {
    it('returns null without querying cache or benefits when user has no benefit_id', async () => {
      const { service, userService, benefitRepository, helpers } = build();
      userService.getCompactedById.mockResolvedValue({ id: 15, benefit_id: null });

      await expect(service.findCurrentByUserId(15)).resolves.toBeNull();
      expect(helpers.getCached).not.toHaveBeenCalled();
      expect(benefitRepository.findByIdAndUser).not.toHaveBeenCalled();
    });

    it('returns null without caching when users.benefit_id is set but user_benefits row is missing', async () => {
      const { service, userService, benefitRepository, helpers } = build();
      userService.getCompactedById.mockResolvedValue({ id: 15, benefit_id: 3 });
      benefitRepository.findByIdAndUser.mockResolvedValue(null);

      await expect(service.findCurrentByUserId(15)).resolves.toBeNull();
      expect(benefitRepository.findByIdAndUser).toHaveBeenCalledWith(3, 15);
      expect(helpers.setCached).not.toHaveBeenCalled();
    });

    it('returns cached benefit without querying the database on a cache hit', async () => {
      const { service, userService, benefitRepository, helpers } = build();
      userService.getCompactedById.mockResolvedValue({ id: 15, benefit_id: 3 });
      helpers.getCached.mockResolvedValue(BENEFIT);

      await expect(service.findCurrentByUserId(15)).resolves.toEqual(BENEFIT);
      expect(helpers.getCached).toHaveBeenCalledWith('user-benefit-15');
      expect(benefitRepository.findByIdAndUser).not.toHaveBeenCalled();
      expect(helpers.setCached).not.toHaveBeenCalled();
    });

    it('queries and caches the benefit on a cache miss when found', async () => {
      const { service, userService, benefitRepository, helpers } = build();
      userService.getCompactedById.mockResolvedValue({ id: 15, benefit_id: 3 });
      benefitRepository.findByIdAndUser.mockResolvedValue(BENEFIT);

      await expect(service.findCurrentByUserId(15)).resolves.toEqual(BENEFIT);
      expect(helpers.setCached).toHaveBeenCalledWith('user-benefit-15', BENEFIT, 1000 * 60 * 60 * 24);
    });
  });

  describe('getByUserId', () => {
    it('throws 422 when user has no benefit_id', async () => {
      const { service, userService } = build();
      userService.getCompactedById.mockResolvedValue({ id: 15, benefit_id: null });

      await expect(service.getByUserId(15)).rejects.toMatchObject(
        new HttpException('User has no benefit', 422),
      );
    });

    it('throws 422 when users.benefit_id is set but user_benefits row is missing', async () => {
      const { service, userService, benefitRepository } = build();
      userService.getCompactedById.mockResolvedValue({ id: 15, benefit_id: 3 });
      benefitRepository.findByIdAndUser.mockResolvedValue(null);

      await expect(service.getByUserId(15)).rejects.toMatchObject(
        new HttpException('User has no benefit', 422),
      );
    });

    it('returns the benefit when found', async () => {
      const { service, userService, benefitRepository } = build();
      userService.getCompactedById.mockResolvedValue({ id: 15, benefit_id: 3 });
      benefitRepository.findByIdAndUser.mockResolvedValue(BENEFIT);

      await expect(service.getByUserId(15)).resolves.toEqual(BENEFIT);
    });
  });

  describe('create', () => {
    it('creates the user_benefits row and invalidates the user benefit cache key', async () => {
      const { service, userBenefitRepository, helpers } = build();
      const created = { id: 1, user_id: 15, benefit_id: 3, redeemed: false };
      userBenefitRepository.create.mockResolvedValue(created);

      await expect(service.create(15, 3)).resolves.toEqual(created);
      expect(helpers.deleteCached).toHaveBeenCalledWith('user-benefit-15');
    });
  });
});
