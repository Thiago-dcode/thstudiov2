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
import { Label } from "@repo/ui/components/shadcn/label";
import {
  FileInputProvider,
  useInputFile,
} from "@repo/ui/contexts/file.provider";
import { usePreviewUrls } from "@repo/ui/hooks/usePreviewUrls";
import { cn } from "@repo/ui/lib/utils";
import { useTranslations } from "next-intl";
import { StickyFormFooter } from "@/app/[locale]/(atelier)/__components/sticky-form-footer";
import { useRouter } from "@/i18n/navigation";
import FormComponent from "@/lib/components/form-component";
import { MenuBar } from "@/lib/components/rich-text-editor/menu-bar/menu-bar";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { useUserMetrics } from "@/modules/users/providers/user-metrics.provider";
import {
  createAboutPageAction,
  updateAboutPageAction,
} from "../server-actions/create-update-about-page.action";

/** Caps the form and its footer at the same width, so Save lines up with the fields. */
const FORM_WIDTH_CLASS = "w-full max-w-5xl";

/**
 * The about page editor, inline on the atelier page: photo on the left, title and bio on the right
 * (stacked on phones). Creates the page on first save, updates it afterwards.
 */
export const CreateOrUpdateAboutPage = ({
  currentAboutPage,
}: {
  currentAboutPage?: AboutPage;
}) => {
  const t = useTranslations("atelier.about.form");
  const router = useRouter();
  const { refresh: refreshMetrics } = useUserMetrics();
  const {
    handleSubmit,
    isPending,
    success,
    errors,
    deleteInputErrorProperty,
    inputErrors,
    reset,
  } = useHandleAction({
    action: async (formData) => {
      if (!currentAboutPage) {
        return await createAboutPageAction(formData);
      }
      return await updateAboutPageAction(currentAboutPage.id, formData);
    },
    afterAction: async (result) => {
      if (result.data) {
        // The page is a server component; refresh so a first save switches the form to update mode.
        router.refresh();
        await refreshMetrics();
      }
    },
    beforeAction: async () => {
      reset();
    },
  });

  return (
    <FormComponent.Form onSubmit={handleSubmit} className="relative">
      <div
        className={cn(
          FORM_WIDTH_CLASS,
          "flex flex-col gap-8 tablet:flex-row tablet:items-start",
        )}
      >
        <FileInputProvider
          allowedMimeTypes={ALLOWED_IMAGE_FILE_TYPES}
          maxFileSizeBytes={MAX_IMAGE_UPLOAD_BYTES}
        >
          <PhotoInput
            defaultUrl={currentAboutPage?.photo || undefined}
            error={inputErrors?.photo}
            onChange={() => deleteInputErrorProperty("photo")}
            disabled={isPending}
          />
        </FileInputProvider>

        <div className="flex min-w-0 flex-1 flex-col gap-5">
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
            disabled={isPending}
          />
          {/* Reads as a plain textarea; "Aa" opens the formatting toolbar. */}
          <FormComponent.RichTextEditor
            name="description"
            maxChars={ABOUT_PAGE_DESCRIPTION_MAX_CHARS}
            label={t("descriptionLabel")}
            placeholder={t("descriptionPlaceholder")}
            error={inputErrors?.description}
            required={!currentAboutPage}
            preset="simple"
            collapsibleToolbar
            // Same padding and type as Textarea, about eight rows tall: a bio is the longest text here.
            contentClassName="min-h-48 px-3.5 py-3 text-base text-text outline-none sm:text-sm"
            allowedTags={ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS}
            defaultValue={toRichTextHtml(
              currentAboutPage?.description,
              ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS,
            )}
            onChange={() => deleteInputErrorProperty("description")}
            disabled={isPending}
          >
            <MenuBar.SimpleStarter />
          </FormComponent.RichTextEditor>

          {errors && errors.length > 0 && <Errors errors={errors} />}
        </div>
      </div>

      <StickyFormFooter>
        <div className={cn(FORM_WIDTH_CLASS, "flex justify-end")}>
          <FormComponent.SubmitButton isPending={isPending} success={success}>
            {!currentAboutPage ? t("createSubmit") : t("updateSubmit")}
          </FormComponent.SubmitButton>
        </div>
      </StickyFormFooter>
    </FormComponent.Form>
  );
};

/**
 * A 3:4 portrait slot. Empty, the whole slot is the dropzone; with a photo, the same input shrinks
 * to an icon on the image. It is one element either way, so the chosen file stays in the native
 * input the form submits.
 */
const PhotoInput = ({
  defaultUrl,
  error,
  onChange,
  disabled,
}: {
  defaultUrl?: string;
  error?: string;
  onChange?: () => void;
  disabled?: boolean;
}) => {
  const t = useTranslations("atelier.about.form");
  const { files } = useInputFile();
  const { previewUrls } = usePreviewUrls({ defaultUrl, files });
  const previewUrl = previewUrls?.[0];

  return (
    <div className="flex w-full shrink-0 flex-col gap-2 tablet:w-64">
      <Label className="text-sm font-medium">{t("photoAlt")}</Label>
      <div className="relative w-full">
        {previewUrl ? (
          <div className="relative aspect-3/4 w-full overflow-hidden bg-fg">
            <img
              src={previewUrl}
              alt={t("photoPreviewAlt")}
              className="h-full w-full object-cover"
            />
          </div>
        ) : null}
        <div className={cn(previewUrl && "absolute top-2 right-2 z-10 size-9")}>
          <FileInput
            name="photo"
            id="photo-input"
            onChange={onChange}
            disabled={disabled}
            className={
              previewUrl
                ? "size-9 min-h-0 gap-0 border border-solid border-fg-2 bg-bg/80 p-0 backdrop-blur-sm hover:bg-bg [&_svg]:size-4 [&_svg]:text-text"
                : "aspect-3/4"
            }
            labelContent={
              previewUrl ? (
                <span className="sr-only">{t("changePhoto")}</span>
              ) : undefined
            }
          />
        </div>
      </div>
      <p className="text-xs text-text-muted">{t("choosePhotoHint")}</p>
      {error && <p className="text-sm text-error">{error}</p>}
    </div>
  );
};
