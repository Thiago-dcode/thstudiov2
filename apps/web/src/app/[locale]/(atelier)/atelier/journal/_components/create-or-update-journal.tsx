"use client";

import type { EnumType } from "@repo/common-lib/constants/enums";
import {
  ALLOWED_IMAGE_FILE_TYPES,
  JOURNAL_MAX_CATEGORIES,
  JOURNAL_MIN_CATEGORIES,
  MAX_IMAGE_UPLOAD_BYTES,
} from "@repo/common-lib/constants/limits";
import type {
  FullJournal,
  TiptapContent,
} from "@repo/common-lib/types/journal";
import { FileInput } from "@repo/ui/components/custom/file-input";
import { InfoTooltip } from "@repo/ui/components/custom/info-tooltip";
import { Button, buttonVariants } from "@repo/ui/components/shadcn/button";
import { Label } from "@repo/ui/components/shadcn/label";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { Switch } from "@repo/ui/components/shadcn/switch";
import {
  FileInputProvider,
  useInputFile,
} from "@repo/ui/contexts/file.provider";
import { usePreviewUrls } from "@repo/ui/hooks/usePreviewUrls";
import { cn } from "@repo/ui/lib/utils";
import { EditorContent } from "@tiptap/react";
import { ArrowLeft, Trash2 } from "lucide-react";
import NextImage from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef } from "react";
import { StickyFormFooter } from "@/app/[locale]/(atelier)/__components/sticky-form-footer";
import { SubmitJournalButton } from "@/app/[locale]/(atelier)/__components/submit-journal-button";
import { Link } from "@/i18n/navigation";
import FormComponent from "@/lib/components/form-component";
import { AppImage } from "@/lib/components/rich-text-editor/extensions/app-image";
import { ImageDetailsPanel } from "@/lib/components/rich-text-editor/image-upload/image-details-panel";
import { ImageUploadStatus } from "@/lib/components/rich-text-editor/image-upload/image-upload-status";
import { useEditorImageUpload } from "@/lib/components/rich-text-editor/image-upload/use-editor-image-upload";
import { MenuBar } from "@/lib/components/rich-text-editor/menu-bar/menu-bar";
import { useAppEditor } from "@/lib/components/rich-text-editor/use-app-editor";
import CategoryCombobox from "@/modules/categories/components/category-combobox";
import { GetCategoriesProvider } from "@/modules/categories/providers/getCategories.provider";
import {
  normalizeTiptapContent,
  useJournal,
} from "@/modules/journals/providers/create-update-journal.provider";
import { JOURNAL_TITLE_MAX_CHARS } from "@/modules/journals/schemas/journal-schemas";

const JOURNAL_PICKABLE_TYPES = [
  "JOURNAL",
] as const satisfies readonly EnumType<"CATEGORY_TYPE">[];

const CoverImageInput = () => {
  const t = useTranslations("atelier.journal.form");
  const errorId = useId();
  const { files, replaceFiles } = useInputFile();
  const {
    journalInput,
    currentJournal,
    setCoverImageFile,
    markRemoveCoverImage,
    deleteInputErrorProperty,
    inputErrors,
    isPending,
  } = useJournal();

  const filesToPreview = files?.length
    ? files
    : journalInput.coverImageFile
      ? journalInput.coverImageFile
      : undefined;
  const { previewUrls } = usePreviewUrls({ files: filesToPreview });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      deleteInputErrorProperty("cover_image");
      setCoverImageFile(file);
    }
  };

  const existingCover = journalInput.removeCoverImage
    ? null
    : currentJournal?.cover_image;
  const coverSrc = previewUrls[0] || existingCover;
  const error = inputErrors?.cover_image;

  const fileInputProps = {
    name: "cover_image",
    id: "journal-cover-image-input",
    onChange: handleFileChange,
    disabled: isPending,
    "aria-invalid": Boolean(error),
    "aria-describedby": error ? errorId : undefined,
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <Label
          htmlFor="journal-cover-image-input"
          className="block text-xs tracking-wide text-text-muted"
        >
          {t("coverImageLabel")}
        </Label>
        <InfoTooltip
          content={<p className="text-sm">{t("coverImageInfo")}</p>}
        />
      </div>

      {!coverSrc ? (
        <div className="flex w-full max-w-md flex-col gap-2">
          <FileInput {...fileInputProps} className="aspect-[16/9]" />
          <p className="text-xs! text-text-muted">{t("coverImageHint")}</p>
        </div>
      ) : (
        <div className="surface-card relative w-full max-w-md overflow-hidden">
          <div className="relative aspect-[16/9] w-full overflow-hidden bg-fg">
            <NextImage
              src={coverSrc}
              alt={journalInput.title.trim() || t("coverImageAlt")}
              fill
              unoptimized={coverSrc.startsWith("blob:")}
              sizes="(min-width: 640px) 448px, 100vw"
              className="object-cover"
            />
          </div>
          <div className="absolute top-2 right-2 z-10 flex items-center gap-1.5">
            <div className="size-11">
              <FileInput
                {...fileInputProps}
                className="size-11 min-h-0 gap-0 border border-solid border-fg-2 bg-bg/85 p-0 backdrop-blur-sm hover:bg-bg [&_svg]:size-4 [&_svg]:text-text"
                labelContent={
                  <span className="sr-only">{t("changeCoverImage")}</span>
                }
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={isPending}
              onClick={() => {
                deleteInputErrorProperty("cover_image");
                replaceFiles([]);
                markRemoveCoverImage();
              }}
              aria-label={t("removeCoverImage")}
              className="size-11 border-fg-2 bg-bg/85 text-text backdrop-blur-sm hover:bg-bg hover:text-error"
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}

      {error ? (
        <p id={errorId} className="text-xs text-error">
          {error}
        </p>
      ) : null}
    </div>
  );
};

const JournalBodyEditor = ({
  initialContent,
  journalId,
  disabled,
  error,
  onChange,
}: {
  initialContent: TiptapContent;
  /** The saved journal's id; null on an unsaved one, where images are disabled. */
  journalId: number | null;
  disabled: boolean;
  error?: string;
  onChange: (content: TiptapContent) => void;
}) => {
  const t = useTranslations("atelier.journal");
  const labelId = useId();
  const errorId = useId();
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const imageUpload = useEditorImageUpload({ journalId, disabled });

  const editor = useAppEditor({
    preset: "full",
    extensions: [AppImage, ...imageUpload.extensions],
    content: normalizeTiptapContent(initialContent),
    ariaLabel: t("entryAria"),
    placeholder: t("form.contentPlaceholder"),
    contentClassName: "min-h-72 px-4 py-3 text-base text-text outline-none",
    attributes: {
      "aria-labelledby": labelId,
      "aria-invalid": String(Boolean(error)),
      ...(error ? { "aria-describedby": errorId } : {}),
    },
    onUpdate: ({ editor: instance }) => {
      onChangeRef.current(instance.getJSON() as TiptapContent);
    },
  });

  useEffect(() => {
    editor?.setEditable(!disabled, false);
  }, [editor, disabled]);

  const { bindEditor } = imageUpload;
  useEffect(() => {
    bindEditor(editor);
    return () => bindEditor(null);
  }, [editor, bindEditor]);

  return (
    <FormComponent.Field>
      <div className="flex items-center gap-1.5">
        <Label
          id={labelId}
          onClick={() => editor?.commands.focus()}
          className="block text-xs tracking-wide text-text-muted"
        >
          {t("form.contentLabel")}{" "}
          <span className="span-label text-red-500">*</span>
        </Label>
      </div>

      <div className="input-surface w-full">
        {editor ? (
          // Sticky inside the page's scroll area: the toolbar (and the upload status / image panel
          // under it) stays reachable while writing a long entry. Opaque so text doesn't show
          // through; under the saving overlay (z-10). The negative top cancels the scroll
          // container's padding (AdminPageContainer `p-4 sm:p-6`), which sticky offsets by, so it
          // pins flush to the top edge with no gap for text to scroll through.
          <fieldset
            disabled={disabled}
            className="sticky -top-4 z-[5] min-w-0 bg-fg sm:-top-6"
          >
            <MenuBar editor={editor}>
              {/* <MenuBar.Spacer /> */}
              <MenuBar.Blocks blocks={["paragraph", 1, 2, 3]} />
              <MenuBar.Divider />
              <MenuBar.Bold />
              <MenuBar.Italic />
              <MenuBar.Strike />
              <MenuBar.Link />
              <MenuBar.Divider />
              <MenuBar.Highlight />
              <MenuBar.TextColor />
              <MenuBar.Divider />
              <MenuBar.Lists />
              <MenuBar.Alignment />
              <MenuBar.Divider />
              <MenuBar.Image upload={imageUpload} />
              <MenuBar.HorizontalRule />
              {/* <MenuBar.Spacer /> */}
            </MenuBar>
            <ImageUploadStatus upload={imageUpload} />
            <ImageDetailsPanel
              editor={editor}
              upload={imageUpload}
              disabled={disabled}
            />
          </fieldset>
        ) : (
          <div className="h-12 border-b border-border" />
        )}

        <EditorContent editor={editor} />
      </div>

      {error ? (
        <p id={errorId} className="mt-1 text-xs text-error">
          {error}
        </p>
      ) : null}
    </FormComponent.Field>
  );
};

export const CreateOrUpdateJournal = ({
  defaultJournal,
}: {
  defaultJournal?: FullJournal;
}) => {
  const t = useTranslations("atelier.journal.form");
  const {
    isAdmin,
    journalInput,
    handleSubmit,
    handleSetFormData,
    inputErrors,
    deleteInputErrorProperty,
    isPending,
    currentJournal,
    editorRevision,
    coverRevision,
    setJournal,
    syncSavedJournal,
    clear,
    setCategorySelected,
    removeCategorySelected,
  } = useJournal();

  useEffect(() => {
    if (defaultJournal && currentJournal?.id !== defaultJournal.id) {
      setJournal(defaultJournal);
    } else if (defaultJournal && currentJournal !== defaultJournal) {
      syncSavedJournal(defaultJournal);
    }
    if (!defaultJournal && currentJournal) {
      clear();
    }
  }, [defaultJournal, currentJournal, setJournal, syncSavedJournal, clear]);

  const isRouteSynced = defaultJournal
    ? currentJournal?.id === defaultJournal.id
    : !currentJournal;
  const routeKey = defaultJournal ? `edit-${defaultJournal.id}` : "create";
  const editorKey = `editor-${routeKey}-${editorRevision}`;
  const coverKey = `cover-${routeKey}-${coverRevision}`;

  return (
    <FormComponent.Container className="flex-1">
      <FormComponent.Form onSubmit={handleSubmit} className="relative flex-1">
        {isPending ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-bg/70 backdrop-blur-[2px]">
            <Spinner className="size-10 text-text" />
          </div>
        ) : null}

        <div className="flex w-full max-w-4xl flex-col gap-6">
          <FormComponent.LabelInput
            id="journal-title"
            name="title"
            type="text"
            required
            maxChars={JOURNAL_TITLE_MAX_CHARS}
            label={t("titleLabel")}
            placeholder={t("titlePlaceholder")}
            value={journalInput.title}
            error={inputErrors?.title}
            disabled={isPending}
            onChange={(e) => {
              deleteInputErrorProperty("title");
              handleSetFormData("title", e.target.value);
            }}
          />

          <FileInputProvider
            key={coverKey}
            allowedMimeTypes={ALLOWED_IMAGE_FILE_TYPES}
            maxFileSizeBytes={MAX_IMAGE_UPLOAD_BYTES}
          >
            <CoverImageInput />
          </FileInputProvider>

          {isRouteSynced ? (
            <JournalBodyEditor
              key={editorKey}
              initialContent={normalizeTiptapContent(journalInput.content)}
              journalId={defaultJournal?.id ?? null}
              disabled={isPending}
              error={inputErrors?.content}
              onChange={(content) => {
                deleteInputErrorProperty("content");
                handleSetFormData("content", content);
              }}
            />
          ) : (
            <div className="input-surface w-full">
              <div className="h-12 border-b border-border" />
              <div className="min-h-72" />
            </div>
          )}

          <div className="w-full max-w-xl space-y-2">
            <div className="flex items-center gap-2">
              <Label className="text-xs tracking-wide text-text-muted">
                {t("categoriesLabel")}{" "}
                <span className="span-label text-red-500">*</span>
              </Label>
              <InfoTooltip
                content={<p className="text-sm">{t("categoriesInfo")}</p>}
              />
              <span
                className={cn(
                  "text-xs text-text-muted tabular-nums",
                  journalInput.categories.length === JOURNAL_MAX_CATEGORIES &&
                    "text-text",
                  (journalInput.categories.length < JOURNAL_MIN_CATEGORIES ||
                    journalInput.categories.length > JOURNAL_MAX_CATEGORIES) &&
                    "text-error",
                )}
              >
                {journalInput.categories.length}/{JOURNAL_MAX_CATEGORIES}
              </span>
            </div>
            <GetCategoriesProvider
              initialCategories={journalInput.categories}
              syncSelected={journalInput.categories}
              maxSelections={JOURNAL_MAX_CATEGORIES}
              leavesOnly
              types={JOURNAL_PICKABLE_TYPES}
              includeInternalOnly={isAdmin}
            >
              <CategoryCombobox
                selectCategory={(category) => {
                  deleteInputErrorProperty("category_ids");
                  setCategorySelected(category);
                }}
                removeCategory={(category) => {
                  deleteInputErrorProperty("category_ids");
                  removeCategorySelected(category);
                }}
              />
            </GetCategoriesProvider>
            {inputErrors?.category_ids ? (
              <p className="text-xs text-error">{inputErrors.category_ids}</p>
            ) : null}
          </div>

          <section
            aria-labelledby="journal-visibility-heading"
            className="surface-card flex flex-col gap-4 p-4 sm:p-5"
          >
            <h2
              id="journal-visibility-heading"
              className="text-sm! font-medium! text-text"
            >
              {t("visibilitySectionTitle")}
            </h2>

            <div className="flex items-center justify-between gap-4">
              <div className="flex flex-col gap-0.5">
                <Label
                  htmlFor="journal-is-active"
                  className="text-sm font-medium text-text cursor-pointer"
                >
                  {t("publishLabel")}
                </Label>
                <p
                  id="journal-is-active-hint"
                  className="text-xs! text-text-muted"
                >
                  {t("publishInfo")}
                </p>
              </div>
              <Switch
                id="journal-is-active"
                checked={journalInput.is_active}
                disabled={isPending}
                aria-describedby="journal-is-active-hint"
                onCheckedChange={(checked) => {
                  deleteInputErrorProperty("is_active");
                  handleSetFormData("is_active", checked);
                }}
              />
            </div>

            {isAdmin ? (
              <div className="flex items-center justify-between gap-4 border-t border-border pt-4">
                <div className="flex flex-col gap-0.5">
                  <Label
                    htmlFor="journal-is-official"
                    className="text-sm font-medium text-text cursor-pointer"
                  >
                    {t("officialLabel")}
                  </Label>
                  <p
                    id="journal-is-official-hint"
                    className="text-xs! text-text-muted"
                  >
                    {t("officialInfo")}
                  </p>
                </div>
                <Switch
                  id="journal-is-official"
                  checked={journalInput.is_official}
                  disabled={isPending}
                  aria-describedby="journal-is-official-hint"
                  onCheckedChange={(checked) => {
                    deleteInputErrorProperty("is_official");
                    handleSetFormData("is_official", checked);
                  }}
                />
              </div>
            ) : null}
          </section>
        </div>

        <div aria-hidden="true" className="min-h-3 flex-1 sm:min-h-7" />

        <StickyFormFooter className="mt-0 sm:mt-0">
          <div className="flex items-center justify-between gap-3">
            <Link
              href="/atelier/journal"
              className={cn(
                buttonVariants({ variant: "ghost", size: "sm" }),
                "min-h-11 gap-2 px-3",
              )}
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>{t("backToList")}</span>
            </Link>

            <SubmitJournalButton />
          </div>
        </StickyFormFooter>
      </FormComponent.Form>
    </FormComponent.Container>
  );
};
