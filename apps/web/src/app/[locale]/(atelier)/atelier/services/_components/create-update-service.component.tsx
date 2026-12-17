"use client";

import {
  ALLOWED_IMAGE_FILE_TYPES,
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_SERVICE_PRICE,
} from "@repo/common-lib/constants/limits";
import { SERVICE_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import {
  DESCRIPTION_MAX_CHARS,
  ENTITY_TITLE_MAX_LENGTH,
  SERVICE_LIST_ITEM_MAX_LENGTH,
} from "@repo/common-lib/constants/validation";
import type { Portfolio } from "@repo/common-lib/types/portfolio";
import type { FullService } from "@repo/common-lib/types/service";
import { artistServicePath } from "@repo/common-lib/utils/artist-path";
import { FileInput } from "@repo/ui/components/custom/file-input";
import { InfoTooltip } from "@repo/ui/components/custom/info-tooltip";
import { Checkbox } from "@repo/ui/components/shadcn/checkbox";
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@repo/ui/components/shadcn/combobox";
import { Label } from "@repo/ui/components/shadcn/label";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import {
  FileInputProvider,
  useInputFile,
} from "@repo/ui/contexts/file.provider";
import { usePreviewUrls } from "@repo/ui/hooks/usePreviewUrls";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef } from "react";
import { StickyFormFooter } from "@/app/[locale]/(atelier)/__components/sticky-form-footer";
import { SubmitServiceButton } from "@/app/[locale]/(atelier)/__components/submit-service-button";
import { DynamicListInput } from "@/lib/components/dynamic-list-input";
import FormComponent from "@/lib/components/form-component";
import { PermalinkInfo } from "@/lib/components/permalink-note";
import { MenuBar } from "@/lib/components/rich-text-editor/menu-bar/menu-bar";
import { SlugPreview } from "@/lib/components/slug-preview";
import { useMainNav } from "@/lib/providers/main-nav.provider";
import { useCreateUpdateService } from "@/modules/services/providers/create-update-service.provider";

export const CreateOrUpdateService = ({
  defaultService,
  portfolios,
}: {
  defaultService?: FullService;
  portfolios: Portfolio[];
}) => {
  const t = useTranslations("atelier.services.form");
  const router = useRouter();
  const {
    currentService,
    setService,
    clear,
    handleSubmit,
    isPending,
    success,
    inputErrors,
    deleteInputErrorProperty,
    readOnly,
    isUpdate,
    serviceInput,
    user,
    notifyFormChange,
    handleThumbnailChange,
    features,
    setFeatures,
    terms,
    setTerms,
    selectedPortfolioId,
    setSelectedPortfolioId,
  } = useCreateUpdateService();

  const { setShrinked } = useMainNav();

  useEffect(() => {
    if (defaultService && currentService?.id !== defaultService.id) {
      setService(defaultService);
    }
    if (!defaultService && currentService) {
      clear();
    }
  }, [clear, currentService, defaultService, setService]);

  useEffect(() => {
    setShrinked(true);
  }, [setShrinked]);

  useEffect(() => {
    if (success) {
      clear();
      router.push("/atelier/services");
      router.refresh();
    }
  }, [clear, router, success]);

  return (
    <FormComponent.Container>
      {readOnly ? (
        <div
          role="status"
          className="mb-6 border border-border/60 bg-fg-2/40 px-4 py-3 text-sm text-text-muted"
        >
          {t("blockedNotice")}
        </div>
      ) : null}
      <FormComponent.Form onSubmit={handleSubmit} className="relative">
        {isPending && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-bg/70 backdrop-blur-[2px]">
            <Spinner className="size-10 text-text" />
          </div>
        )}

        <div
          // One column on every screen, like the portfolio form: thumbnail, then title, then the rest.
          className={`flex w-full max-w-[96rem] flex-col gap-6 ${readOnly ? "pointer-events-none select-none opacity-90" : ""}`}
        >
          <FileInputProvider
            allowedMimeTypes={ALLOWED_IMAGE_FILE_TYPES}
            maxFileSizeBytes={MAX_IMAGE_UPLOAD_BYTES}
          >
            <ThumbnailInput
              defaultUrl={defaultService?.thumbnail || undefined}
              onFileChange={handleThumbnailChange}
              error={inputErrors?.thumbnail}
            />
          </FileInputProvider>

          <div className="space-y-4">
            <div className="space-y-1">
              <FormComponent.LabelInput
                onChange={(e) => {
                  serviceInput.current.title = e.target.value;
                  notifyFormChange();
                  deleteInputErrorProperty("title");
                }}
                defaultValue={serviceInput.current.title}
                error={inputErrors?.title}
                label={t("titleLabel")}
                required={!isUpdate}
                name="title"
                id="title"
                type="text"
                maxChars={ENTITY_TITLE_MAX_LENGTH}
                placeholder={t("titlePlaceholder")}
                extraInfo={
                  currentService?.slug ? (
                    <PermalinkInfo
                      info={t("titleInfo")}
                      label={t("permalinkLabel")}
                      href={artistServicePath(
                        user.username,
                        currentService.slug,
                      )}
                      note={t("permalinkFrozenNote")}
                    />
                  ) : (
                    t("titleInfo")
                  )
                }
              />
              {/* The title decides the permanent public address, so say so before they commit. */}
              {!isUpdate && (
                <>
                  <SlugPreview
                    title={serviceInput.current.title ?? ""}
                    username={user.username}
                    resource="service"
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
              maxChars={DESCRIPTION_MAX_CHARS}
              label={t("descriptionLabel")}
              placeholder={t("descriptionPlaceholder")}
              error={inputErrors?.description}
              preset="simple"
              collapsibleToolbar
              // Same padding and type as Textarea, about four rows tall.
              contentClassName="min-h-24 px-3.5 py-3 text-base text-text outline-none sm:text-sm"
              value={serviceInput.current.description ?? ""}
              allowedTags={SERVICE_DESCRIPTION_ALLOWED_TAGS}
              onChange={(html) => {
                serviceInput.current.description = html;
                notifyFormChange();
                deleteInputErrorProperty("description");
              }}
              disabled={isPending}
            >
              <MenuBar.SimpleStarter />
            </FormComponent.RichTextEditor>
            {portfolios.length > 0 && (
              <PortfolioSelect
                portfolios={portfolios}
                value={selectedPortfolioId}
                onChange={(value) => {
                  notifyFormChange();
                  setSelectedPortfolioId(value);
                }}
              />
            )}

            <div className="grid grid-cols-2 gap-4">
              <FormComponent.LabelInput
                onKeyDown={(e) => {
                  if (e.key === "-" || e.key === "Minus") {
                    e.preventDefault();
                  }
                }}
                onChange={(e) => {
                  if (e.target.value !== "") {
                    const parsed = Number(e.target.value);
                    if (!Number.isNaN(parsed)) {
                      if (parsed < 0) {
                        e.target.value = "0";
                      } else if (parsed > MAX_SERVICE_PRICE) {
                        e.target.value = String(MAX_SERVICE_PRICE);
                      }
                    }
                  }
                  serviceInput.current.price = e.target.value;
                  notifyFormChange();
                  deleteInputErrorProperty("price");
                }}
                onBlur={(e) => {
                  if (e.target.value === "") return;
                  const parsed = Number(e.target.value);
                  if (Number.isNaN(parsed)) return;
                  const rounded = Math.round(Math.max(0, parsed) * 100) / 100;
                  e.target.value = String(rounded);
                  serviceInput.current.price = e.target.value;
                }}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData("text");
                  if (pasted.includes("-")) {
                    e.preventDefault();
                  }
                }}
                defaultValue={serviceInput.current.price}
                error={inputErrors?.price}
                label={t("priceLabel")}
                name="price"
                id="price"
                type="number"
                min="0"
                max={MAX_SERVICE_PRICE}
                step="0.01"
                placeholder="0.00"
                extraInfo={t("priceInfo")}
              />

              <div className="flex flex-col gap-3 pt-5">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="show_price"
                    defaultChecked={serviceInput.current.show_price}
                    onCheckedChange={(checked) => {
                      serviceInput.current.show_price = !!checked;
                      notifyFormChange();
                    }}
                  />
                  <Label
                    htmlFor="show_price"
                    className="text-xs text-text-muted cursor-pointer"
                  >
                    {t("showPrice")}
                  </Label>
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <DynamicListInput
              value={features}
              onChange={(value) => {
                notifyFormChange();
                setFeatures(value);
              }}
              label={t("featuresLabel")}
              placeholder={t("featuresPlaceholder")}
              maxLength={SERVICE_LIST_ITEM_MAX_LENGTH}
            />

            <DynamicListInput
              value={terms}
              onChange={(value) => {
                notifyFormChange();
                setTerms(value);
              }}
              label={t("termsLabel")}
              placeholder={t("termsPlaceholder")}
              maxLength={SERVICE_LIST_ITEM_MAX_LENGTH}
            />
          </div>

          {/* Publishing is the last decision, so it sits at the end of the form. */}
          <div className="flex items-center gap-2">
            <Checkbox
              id="is_active"
              defaultChecked={serviceInput.current.is_active}
              onCheckedChange={(checked) => {
                serviceInput.current.is_active = !!checked;
                notifyFormChange();
              }}
            />
            <Label
              htmlFor="is_active"
              className="text-sm font-normal cursor-pointer"
            >
              {t("active")}
            </Label>
            <InfoTooltip
              content={<p className="text-sm">{t("activeInfo")}</p>}
            />
          </div>
        </div>

        {inputErrors && Object.keys(inputErrors).length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {Object.entries(inputErrors).map(([field, message]) => (
              <span
                key={field}
                className="inline-flex items-center gap-1.5 bg-error/10 px-2.5 py-1 text-xs text-error"
                title={message}
              >
                <span className="size-1.5 bg-error" />
                {field}
              </span>
            ))}
          </div>
        )}

        {!readOnly ? (
          <StickyFormFooter>
            <div className="flex items-center justify-end">
              <SubmitServiceButton />
            </div>
          </StickyFormFooter>
        ) : null}
      </FormComponent.Form>
    </FormComponent.Container>
  );
};

const ThumbnailInput = ({
  defaultUrl,
  onFileChange,
  error,
}: {
  defaultUrl?: string;
  onFileChange: (file: File | undefined) => void;
  error?: string;
}) => {
  const t = useTranslations("atelier.services.form");
  const tPortfolio = useTranslations("atelier.portfolios.form");
  const { files } = useInputFile();
  const { previewUrls } = usePreviewUrls({ defaultUrl, files });
  const previewUrl = previewUrls?.[0];
  const onFileChangeRef = useRef(onFileChange);
  onFileChangeRef.current = onFileChange;

  useEffect(() => {
    onFileChangeRef.current(files?.[0]);
  }, [files]);

  return (
    <div className="space-y-1">
      <Label className="block text-xs tracking-wide text-text-muted">
        {t("thumbnailLabel")}
      </Label>
      {/* Same slot as the portfolio form: 3:2, full width on phones, 320px from phone-lg. */}
      <div className="relative w-full phone-lg:w-80">
        {previewUrl ? (
          <>
            <div className="relative aspect-[3/2] w-full overflow-hidden bg-fg">
              <img
                src={previewUrl}
                alt={t("thumbnailAlt")}
                className="h-full w-full object-cover"
              />
            </div>
            {/* Once there is a thumbnail the dropzone collapses into a small icon on the image. */}
            <div className="absolute top-2 right-2 z-10 size-9">
              <FileInput
                name="thumbnail"
                id="thumbnail-input"
                className="size-9 min-h-0 gap-0 border border-solid border-fg-2 bg-bg/80 p-0 backdrop-blur-sm hover:bg-bg [&_svg]:size-4 [&_svg]:text-text"
                labelContent={
                  <span className="sr-only">
                    {tPortfolio("changeThumbnail")}
                  </span>
                }
              />
            </div>
          </>
        ) : (
          <FileInput
            name="thumbnail"
            id="thumbnail-input"
            className="aspect-[3/2]"
          />
        )}
      </div>
      {error && <p className="text-sm text-error">{error}</p>}
    </div>
  );
};

const PortfolioSelect = ({
  portfolios,
  value,
  onChange,
}: {
  portfolios: Portfolio[];
  value?: number;
  onChange: (value: number | undefined) => void;
}) => {
  const t = useTranslations("atelier.services.form");
  const selectedPortfolio = useMemo(
    () => portfolios.find((p) => p.id === value),
    [portfolios, value],
  );

  return (
    <div className="space-y-1">
      <Label className="block text-xs tracking-wide text-text-muted">
        {t("portfolioLinkLabel")}
      </Label>
      <Combobox
        value={value ? String(value) : null}
        onValueChange={(val) => {
          onChange(val ? Number(val) : undefined);
        }}
      >
        <ComboboxInput
          placeholder={t("portfolioSelectPlaceholder")}
          value={selectedPortfolio?.title ?? ""}
          readOnly
          showClear
        />
        <ComboboxContent>
          <ComboboxList>
            {portfolios.map((portfolio) => (
              <ComboboxItem
                key={portfolio.id}
                value={String(portfolio.id)}
                className="gap-2"
              >
                <div className="size-6 shrink-0 overflow-hidden bg-fg-2">
                  {portfolio.thumbnail ? (
                    <img
                      src={portfolio.thumbnail}
                      alt=""
                      className="size-full object-cover"
                    />
                  ) : (
                    <div className="size-full bg-fg-2-foreground/20" />
                  )}
                </div>
                <span className="line-clamp-1">{portfolio.title}</span>
              </ComboboxItem>
            ))}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      <p className="text-[0.8rem] text-text-muted">{t("portfolioLinkInfo")}</p>
    </div>
  );
};

export default CreateOrUpdateService;
