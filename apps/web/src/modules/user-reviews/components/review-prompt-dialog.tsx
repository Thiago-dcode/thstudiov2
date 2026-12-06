"use client";

import { Button } from "@repo/ui/components/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/shadcn/dialog";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { useOnboardingOverlays } from "@/modules/users/providers/onboarding-overlays.provider";
import { useUserData } from "@/modules/users/providers/user-data.provider";
import {
  askLaterReviewAction,
  dontAskAgainReviewAction,
} from "../server-actions/user-review.action";
import { ReviewFormDialog } from "./review-form-dialog";

/**
 * Asks the atelier user for a review once they have a portfolio or collection and no review yet.
 * The API decides whether to ask (`review.should_ask`). Closing with the X hides it for this
 * visit only; the other answers are stored.
 */
export const ReviewPromptDialog = () => {
  const t = useTranslations("reviewPromptDialog");
  const { review, refresh, metrics, isUserAccountBanned } = useUserData();
  const { dialogOpen: onboardingDialogOpen } = useOnboardingOverlays();
  // Hidden for the rest of this visit once the user has answered or opened the form.
  const [answered, setAnswered] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  const askLater = useHandleAction({
    action: async () => await askLaterReviewAction(),
    afterAction: async () => {
      await refresh();
    },
  });
  const dontAskAgain = useHandleAction({
    action: async () => await dontAskAgainReviewAction(),
    afterAction: async () => {
      await refresh();
    },
  });

  // Takes its turn: never on top of an onboarding dialog, a ban notice or the deletion notice.
  const blocked =
    onboardingDialogOpen ||
    isUserAccountBanned ||
    Boolean(metrics?.account?.deletion_requested_at);
  const open = review.should_ask && !answered && !blocked;

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setAnswered(true);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
            <Button
              type="button"
              className="w-full"
              onClick={() => {
                setAnswered(true);
                setFormOpen(true);
              }}
            >
              {t("writeReview")}
            </Button>
            <div className="flex w-full gap-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                disabled={askLater.isPending}
                onClick={() => {
                  setAnswered(true);
                  askLater.handleAction();
                }}
              >
                {t("askLater")}
              </Button>
            </div>
            <Button
              type="button"
              variant="link"
              size="sm"
              className="text-text-muted"
              disabled={dontAskAgain.isPending}
              onClick={() => {
                setAnswered(true);
                dontAskAgain.handleAction();
              }}
            >
              {t("dontAskAgain")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ReviewFormDialog open={formOpen} onOpenChange={setFormOpen} />
    </>
  );
};
