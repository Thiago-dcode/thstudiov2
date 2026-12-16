"use client";

import { useTranslations } from "next-intl";
import { ConfirmSubmitButton } from "@/app/[locale]/(atelier)/__components/confirm-submit-button";
import { useJournal } from "@/modules/journals/providers/create-update-journal.provider";

export const SubmitJournalButton = () => {
  const t = useTranslations("atelier.common");
  const {
    canSubmit,
    isPending,
    success,
    currentJournal,
    isHydrated,
    submitJournal,
  } = useJournal();
  const isUpdate = Boolean(currentJournal);
  const isActionable = isHydrated && canSubmit && !isPending;

  return (
    <ConfirmSubmitButton
      isActionable={isActionable}
      isPending={isPending}
      success={success}
      buttonLabel={isUpdate ? t("update") : t("save")}
      dialogTitle={
        isUpdate ? t("submit.updateJournalTitle") : t("submit.saveJournalTitle")
      }
      dialogDescription={
        isUpdate
          ? t("submit.updateJournalDescription")
          : t("submit.createJournalDescription")
      }
      onConfirm={() => void submitJournal()}
    />
  );
};
