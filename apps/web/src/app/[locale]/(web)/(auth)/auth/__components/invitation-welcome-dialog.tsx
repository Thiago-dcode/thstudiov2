"use client";

import {
  EDITORIAL_LABEL_CLASS,
  EDITORIAL_STANDFIRST_CLASS,
  EditorialRule,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/shadcn/dialog";
import { useTranslations } from "next-intl";
import { useState } from "react";

/**
 * Shown on the register page when the URL carries a valid invitation. Opens on mount. Closing it
 * (button, X or Escape) returns focus to the email field that the form pre-fills from the invite.
 */
export const InvitationWelcomeDialog = () => {
  const t = useTranslations("auth.register.invitationDialog");
  const [open, setOpen] = useState(true);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="max-w-md gap-0 overflow-hidden p-0"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById("email")?.focus();
        }}
      >
        <div className="flex flex-col gap-6 p-8 pr-14 tablet:p-10">
          <p className={EDITORIAL_LABEL_CLASS}>{t("eyebrow")}</p>
          <DialogTitle className={editorialHeadlineClass("sub")}>
            {t("title")}
          </DialogTitle>
          <DialogDescription className={EDITORIAL_STANDFIRST_CLASS}>
            {t("description")}
          </DialogDescription>
        </div>

        <EditorialRule />

        <div className="p-8 tablet:p-10">
          <DialogClose asChild>
            <Button type="button" size="lg" className="w-full">
              {t("cta")}
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
};
