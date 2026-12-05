"use client";

import type { UserAuth } from "@repo/common-lib/types/auth";
import type { BenefitWithRedeemed } from "@repo/common-lib/types/benefit";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { getUserBenefitAction } from "../server-actions/get-user-benefit.action";

type UserBenefitContextType = {
  /** True until the first fetch settles. */
  loading: boolean;
  /** An active, unredeemed benefit the user can claim. Null when there is none (or while loading). */
  benefit: BenefitWithRedeemed | null;
};

const UserBenefitContext = createContext<UserBenefitContextType | null>(null);

export const useUserBenefit = () => {
  const context = useContext(UserBenefitContext);
  if (!context) {
    throw new Error("useUserBenefit must be used within a UserBenefitProvider");
  }
  return context;
};

/**
 * Fetches the signed-in user's benefit once on mount. Pass `user` from the server session; without
 * one nothing is requested and `loading` stays false.
 */
export const UserBenefitProvider = ({
  children,
  user,
}: {
  children: ReactNode;
  user: UserAuth | null;
}) => {
  const userId = user?.id;
  const [benefit, setBenefit] = useState<BenefitWithRedeemed | null>(null);
  const [settled, setSettled] = useState(false);
  const hasFetchedRef = useRef(false);

  const { handleAction, isPending } = useHandleAction({
    action: async () => {
      return await getUserBenefitAction(userId as number);
    },
    afterAction: async (result) => {
      setBenefit(
        result.data && !result.data.redeemed && result.data.active
          ? result.data
          : null,
      );
      setSettled(true);
    },
  });

  // `handleAction` is not referentially stable; the ref keeps this to one request per mount.
  useEffect(() => {
    if (!userId || hasFetchedRef.current) return;
    hasFetchedRef.current = true;
    handleAction();
  }, [userId, handleAction]);

  const value = useMemo<UserBenefitContextType>(
    () => ({
      loading: !!userId && (!settled || isPending),
      benefit: userId && settled ? benefit : null,
    }),
    [userId, settled, isPending, benefit],
  );

  return (
    <UserBenefitContext.Provider value={value}>
      {children}
    </UserBenefitContext.Provider>
  );
};
