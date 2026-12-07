"use client";

import type { EnumType } from "@repo/common-lib/constants/enums";
import type { BenefitWithRedeemed } from "@repo/common-lib/types/benefit";
import type { UserMetrics } from "@repo/common-lib/types/user";
import type { UserData } from "@repo/common-lib/types/user-data";
import type { UserReviewStatus } from "@repo/common-lib/types/user-review";
import { AiCreditsHelper } from "@repo/common-lib/utils/ai-credits";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { getUserDataAction } from "@/modules/users/server-actions/get-user-data.action";

export type AiCreditsInfo = {
  consumed: number;
  total: number;
  remaining: number;
  hasCredits: boolean;
  /** AI credit cost of generating metadata for a given media type (video costs more). */
  costFor: (mediaType: EnumType<"MEDIA_TYPE"> | null | undefined) => number;
  /** Whether `remaining` covers the cost of generating metadata for a given media type. */
  canAfford: (mediaType: EnumType<"MEDIA_TYPE"> | null | undefined) => boolean;
};

const NO_REVIEW_STATUS: UserReviewStatus = {
  has_review: false,
  should_ask: false,
};

type UserDataContextType = {
  metrics: UserMetrics | null;
  /** The benefit to claim. `null` when there is none, or it is redeemed or inactive. */
  benefit: BenefitWithRedeemed | null;
  review: UserReviewStatus;
  isLoading: boolean;
  isPending: boolean;
  errors?: string[] | null;
  cleanErrors: () => void;
  refresh: () => Promise<void>;
  success: boolean;
  aiCreditsInfo: AiCreditsInfo;
  isUserAccountBanned: boolean;
};

const UserDataContext = createContext<UserDataContextType | null>(null);

export const useUserData = () => {
  const context = useContext(UserDataContext);
  if (!context) {
    throw new Error("useUserData must be used within a UserDataProvider");
  }
  return context;
};

/**
 * Loads the signed-in user's atelier data (metrics, benefit, review prompt) from one endpoint.
 * Replaces the former metrics and benefit providers.
 */
export const UserDataProvider = ({
  children,
  userId,
}: {
  children: ReactNode;
  userId: number;
}) => {
  const [data, setData] = useState<UserData | null>(null);
  const hasLoadedRef = useRef(false);

  const {
    handleAction,
    isPending,
    errors,
    cleanErrors,
    success,
    cleanResult,
    result,
  } = useHandleAction({
    action: async () => {
      return await getUserDataAction(userId);
    },
    afterAction: async (result) => {
      if (result.data) {
        setData(result.data);
      }
    },
    beforeAction: async () => {
      cleanErrors();
      cleanResult();
    },
    // A batch upload fires one refresh per notification. `executeAction` drops a call outright
    // while one is in flight and only queues a *trailing* retry when a cooldown is configured —
    // without this, the metrics that changed most (storage used, AI credits) settle on an early
    // snapshot instead of the final total.
    settings: { rateLimit: 2 },
  });

  // Stable identity: consumers put this in effect/callback dependency arrays.
  const refresh = useCallback(async () => {
    await handleAction();
  }, [handleAction]);

  // Initial load, once per mount.
  useEffect(() => {
    if (userId && !hasLoadedRef.current) {
      hasLoadedRef.current = true;
      handleAction();
    }
  }, [userId, handleAction]);

  // Update the data when the result changes
  useEffect(() => {
    if (result?.data) {
      setData(result.data);
    }
  }, [result]);

  const metrics = data?.metrics ?? null;
  const isLoading = !data && isPending;

  const benefit = useMemo(() => {
    const candidate = data?.benefit;
    return candidate && !candidate.redeemed && candidate.active
      ? candidate
      : null;
  }, [data]);

  const review = data?.review ?? NO_REVIEW_STATUS;

  // Calculate AI credits
  const aiCreditsInfo: AiCreditsInfo = useMemo(() => {
    const costFor = AiCreditsHelper.metadataCreditCost;
    if (!metrics?.extra_data || !metrics?.active_plan)
      return {
        consumed: 0,
        hasCredits: false,
        total: 0,
        remaining: 0,
        costFor,
        canAfford: () => false,
      };
    const consumed = metrics.extra_data.ai_credits_consumed || 0;
    const total =
      (metrics.extra_data.ai_credits || 0) +
      (metrics.active_plan.ai_credits || 0);
    const remaining = total - consumed;
    return {
      consumed,
      total,
      remaining,
      hasCredits: consumed < total,
      costFor,
      canAfford: (mediaType) => remaining >= costFor(mediaType),
    };
  }, [metrics]);

  const isUserAccountBanned = useMemo(() => {
    // Same rule as the API's UserStrikesGuard: a future `ban_lift` is the ban. Strikes reset
    // to 0 when a ban starts, so they cannot be part of the check.
    if (!metrics?.extra_data?.ban_lift) return false;
    return new Date(metrics.extra_data.ban_lift) > new Date();
  }, [metrics]);

  return (
    <UserDataContext.Provider
      value={{
        metrics,
        benefit,
        review,
        isLoading,
        isPending,
        errors,
        cleanErrors,
        refresh,
        success,
        aiCreditsInfo,
        isUserAccountBanned,
      }}
    >
      {children}
    </UserDataContext.Provider>
  );
};

export default UserDataProvider;
