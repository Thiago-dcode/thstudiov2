import { PlanPriceSchema } from "../schemas/plan-price";

export type PlanPrice = Omit<PlanPriceSchema, 'created_at' | 'updated_at'>;

export type FullPlanPrice = PlanPrice & {
  plan: {
    id: number;
    name: string;
    /** Stable internal key (`free`, `plus`, `pro`); `null` only for a plan not seeded with one. */
    unique_identifier: string | null;
    short_description: string;
    base_price: number;
    is_active: boolean;
    is_free: boolean;
    top_tier: boolean;
  };
};
