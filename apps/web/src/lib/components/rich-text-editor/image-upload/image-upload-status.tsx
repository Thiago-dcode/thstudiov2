"use client";

import { Button } from "@repo/ui/components/shadcn/button";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { useTranslations } from "next-intl";
import type {
  EditorImageUpload,
  ImageUploadItem,
} from "./use-editor-image-upload";

const StatusLabel = ({ item }: { item: ImageUploadItem }) => {
  const t = useTranslations("richTextEditor.image");
  switch (item.status) {
    case "queued":
      return t("queued", { name: item.name });
    case "uploading":
      return t("uploading", { name: item.name });
    case "processing":
      return t("processing", { name: item.name });
    case "failed":
      return t("failed", { name: item.name, message: item.message ?? "" });
  }
};

/**
 * Upload progress under the toolbar. The live region announces status changes only (the
 * percentage is visual and `aria-hidden`, so a screen reader is not read every step).
 */
export const ImageUploadStatus = ({
  upload,
}: {
  upload: Pick<EditorImageUpload, "items" | "retry" | "dismiss">;
}) => {
  const t = useTranslations("richTextEditor.image");
  const { items, retry, dismiss } = upload;

  return (
    // The region stays mounted so additions are announced.
    <div
      role="status"
      aria-live="polite"
      aria-label={t("statusAria")}
      className={items.length ? "border-b border-border" : "sr-only"}
    >
      {items.length ? (
        <ul className="flex flex-col">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex min-h-11 flex-wrap items-center gap-2 px-3 py-1.5 text-sm text-text"
            >
              {item.status === "failed" ? null : (
                <Spinner className="size-4 shrink-0" aria-hidden="true" />
              )}
              <span
                className={
                  item.status === "failed"
                    ? "min-w-0 flex-1 text-error"
                    : "min-w-0 flex-1"
                }
              >
                <StatusLabel item={item} />
              </span>
              {item.status === "uploading" ? (
                <span
                  aria-hidden="true"
                  className="text-xs text-text-muted tabular-nums"
                >
                  {t("uploadingPercent", { percent: item.percent })}
                </span>
              ) : null}
              {item.status === "failed" ? (
                <div className="flex gap-1">
                  {item.retryable ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="min-h-11"
                      onClick={() => retry(item.id)}
                    >
                      {t("retry")}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="min-h-11"
                    onClick={() => dismiss(item.id)}
                  >
                    {t("dismiss")}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};
