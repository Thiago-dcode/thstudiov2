"use client";

import {
  ALLOWED_IMAGE_FILE_TYPES,
  MAX_DISCIPLINES_PORTFOLIO,
  MAX_IMAGE_UPLOAD_BYTES,
} from "@repo/common-lib/constants/limits";
import { PORTFOLIO_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import {
  DESCRIPTION_MAX_CHARS,
  ENTITY_TITLE_MAX_LENGTH,
} from "@repo/common-lib/constants/validation";
import { artistPortfolioPath } from "@repo/common-lib/utils/artist-path";
import { FileInput } from "@repo/ui/components/custom/file-input";
import { InfoTooltip } from "@repo/ui/components/custom/info-tooltip";
import { Label } from "@repo/ui/components/shadcn/label";
import {
  FileInputProvider,
  useInputFile,
} from "@repo/ui/contexts/file.provider";
import { usePreviewUrls } from "@repo/ui/hooks/usePreviewUrls";
import { cn } from "@repo/ui/lib/utils";
import { useTranslations } from "next-intl";
import FormComponent from "@/lib/components/form-component";
import { PermalinkInfo } from "@/lib/components/permalink-note";
import { MenuBar } from "@/lib/components/rich-text-editor/menu-bar/menu-bar";
import { SlugPreview } from "@/lib/components/slug-preview";
import { hasVisibleMedia } from "@/lib/utils/visible-media";
import CategoryCombobox from "@/modules/categories/components/category-combobox";

import { GetCategoriesProvider } from "@/modules/categories/providers/getCategories.provider";
import { PortfolioCard } from "@/modules/portfolios/components/portfolio-card";
import { usePortfolio } from "@/modules/portfolios/providers/create-update-portfolio.provider";

/** Disciplines and art styles share one budget in the picker, so one counter covers both. */
const MAX_CATEGORIES = MAX_DISCIPLINES_PORTFOLIO;

const ThumbnailInput = () => {
  const t = useTranslations("atelier.portfolios.form");
  const { files } = useInputFile();
  const {
    portfolioInput,
    handleSetFormData,
    deleteInputErrorProperty,
    inputErrors,
    isPending,
    currentPortfolio,
  } = usePortfolio();

  const filesToPreview =
    files ??
    (portfolioInput.thumbnail instanceof File
      ? portfolioInput.thumbnail
      : undefined);
  const { previewUrls } = usePreviewUrls({ files: filesToPreview });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      deleteInputErrorProperty("thumbnail");
      handleSetFormData("thumbnail", file);
    }
  };

  const thumbnailSrc = previewUrls[0] || currentPortfolio?.thumbnail;
  const previewTitle = portfolioInput.title?.trim() || t("titlePlaceholder");

  const fileInputProps = {
    name: "thumbnail",
    id: "thumbnail-input",
    // The submit reads the file from the provider, not the native input, and the
    // compact input remounts empty once a thumbnail exists, so only the empty slot is required.
    required: !thumbnailSrc,
    onChange: handleFileChange,
    disabled: isPending,
  };

  return (
    <div className="flex flex-col gap-4 phone-lg:flex-row phone-lg:items-start">
      {!thumbnailSrc && (
        <div className="flex w-full flex-col gap-2 phone-lg:w-80">
          {/* Same footprint as the card beside it, so the dropzone reads as the thumbnail slot. */}
          <FileInput {...fileInputProps} className="aspect-[3/2]" />
          <p className="text-xs! text-text-muted">{t("thumbnailHint")}</p>
          <p className="text-xs! text-text-muted">{t("thumbnailSizeHint")}</p>
          {inputErrors?.thumbnail && (
            <p className="text-sm text-error">{inputErrors.thumbnail}</p>
          )}
        </div>
      )}
      {/* Mirrors PortfolioCard.Item so the artist sees exactly what the public grid will show.
          Only once there is a thumbnail: before that, the dropzone alone stands in for it. */}
      {thumbnailSrc && (
        <PortfolioCard className="relative w-full phone-lg:w-80">
          {/* Once there is a thumbnail the dropzone collapses into a small icon on the image. */}
          <div className="absolute top-2 right-2 z-10 size-9">
            <FileInput
              {...fileInputProps}
              className="size-9 min-h-0 gap-0 border border-solid border-fg-2 bg-bg/80 p-0 backdrop-blur-sm hover:bg-bg [&_svg]:size-4 [&_svg]:text-text"
              labelContent={
                <span className="sr-only">{t("changeThumbnail")}</span>
              }
            />
          </div>
          <PortfolioCard.Image
            src={thumbnailSrc}
            alt={previewTitle}
            sizes="(min-width: 640px) 320px, 100vw"
          />
          <PortfolioCard.Details>
            <PortfolioCard.Title
              className={cn(
                "line-clamp-1",
                !portfolioInput.title?.trim() && "text-text-muted",
              )}
            >
              {previewTitle}
            </PortfolioCard.Title>
          </PortfolioCard.Details>
          {inputErrors?.thumbnail && (
            <p className="text-sm text-error">{inputErrors.thumbnail}</p>
          )}
        </PortfolioCard>
      )}
    </div>
  );
};

const FirstStepInputs = () => {
  const t = useTranslations("atelier.portfolios.form");
  const tCard = useTranslations("atelier.common.moduleCard");
  const {
    user,
    portfolioInput,
    handleSetFormData,
    inputErrors,
    deleteInputErrorProperty,
    currentPortfolio,
    isPending,
    setCategorySelected,
    removeCategorySelected,
  } = usePortfolio();

  const categoriesSelected = portfolioInput.categories;

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    deleteInputErrorProperty("title");
    handleSetFormData("title", e.target.value);
  };

  return (
    // Capped so very wide screens don't stretch the fields.
    <div className="flex w-full max-w-[96rem] flex-col gap-6">
      {/* One column on every screen: thumbnail, then title, then description. */}
      <div className="flex flex-col gap-6">
        <div className="flex flex-col">
          <FileInputProvider
            allowedMimeTypes={ALLOWED_IMAGE_FILE_TYPES}
            maxFileSizeBytes={MAX_IMAGE_UPLOAD_BYTES}
          >
            <ThumbnailInput />
          </FileInputProvider>
        </div>

        <div className="min-w-0 flex-1 space-y-4 flex flex-col">
          <div className="space-y-1">
            <FormComponent.LabelInput
              value={portfolioInput.title || ""}
              onChange={(e) => {
                handleTitleChange(e);
              }}
              error={inputErrors?.title}
              label={t("titleLabel")}
              required
              name="title"
              id="title"
              type="text"
              maxChars={ENTITY_TITLE_MAX_LENGTH}
              placeholder={t("titlePlaceholder")}
              extraInfo={
                currentPortfolio?.slug ? (
                  <PermalinkInfo
                    info={t("titleInfo")}
                    label={t("permalinkLabel")}
                    href={artistPortfolioPath(
                      user.username,
                      currentPortfolio.slug,
                    )}
                    note={t("permalinkFrozenNote")}
                    hiddenNote={
                      hasVisibleMedia(currentPortfolio)
                        ? undefined
                        : tCard("hiddenEmpty")
                    }
                  />
                ) : (
                  t("titleInfo")
                )
              }
              disabled={isPending}
            />
            {/* The title decides the permanent public address, so say so before they commit. */}
            {!currentPortfolio && (
              <>
                <SlugPreview
                  title={portfolioInput.title || ""}
                  username={user.username}
                  resource="portfolio"
                />
                <p className="text-xs text-text-muted">
                  {t("titleAddressHint")}
                </p>
              </>
            )}
          </div>

          {/* Reads as a plain textarea; "Aa" opens the formatting toolbar. */}
          <FormComponent.RichTextEditor
            name="description"
            label={t("descriptionLabel")}
            placeholder={t("descriptionPlaceholder")}
            error={inputErrors?.description}
            preset="simple"
            maxChars={DESCRIPTION_MAX_CHARS}
            collapsibleToolbar
            // Same padding and type as Textarea, about six rows tall.
            contentClassName="min-h-36 px-3.5 py-3 text-base text-text outline-none sm:text-sm"
            value={portfolioInput.description ?? ""}
            allowedTags={PORTFOLIO_DESCRIPTION_ALLOWED_TAGS}
            onChange={(html) => {
              deleteInputErrorProperty("description");
              handleSetFormData("description", html);
            }}
            disabled={isPending}
          >
            <MenuBar.SimpleStarter />
          </FormComponent.RichTextEditor>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        {/* A search box with up to three picks doesn't need the full form width. */}
        <div className="w-full max-w-xl space-y-2">
          <div className="flex items-center gap-2">
            <Label className="text-sm font-medium">
              {t("categoriesLabel")}
            </Label>
            <InfoTooltip
              content={
                <p className="text-sm">{t("categoriesVisibilityHint")}</p>
              }
            />
            <span
              className={cn(
                "text-xs text-text-muted tabular-nums",
                categoriesSelected.length >= MAX_CATEGORIES && "text-text",
              )}
            >
              {categoriesSelected.length}/{MAX_CATEGORIES}
            </span>
          </div>
          <GetCategoriesProvider
            initialCategories={currentPortfolio?.categories || []}
            maxSelections={MAX_CATEGORIES}
            leavesOnly
          >
            <CategoryCombobox
              selectCategory={setCategorySelected}
              removeCategory={removeCategorySelected}
            />
          </GetCategoriesProvider>
        </div>

        <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
          <FormComponent.CheckBoxWithLabel
            id="portfolio-is-active"
            label={t("active")}
            checked={portfolioInput.is_active ?? true}
            onCheckedChange={(checked) => {
              deleteInputErrorProperty("is_active");
              handleSetFormData("is_active", checked === true);
            }}
            disabled={isPending}
            extraInfo={<p className="text-sm">{t("activeInfo")}</p>}
          />
        </div>
      </div>
    </div>
  );
};

export default FirstStepInputs;
