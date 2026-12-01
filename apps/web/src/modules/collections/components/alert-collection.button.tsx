"use client";

import { COLLECTION_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import { htmlToText } from "@repo/common-lib/utils/rich-text";
import { useTranslations } from "next-intl";
import { AlertButton } from "@/lib/components/alert-button";
import { useCollection } from "../providers/create-update-collection.provider";

export function AlertCollectionButton() {
  const t = useTranslations("atelier.common");
  const {
    collectionInput,
    currentCollection,
    isPending,
    mediaSelected,
    canSubmit,
  } = useCollection();

  const hasUnsavedWork =
    isPending ||
    !!currentCollection ||
    !!(
      collectionInput.title ||
      htmlToText(
        collectionInput.description,
        COLLECTION_DESCRIPTION_ALLOWED_TAGS,
      ) ||
      mediaSelected.length
    );

  return (
    <AlertButton
      condition={!hasUnsavedWork || !canSubmit}
      skipPath="atelier/collections"
      navigateTo={
        currentCollection
          ? `/atelier/collections/edit/${currentCollection.slug}`
          : "/atelier/collections/create"
      }
      label={
        currentCollection ? t("editingCollection") : t("creatingCollection")
      }
    />
  );
}
