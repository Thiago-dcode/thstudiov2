"use client";

import {
  ALLOWED_IMAGE_FILE_TYPES,
  MAX_IMAGE_UPLOAD_BYTES,
} from "@repo/common-lib/constants/limits";
import { ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import {
  ABOUT_PAGE_DESCRIPTION_MAX_CHARS,
  ABOUT_PAGE_TITLE_MAX_LENGTH,
} from "@repo/common-lib/constants/validation";
import type { AboutPage } from "@repo/common-lib/types/about-page";
import { toRichTextHtml } from "@repo/common-lib/utils/rich-text";
import { Errors } from "@repo/ui/components/custom/errors";
import { FileInput } from "@repo/ui/components/custom/file-input";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/shadcn/dialog";
import {
  FileInputProvider,
  useInputFile,
} from "@repo/ui/contexts/file.provider";
import { usePreviewUrls } from "@repo/ui/hooks/usePreviewUrls";
import { cn } from "@repo/ui/lib/utils";
import { Pencil, Plus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useRouter } from "@/i18n/navigation";
import FormComponent from "@/lib/components/form-component";
import { MenuBar } from "@/lib/components/rich-text-editor/menu-bar/menu-bar";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { useUserMetrics } from "@/modules/users/providers/user-metrics.provider";
import {
  createAboutPageAction,
  updateAboutPageAction,
} from "../server-actions/create-update-about-page.action";

export const CreateOrUpdateAboutPage = ({
  currentAboutPage,
  variant = "primary",
  openFromQuery = false,
}: {
  currentAboutPage?: AboutPage;
  variant?:
    | "primary"
    | "outline"
    | "default"
    | "secondary"
    | "ghost"
    | "link"
    | "base"
    | "destructive";
  /** When true, `?open=1` opens this dialog (and clears the query). */
  openFromQuery?: boolean;
}) => {
  const t = useTranslations("atelier.about.form");
  const router = useRouter();
  const searchParams = useSearchParams();
  const openParam = searchParams.get("open");
  const { refresh: refreshMetrics } = useUserMetrics();
  const [open, setOpen] = useState(false);
  const {
    handleSubmit,
    isPending,
    success,
    errors,
    deleteInputErrorProperty,
    inputErrors,
    reset,
    cleanErrors,
  } = useHandleAction({
    action: async (formData) => {
      if (!currentAboutPage) {
        return await createAboutPageAction(formData);
      }
      return await updateAboutPageAction(currentAboutPage.id, formData);
    },
    afterAction: async (result) => {
      if (result.data) {
        setOpen(false);
        // The page is a server component; without a refresh it keeps showing the old about page.
        router.refresh();
        await refreshMetrics();
      }
    },
    beforeAction: async () => {
      reset();
    },
  });

  useEffect(() => {
    if (!openFromQuery || openParam !== "1") return;
    setOpen(true);
    router.replace("/atelier/about");
  }, [openFromQuery, openParam, router]);

  return (
    <Dialog
      open={open}
      onOpenChange={(e) => {
        if (isPending) return;
        if (!e) cleanErrors();
        setOpen(e);
      }}
    >
      <DialogTrigger asChild>
        <Button variant={variant as any} size="sm">
          {!currentAboutPage ? (
            <>
              <Plus className="size-4" /> {t("createButton")}
            </>
          ) : (
            <>
              <Pencil className="size-4" /> {t("editButton")}
            </>
          )}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogTitle>
          {!currentAboutPage ? t("createTitle") : t("updateTitle")}
        </DialogTitle>
        <FormComponent.Container className="">
          <FormComponent.Form onSubmit={handleSubmit}>
            <div className="space-y-1">
              <FileInputProvider
                allowedMimeTypes={ALLOWED_IMAGE_FILE_TYPES}
                maxFileSizeBytes={MAX_IMAGE_UPLOAD_BYTES}
              >
                <PhotoInput
                  defaultUrl={currentAboutPage?.photo || undefined}
                  error={inputErrors?.photo}
                  onChange={() => deleteInputErrorProperty("photo")}
                />
              </FileInputProvider>
            </div>
            <FormComponent.LabelInput
              onChange={() => deleteInputErrorProperty("title")}
              error={inputErrors?.title}
              defaultValue={currentAboutPage?.title || undefined}
              label={t("titleLabel")}
              required={!currentAboutPage}
              name="title"
              maxChars={ABOUT_PAGE_TITLE_MAX_LENGTH}
              id="title"
              type="text"
              placeholder={t("titlePlaceholder")}
            />
            {/* Reads as a plain textarea; "Aa" opens the formatting toolbar. Uncontrolled: the
                dialog unmounts on close, so reopening re-reads `currentAboutPage`. */}
            <FormComponent.RichTextEditor
              name="description"
              maxChars={ABOUT_PAGE_DESCRIPTION_MAX_CHARS}
              label={t("descriptionLabel")}
              placeholder={t("descriptionPlaceholder")}
              error={inputErrors?.description}
              required={!currentAboutPage}
              preset="simple"
              collapsibleToolbar
              // Same padding and type as Textarea.
              contentClassName="min-h-24 px-3.5 py-3 text-base text-text outline-none sm:text-sm"
              allowedTags={ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS}
              defaultValue={toRichTextHtml(
                currentAboutPage?.description,
                ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS,
              )}
              onChange={() => deleteInputErrorProperty("description")}
            >
              <MenuBar.SimpleStarter />
            </FormComponent.RichTextEditor>

            {errors && errors.length > 0 && <Errors errors={errors} />}
            <div className="pt-4">
              <FormComponent.SubmitButton
                isPending={isPending}
                success={success}
              >
                {!currentAboutPage ? t("createSubmit") : t("updateSubmit")}
              </FormComponent.SubmitButton>
            </div>
          </FormComponent.Form>
        </FormComponent.Container>
      </DialogContent>
    </Dialog>
  );
};

const PhotoInput = ({
  defaultUrl,
  error,
  onChange,
}: {
  defaultUrl?: string;
  error?: string;
  onChange?: () => void;
}) => {
  const t = useTranslations("atelier.about.form");
  const { files } = useInputFile();
  const { previewUrls } = usePreviewUrls({
    defaultUrl,
    files,
  });

  return (
    <div
      className={cn("w-full mx-auto p-4 flex items-center gap-4", {
        "flex-col": !previewUrls?.length,
      })}
    >
      <div>
        {previewUrls?.length ? (
          <div className="mt-4 flex flex-col items-center gap-2">
            <h3 className="text-sm font-medium">{t("photoPreview")}</h3>
            <div className="relative aspect-3/4 max-h-[200px] max-w-[150px] sm:max-h-[500px] sm:max-w-[300px] overflow-hidden border-4 border-fg-2">
              <img
                src={previewUrls[0]}
                alt={t("photoPreviewAlt")}
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        ) : (
          <p className="text-sm text-text-muted ">{t("choosePhotoHint")}</p>
        )}
      </div>
      <FileInput
        name="photo"
        id="photo-input"
        error={error}
        onChange={onChange}
      />
    </div>
  );
};
