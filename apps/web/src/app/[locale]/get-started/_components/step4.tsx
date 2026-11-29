import { FUNNEL_LAST_STEP } from "@repo/common-lib/constants/limits";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { config } from "@/lib/config";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import PlanSubscriptionList from "@/modules/plans/components/plan-list";
import plansService from "@/modules/plans/plans.service";
import userBenefitService from "@/modules/user-benefit/user-benefit.service";
import usersService from "@/modules/users/users.service";
import utilsService from "@/modules/utils/utils.service";
import { ButtonFinishFunnel, ContainerFormFunnel } from "./funnel.provider";

export default async function Step4() {
  const t = await getTranslations("getStarted.actions");
  const user = await userSession();
  if (!user) redirect("/");
  const [plans, paymentMethods, activeSubscription, benefit] =
    await Promise.all([
      plansService.getAll({
        is_active: true,
      }),
      utilsService.getPaymentMethods({
        enabled: true,
      }),
      usersService.getActiveSubscription(user.id),
      userBenefitService.getByUserId(user.id),
    ]);
  // Skip if user already has already a paid subscription
  if (
    plans.error ||
    !plans ||
    !plans.data ||
    !activeSubscription.data?.plan_price.plan.is_free
  ) {
    await usersService.update(user.id, {
      funnel_step: FUNNEL_LAST_STEP + 1,
    });
    redirect("/get-started");
  }
  // The subscription's plan carries no `unique_identifier`: read it from the plan list.
  const currentPlan =
    plans.data?.find(
      (plan) => plan.id === activeSubscription.data?.plan_price.plan.id,
    )?.unique_identifier ?? "none";

  return (
    <PlanSubscriptionList
      plans={plans.data!}
      paymentMethods={paymentMethods.data!}
      successUrl={`${config.app_url}/get-started/success`}
      cancelUrl={`${config.app_url}/get-started/failed`}
      benefit={benefit.data || undefined}
      analyticsSurface="onboarding"
      currentPlan={currentPlan}
      onFreeComponent={
        <ContainerFormFunnel>
          <ButtonFinishFunnel
            variant={"default"}
            text={t("continueWithoutBenefits")}
          />
        </ContainerFormFunnel>
      }
      onErrorComponent={
        <ContainerFormFunnel>
          <ButtonFinishFunnel text={t("tryAgainLater")} />
        </ContainerFormFunnel>
      }
    />
  );
}
