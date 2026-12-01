"use client";

import { Button } from "@repo/ui/components/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/shadcn/dialog";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { toast } from "@repo/ui/sonner";
import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useRouter } from "@/i18n/navigation";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { useUserMetrics } from "@/modules/users/providers/user-metrics.provider";
import { deleteAboutPageAction } from "../server-actions/delete-about-page.action";

/** Trash icon + confirmation for the about page, same pattern as DeleteCollectionDialog. */
export const DeleteAboutPageDialog = ({
  aboutPageId,
}: {
  aboutPageId: number;
}) => {
  const t = useTranslations("atelier.about.deleteAboutPage");
  const router = useRouter();
  const { refresh: refreshMetrics } = useUserMetrics();
  const [open, setOpen] = useState(false);

  const { handleAction, isPending } = useHandleAction({
    action: async () => {
      return await deleteAboutPageAction(aboutPageId);
    },
    afterAction: async (result) => {
      if (result.errors) {
        for (const error of result.errors) {
          toast.error(error);
        }
      } else if (result.data) {
        toast.success(t("successToast"));
        setOpen(false);
        // The page re-renders with no about page, so the form switches back to create mode.
        router.refresh();
        await refreshMetrics();
      }
    },
  });

  return (
    <Dialog open={open} onOpenChange={(v) => !isPending && setOpen(v)}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 text-text-muted hover:text-error hover:bg-error/10"
          aria-label={t("ariaLabel")}
        >
          <Trash2 className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">{t("title")}</DialogTitle>
          <DialogDescription className="text-sm">
            {t("description")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center justify-end gap-2 mt-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={isPending}
            onClick={() => setOpen(false)}
          >
            {t("cancel")}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={isPending}
            onClick={handleAction}
          >
            {isPending ? <Spinner className="size-3.5" /> : t("delete")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
