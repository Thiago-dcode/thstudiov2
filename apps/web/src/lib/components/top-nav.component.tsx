"use client";
import { artistPath } from "@repo/common-lib/utils/artist-path";

import { ThemeToggle } from "@repo/ui/components/custom/theme-toggle";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  ExternalLink,
  EyeOff,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useUserBenefit } from "@/modules/user-benefit/providers/user-benefit.provider";
import { UserNotificationsDrawer } from "@/modules/user-notifications/components/user-notifications-drawer";
import { useUserMetrics } from "@/modules/users/providers/user-metrics.provider";
import { useMainNav } from "../providers/main-nav.provider";

export const TopNav = ({ username }: { username?: string }) => {
  const t = useTranslations("atelier.topNav");
  const { shrinked, toggleShrinked, toggleMobile } = useMainNav();
  const { metrics } = useUserMetrics();
  const { loading, benefit } = useUserBenefit();
  // The owner hid the account: a quiet reminder that nobody else can see the profile.
  const isDeactivated = metrics?.account?.is_active === false;

  return (
    <nav className="border-b border-b-fg-2 w-full h-16 shrink-0 flex items-center justify-between px-4">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={toggleMobile}
          className="md:hidden p-1.5 text-text-muted hover:text-text hover:bg-fg-2 transition-colors"
          aria-label={t("openMenuAria")}
        >
          <Menu size={18} />
        </button>
        <button
          type="button"
          onClick={toggleShrinked}
          className="hidden md:block p-1.5 text-text-muted hover:text-text hover:bg-fg-2 transition-colors"
          aria-label={
            shrinked ? t("expandSidebarAria") : t("collapseSidebarAria")
          }
        >
          {shrinked ? (
            <PanelLeftOpen size={18} />
          ) : (
            <PanelLeftClose size={18} />
          )}
        </button>

        <UserNotificationsDrawer />
        {/* Nothing while loading or when the user has no benefit. */}
        {!loading && benefit && (
          <Link href="/atelier/settings/subscription">
            <Button variant={"accent"} size={"sm"}>
              {t("claimTrial", {
                months: Math.round(benefit.trial_days / 30),
              })}
            </Button>
          </Link>
        )}
      </div>

      <div className="flex items-center justify-center gap-4">
        {isDeactivated && (
          <Link
            href="/atelier/settings"
            title={t("accountDeactivatedHint")}
            className="flex items-center gap-1.5 border border-fg-2 px-2 py-1 text-xs text-text-muted hover:text-text transition-colors"
          >
            <EyeOff size={12} aria-hidden="true" />
            <span>{t("accountDeactivated")}</span>
          </Link>
        )}
        {metrics?.active_plan && !metrics.active_plan.top_tier && (
          <Link href={"/atelier/settings/subscription"}>
            <Button variant={"accent"} size={"sm"}>
              {t("upgrade")}
            </Button>
          </Link>
        )}
        {/* Match the 18px icons used elsewhere in the top nav. */}
        <ThemeToggle
          className="[&_svg]:size-[18px]"
          labels={{
            toLight: t("themeLightAria"),
            toDark: t("themeDarkAria"),
          }}
        />
        {username && (
          // Internal URL, so it must use the i18n Link (a plain <a> would drop the /es|/pt prefix
          // and force a full reload). Still opens in a new tab so the atelier stays put.
          <Link
            href={artistPath(username)}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 text-sm text-text-muted hover:text-text transition-colors"
          >
            <span className="">{t("viewProfile")}</span>
            <ExternalLink size={14} />
          </Link>
        )}
      </div>
    </nav>
  );
};
