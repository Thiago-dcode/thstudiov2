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
import { useJournal } from "@/modules/journals/providers/create-update-journal.provider";
import { deleteJournalAction } from "@/modules/journals/server-actions/delete-journal.action";

type DeleteJournalDialogProps = {
  journalId: number;
  journalTitle: string;
};

export const DeleteJournalDialog = ({
  journalId,
  journalTitle,
}: DeleteJournalDialogProps) => {
  const t = useTranslations("atelier.journal.deleteJournal");
  const router = useRouter();
  const { isPending: isJournalPending, clear } = useJournal();
  const [open, setOpen] = useState(false);

  const { handleAction, isPending } = useHandleAction({
    action: async () => {
      return await deleteJournalAction(journalId);
    },
    afterAction: async (result) => {
      if (result.errors && result.errors.length > 0) {
        for (const error of result.errors) {
          toast.error(error);
        }
      } else if (result.data) {
        clear();
        toast.success(t("successToast"));
        setOpen(false);
        router.push("/atelier/journal");
        router.refresh();
      }
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !isPending && !isJournalPending && setOpen(v)}
    >
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-11 text-text-muted hover:text-error hover:bg-error/10"
          disabled={isJournalPending}
          aria-label={t("ariaLabel")}
        >
          <Trash2 className="size-4" aria-hidden="true" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">{t("title")}</DialogTitle>
          <DialogDescription className="text-sm">
            {t.rich("description", {
              title: journalTitle,
              strong: (chunks) => (
                <strong className="text-text font-medium">{chunks}</strong>
              ),
            })}
          </DialogDescription>
        </DialogHeader>
        <div className="mt-2 flex items-center justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11 px-4"
            disabled={isPending || isJournalPending}
            onClick={() => setOpen(false)}
          >
            {t("cancel")}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            className="min-h-11 px-4"
            disabled={isPending || isJournalPending}
            onClick={handleAction}
          >
            {isPending ? <Spinner className="size-3.5" /> : t("delete")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
