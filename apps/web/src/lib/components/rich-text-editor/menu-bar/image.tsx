"use client";

import { Button } from "@repo/ui/components/shadcn/button";
import { ImagePlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import type { EditorImageUpload } from "../image-upload/use-editor-image-upload";

/**
 * Opens the image picker. Disabled while the journal is unsaved (or the form is submitting);
 * the reason is exposed through `aria-describedby`, and shown as a tooltip title.
 */
export const ImageButton = ({
  upload,
}: {
  upload: Pick<EditorImageUpload, "pickFiles" | "canAdd" | "disabledReason">;
}) => {
  const t = useTranslations("richTextEditor.image");
  const hintId = useId();

  return (
    <>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={t("button")}
        aria-describedby={upload.disabledReason ? hintId : undefined}
        title={upload.disabledReason ?? t("button")}
        disabled={!upload.canAdd}
        onClick={upload.pickFiles}
      >
        <ImagePlus />
      </Button>
      {upload.disabledReason ? (
        <span id={hintId} className="sr-only">
          {upload.disabledReason}
        </span>
      ) : null}
    </>
  );
};
