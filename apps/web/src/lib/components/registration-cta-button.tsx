"use client";

import type { WaitListCreateResponse } from "@repo/common-lib/types/wait-list";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/shadcn/dialog";
import { cn } from "@repo/ui/lib/utils";
import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { Link } from "@/i18n/navigation";
import type { InvitePlacement } from "@/lib/analytics/events";
import { trackEvent } from "@/lib/analytics/track";
import { FormPrivacyNotice } from "@/lib/components/form-privacy-notice";
import { useAppStatus } from "@/lib/providers/app-status.provider";
import { useSession } from "@/lib/providers/session.provider";
import {
  WaitListForm,
  WaitListSuccessDialog,
} from "@/modules/wait-list/components/wait-list-form";
import { WaitListSteps } from "@/modules/wait-list/components/wait-list-steps";

type RegistrationCtaButtonProps = {
  size?: "sm" | "lg" | "default";
  className?: string;
  intent?: "getStarted" | "createPortfolio";
  label?: string;
  /** Runs when the button navigates (atelier, register) — not when it opens the wait-list
   * dialog. The mobile drawer passes `closeDrawer` here, and the dialog renders inside the
   * drawer: closing it on that click unmounted the dialog the moment it opened. */
  onNavigate?: () => void;
  /** `outline` and `link` are the neutral forms (outlined, or plain text), for surfaces where an
   * accent button would compete with the page's own content (an artist's portfolio). */
  variant?: "accent" | "outline" | "link";
  /** Set on an artist's pages: every activation (navigating or opening the wait-list dialog) is
   * sent as `artist_invite_clicked` with this placement as its `surface` param (GA4 "UI surface"). A plain value, not a callback, so server
   * components (the footer) can pass it too. */
  invitePlacement?: InvitePlacement;
};

export function RegistrationCtaButton({
  size = "sm",
  className,
  intent = "getStarted",
  label: labelOverride,
  onNavigate,
  variant = "accent",
  invitePlacement,
}: RegistrationCtaButtonProps) {
  const onActivate = () => {
    if (invitePlacement) {
      trackEvent("artist_invite_clicked", { surface: invitePlacement });
    }
  };
  const { session } = useSession();
  const { isRegisterClose } = useAppStatus();
  const registrationIsClosed = !isRegisterClose;
  const tCta = useTranslations("landing.cta");
  const tFooter = useTranslations("footer");
  const tWebHeader = useTranslations("webHeader");
  const tWaitList = useTranslations("landing.hero");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [successOpen, setSuccessOpen] = useState(false);
  const [successData, setSuccessData] = useState<WaitListCreateResponse | null>(
    null,
  );

  const handleWaitListSuccess = useCallback((data: WaitListCreateResponse) => {
    setSuccessData(data);
    setDialogOpen(false);
    setSuccessOpen(true);
  }, []);

  const iconClassName = size === "sm" ? "size-3.5" : "size-4";

  if (session) {
    return (
      <Button asChild variant={variant} size={size} className={cn(className)}>
        <Link href="/atelier" onClick={onNavigate}>
          {tWebHeader("goToAtelier")}
          <ArrowRight className={iconClassName} />
        </Link>
      </Button>
    );
  }

  const registerLabel =
    intent === "createPortfolio" ? tCta("button") : tFooter("cta.getStarted");
  const waitListLabel = tCta("waitListButton");
  const label =
    labelOverride ?? (registrationIsClosed ? waitListLabel : registerLabel);

  if (registrationIsClosed) {
    return (
      <>
        <Dialog
          open={dialogOpen}
          onOpenChange={(open) => {
            setDialogOpen(open);
            if (open) {
              trackEvent("waitlist_opened");
              onActivate();
            }
          }}
        >
          <DialogTrigger asChild>
            <Button variant={variant} size={size} className={cn(className)}>
              {label}
              <ArrowRight className={iconClassName} />
            </Button>
          </DialogTrigger>
          <DialogContent className="flex max-w-2xl w-screen max-h-[calc(100dvh-2rem)] flex-col gap-4 overflow-y-auto overflow-x-hidden px-5 py-6 phone-lg:gap-5 phone-lg:p-6">
            <DialogHeader className="gap-2 pr-8 text-left sm:pr-10 sm:text-left">
              <DialogTitle className="font-serif text-xl! font-light leading-tight phone-lg:text-2xl! tablet:text-3xl!">
                {tWaitList("waitList.dialog.title")}
              </DialogTitle>
              <DialogDescription className="text-sm! leading-snug text-text-muted tablet:text-base!">
                {tWaitList("waitList.dialog.description")}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              <WaitListForm
                onSuccess={handleWaitListSuccess}
                className="flex-col! sm:flex-row! sm:items-start [&_button]:w-full sm:[&_button]:w-auto"
              />
              <FormPrivacyNotice context="waitList" className="text-left" />
            </div>
            <WaitListSteps />
          </DialogContent>
        </Dialog>
        <WaitListSuccessDialog
          open={successOpen}
          onOpenChange={setSuccessOpen}
          data={successData}
        />
      </>
    );
  }

  return (
    <Button asChild variant={variant} size={size} className={cn(className)}>
      <Link
        href="/auth/register"
        onClick={() => {
          onActivate();
          onNavigate?.();
        }}
      >
        {label}
        <ArrowRight className={iconClassName} />
      </Link>
    </Button>
  );
}
