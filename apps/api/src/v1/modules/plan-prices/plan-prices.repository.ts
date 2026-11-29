import { Injectable } from '@nestjs/common';
import { QueryBuilder } from '@repo/database/queryBuilder';
import { BaseRepository } from '@repo/database/repositories';
import {
  PlanPriceWithPlanColumns,
  PlanPriceWithPlanSchema,
} from '@repo/common-lib/schemas/plan-price';
import { FullPlanPrice } from '@repo/common-lib/types/plan-price';
import { SqlValue } from '@repo/common-lib/types/database';

@Injectable()
export class PlanPricesRepository extends BaseRepository {
  private readonly COLUMNS: PlanPriceWithPlanColumns[] = [
    // plan_prices fields
    'plan_prices.id',
    'plan_prices.stripe_id',
    'plan_prices.paypal_id',
    'plan_prices.plan_id',
    'plan_prices.price',
    'plan_prices.billing_type',
    'plan_prices.is_active',
    // plans colliding fields (prefixed)
    'plans.id as p_id',
    'plans.stripe_id as p_stripe_id',
    'plans.paypal_id as p_paypal_id',
    'plans.is_active as p_is_active',
    // plans non-colliding fields
    'plans.name',
    'plans.unique_identifier',
    'plans.short_description',
    'plans.base_price',
    'plans.is_free',
    'plans.top_tier',
  ];

  constructor() {
    super('plan_prices');
  }

  formatPlanPrice(result: PlanPriceWithPlanSchema) {
    return {
      id: result.id,
      paypal_id: result.paypal_id,
      stripe_id: result.stripe_id,
      billing_type: result.billing_type,
      plan_id: result.plan_id,
      price: result.price,
      is_active: result.is_active,
      plan: {
        id: result.p_id,
        name: result.name,
        unique_identifier: result.unique_identifier ?? null,
        base_price: result.base_price,
        is_free: result.is_free,
        is_active: result.p_is_active,
        top_tier: result.top_tier,
        short_description: result.short_description,
      },
    };
  }
  async findOne(id: number): Promise<FullPlanPrice | null> {
    const result = await QueryBuilder.table('plan_prices')
      .select(this.COLUMNS)
      .join('plan_id', 'plans', 'id')
      .where('plan_prices.id', '=', id)
      .first<PlanPriceWithPlanSchema>();
    if (!result) return null;

    return this.formatPlanPrice(result);
  }

  async findOneByColumn(column: string, value: SqlValue) {
    const result = await QueryBuilder.table('plan_prices')
      .select(this.COLUMNS)
      .join('plan_id', 'plans', 'id')
      .where(column, '=', value)
      .first<PlanPriceWithPlanSchema>();
    if (!result) return null;
    return this.formatPlanPrice(result);
  }
}
