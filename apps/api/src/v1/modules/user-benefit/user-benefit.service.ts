import { HttpException, Injectable } from '@nestjs/common';
import { BenefitWithRedeemed, UserBenefit } from '@repo/common-lib/types/benefit';
import { UserService } from '../users/users.service';
import { UserBenefitRepository } from './user-benefit.repository';
import { BenefitRepository } from '../benefits/benefit.repository';
import { Helpers } from 'src/common/services/helpers.service';

@Injectable()
export class UserBenefitService {
  private static readonly CACHE_TTL_MS = 1000 * 60 * 60 * 24;

  constructor(
    private readonly userService: UserService,
    private readonly userBenefitRepository: UserBenefitRepository,
    private readonly benefitRepository: BenefitRepository,
    private readonly helpers: Helpers,
  ) { }

  async getByUserId(userId: number): Promise<BenefitWithRedeemed> {
    const benefit = await this.findCurrentByUserId(userId);
    if (!benefit) throw new HttpException('User has no benefit', 422);
    return benefit;
  }

  /** Same lookup as `getByUserId`, but `null` instead of a 422 when the user has no benefit. */
  async findCurrentByUserId(userId: number): Promise<BenefitWithRedeemed | null> {
    const user = await this.userService.getCompactedById(userId);
    if (!user?.benefit_id) return null;
    const cacheKey = `user-benefit-${userId}`;
    const cached = await this.helpers.getCached<BenefitWithRedeemed>(cacheKey);
    if (cached) return cached;
    const benefit = await this.getByIdAndUser(user.benefit_id, user.id);
    if (benefit) {
      await this.helpers.setCached(cacheKey, benefit, UserBenefitService.CACHE_TTL_MS);
    }
    return benefit;
  }

  async getByIdAndUser(id: number, userId: number): Promise<BenefitWithRedeemed | null> {
    return await this.benefitRepository.findByIdAndUser(id, userId);
  }

  async redeemed(userId: number, benefitId: number): Promise<boolean > {
    const redeemed = await this.userBenefitRepository.isRedeemed(userId, benefitId);
    return redeemed ;
  }

  async redeem(userId: number, benefitId: number): Promise<UserBenefit> {
    const [result] = await Promise.all([this.userBenefitRepository.redeem(userId, benefitId), this.helpers.deleteCached(`user-benefit-${userId}`)]);
    return result;

  }

  async create(userId: number, benefitId: number): Promise<UserBenefit> {
    const [result] = await Promise.all([
      this.userBenefitRepository.create({
        user_id: userId,
        benefit_id: benefitId,
        redeemed: false,
      }),
      this.helpers.deleteCached(`user-benefit-${userId}`),
    ]);
    return result;
  }
}
