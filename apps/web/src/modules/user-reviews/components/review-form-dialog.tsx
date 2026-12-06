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
import { Textarea } from "@repo/ui/components/shadcn/textarea";
import { Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { useUserData } from "@/modules/users/providers/user-data.provider";
import { createUserReviewAction } from "../server-actions/user-review.action";

const MAX_REVIEW_LENGTH = 255;
// Mirrors MIN_REVIEW_LENGTH in the API DTO. The API is the authority; this only saves a round trip.
const MIN_REVIEW_LENGTH = 10;
const REVIEW_TEXT_ID = "user-review-text";
const STARS = [1, 2, 3, 4, 5] as const;

export const ReviewFormDialog = ({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const t = useTranslations("reviewFormDialog");
  const { refresh } = useUserData();
  const [rate, setRate] = useState(0);
  const [review, setReview] = useState("");
  // After a successful send the same modal switches to a thank-you message.
  const [submitted, setSubmitted] = useState(false);
  const trimmed = review.trim();
  const tooShort = trimmed.length < MIN_REVIEW_LENGTH;
  const canSubmit = rate > 0 && !tooShort;

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setSubmitted(false);
      setRate(0);
      setReview("");
    }
    onOpenChange(next);
  };

  const { handleAction, isPending, errors, cleanErrors } = useHandleAction({
    action: async () => await createUserReviewAction({ review: trimmed, rate }),
    beforeAction: async () => {
      cleanErrors();
    },
    afterAction: async (result) => {
      if (result.data) {
        setSubmitted(true);
        await refresh();
      }
    },
  });

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-md">
        {submitted ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("thanksTitle")}</DialogTitle>
              <DialogDescription>{t("thanksMessage")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" onClick={() => handleOpenChange(false)}>
                {t("close")}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t("title")}</DialogTitle>
              <DialogDescription>{t("description")}</DialogDescription>
            </DialogHeader>

            <form
              className="flex flex-col gap-5"
              onSubmit={(event) => {
                event.preventDefault();
                if (canSubmit && !isPending) handleAction();
              }}
            >
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">
                  {t("rateLabel")}
                </legend>
                <div className="flex items-center gap-3">
                  <div className="flex gap-1">
                    {STARS.map((value) => (
                      <button
                        key={value}
                        type="button"
                        aria-label={t("starLabel", { count: value })}
                        aria-pressed={rate === value}
                        onClick={() => setRate(value)}
                        className="rounded-sm p-1 focus-visible:outline-2 focus-visible:outline-offset-2"
                      >
                        <Star
                          aria-hidden="true"
                          className={
                            value <= rate
                              ? "size-8 fill-current"
                              : "size-8 text-text-muted"
                          }
                        />
                      </button>
                    ))}
                  </div>
                  {rate > 0 ? (
                    <span className="text-sm text-text-muted">
                      {t("starLabel", { count: rate })}
                    </span>
                  ) : null}
                </div>
              </fieldset>

              <div className="flex flex-col gap-2">
                <label htmlFor={REVIEW_TEXT_ID} className="text-sm font-medium">
                  {t("reviewLabel")}
                </label>
                <Textarea
                  id={REVIEW_TEXT_ID}
                  value={review}
                  maxLength={MAX_REVIEW_LENGTH}
                  rows={5}
                  onChange={(event) => setReview(event.target.value)}
                  placeholder={t("placeholder")}
                  className="text-base"
                />
                <div className="flex items-start justify-between gap-2 text-xs text-text-muted">
                  <span>
                    {tooShort
                      ? t("minLengthHint", { count: MIN_REVIEW_LENGTH })
                      : null}
                  </span>
                  <span>
                    {review.length}/{MAX_REVIEW_LENGTH}
                  </span>
                </div>
              </div>

              {errors?.length ? (
                <p role="alert" className="text-sm text-destructive">
                  {errors.join(" ")}
                </p>
              ) : null}

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onOpenChange(false)}
                >
                  {t("cancel")}
                </Button>
                <Button type="submit" disabled={!canSubmit || isPending}>
                  {t("submit")}
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
