"use client";

import { useTranslations } from "next-intl";
import { AlertButton } from "@/lib/components/alert-button";
import { useJournal } from "../providers/create-update-journal.provider";

export function AlertJournalButton() {
  const t = useTranslations("atelier.common");
  const { currentJournal, hasUnsavedWork } = useJournal();

  return (
    <AlertButton
      condition={!hasUnsavedWork}
      skipPath="atelier/journal"
      navigateTo={
        currentJournal
          ? `/atelier/journal/edit/${currentJournal.slug}`
          : "/atelier/journal/create"
      }
      label={currentJournal ? t("editingJournal") : t("creatingJournal")}
    />
  );
}
