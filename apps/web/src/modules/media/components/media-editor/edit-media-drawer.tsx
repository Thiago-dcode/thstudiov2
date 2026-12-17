"use client";

import { MAX_CATEGORIES_MEDIA } from "@repo/common-lib/constants/limits";
import { MEDIA_DESCRIPTION_MAX_LENGTH } from "@repo/common-lib/constants/validation";
import type { Media } from "@repo/common-lib/types/media";
import { bytesToMB } from "@repo/common-lib/utils/bytes";
import { MediaHelper } from "@repo/common-lib/utils/media";
import { InfoTooltip } from "@repo/ui/components/custom/info-tooltip";
import { Button } from "@repo/ui/components/shadcn/button";
import { Checkbox } from "@repo/ui/components/shadcn/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/shadcn/dialog";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@repo/ui/components/shadcn/drawer";
import { Label } from "@repo/ui/components/shadcn/label";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { cn } from "@repo/ui/lib/utils";
import {
  Check,
  Copy,
  ExternalLink,
  Film,
  Pencil,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect } from "react";
import FormComponent from "@/lib/components/form-component";
import { LocationAutocomplete } from "@/modules/locations/components/location-autocomplete";
import { featureToLocationInput } from "@/modules/locations/location-input";
import { ChangeVideoCoverDialog } from "@/modules/media/components/change-video-cover-dialog";
import { MediaCategoriesPicker } from "@/modules/media/components/media-categories-picker";
import {
  MEDIA_SEO_MAX,
  MEDIA_TITLE_MAX,
} from "@/modules/media/schemas/media-shemas";
import { useSubscribeToUserNotification } from "@/modules/user-notifications/hooks/useSubscribeToUserNotification";
import { useEditMedia } from "./edit-media.provider";
import { MediaDrawerFooter, MediaTab, type MediaTabs } from "./media-tab";
import { COVER_PENDING_TIMEOUT_MS } from "./use-media-editor";

/**
 * Mounted only while a cover change is in flight, so idle cards hold no subscription. The worker
 * notifies on success AND on a refused frame; which one it was shows in whether the cover moved.
 */
function PendingCoverWatcher({
  mediaId,
  onSettled,
}: {
  mediaId: number;
  /** The media from the worker's notification, or `null` when it never came. */
  onSettled: (media: Media | null) => void;
}) {
  useSubscribeToUserNotification({
    callbackId: `media-cover-${mediaId}`,
    createUpdateMediaCallback: (payload) => {
      if (payload.id !== mediaId) return;
      // The cover job only ever notifies a released row. A busy one is some other job's news
      // (an edit, the AI metadata run) and says nothing about the cover yet.
      if (MediaHelper.isLoading(payload)) return;
      onSettled(payload);
    },
  });

  useEffect(() => {
    const timer = window.setTimeout(
      () => onSettled(null),
      COVER_PENDING_TIMEOUT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [onSettled]);

  return null;
}

function DetailField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-text-muted font-semibold uppercase tracking-wide">
        {label}
      </Label>
      {children}
    </div>
  );
}

/**
 * The media editor's side panel (header, preview and edit tabs, footers) and its dialogs (cover,
 * discard, delete), rendered by `EditMediaDrawer`; all the state comes from `useEditMedia`.
 */
function EditMediaDrawerContent() {
  const t = useTranslations("atelier.media.card");
  // One block shared with the search filter, so a card and its filter chip always read the same.
  const tMedia = useTranslations("atelier.media");
  const {
    savedMedia,
    inputErrors,
    isPending,
    aiCreditsInfo,
    hasEnoughCredits,
    canChangeCover,
    pendingCover,
    handleCoverSettled,
    handleCoverQueued,
    handleGenerateSeo,
    formattedDate,
    formattedMetadataDate,
    mediaPublicPath,
    mediaPublicUrl,
    handleCopyUrl,
    urlCopied,
    discardDraft,
    handleCancel,
    handleSubmit,
    patchDraft,
    getFieldValue,
    handleInputChange,
    stagedLocation,
    stagedCategories,
    categoriesChanged,
    stagedIsActive,
    handleLocationChange,
    handleDelete,
    handleTabChange,
    isEditing,
    setIsEditing,
    activeTab,
    hasUnsavedChanges,
    showDiscardDialog,
    setShowDiscardDialog,
    showDeleteDialog,
    setShowDeleteDialog,
    isCoverDialogOpen,
    setIsCoverDialogOpen,
  } = useEditMedia();

  const renderEditTabContent = (tab: MediaTabs) => {
    switch (tab) {
      case "overall":
        return (
          <>
            <FormComponent.LabelInput
              id="title"
              name="title"
              label={t("titleLabel")}
              value={getFieldValue("title")}
              onChange={(e) => handleInputChange("title", e.target.value)}
              placeholder={t("titlePlaceholder")}
              maxChars={MEDIA_TITLE_MAX}
              labelClassName="text-sm font-medium text-text"
              error={inputErrors?.title}
              disabled={isPending}
            />
            <FormComponent.LabelTextarea
              id="description"
              name="description"
              label={t("descriptionLabel")}
              value={getFieldValue("description")}
              onChange={(e) => handleInputChange("description", e.target.value)}
              placeholder={t("descriptionPlaceholder")}
              maxChars={MEDIA_DESCRIPTION_MAX_LENGTH}
              rows={6}
              labelClassName="text-sm font-medium text-text"
              error={inputErrors?.description}
              disabled={isPending}
            />
            <div className="space-y-2">
              <LocationAutocomplete
                id="location"
                label={t("locationLabel")}
                labelClassName="text-sm font-medium text-text"
                placeholder={t("locationPlaceholder")}
                selectedLabel={stagedLocation?.formatted}
                onSelect={(feature) => {
                  // An unusable pick is ignored — it must never read as "clear".
                  const location = featureToLocationInput(feature);
                  if (location) handleLocationChange(location);
                }}
                onClear={() => handleLocationChange(null)}
                disabled={isPending}
              />
              <span className="block text-xs text-text-muted">
                {t("locationInfo")}
              </span>
            </div>
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Label className="text-sm font-medium text-text">
                  {t("categoriesLabel")}
                </Label>
                <InfoTooltip
                  content={<p className="text-sm">{t("categoriesInfo")}</p>}
                  openDelay={200}
                  iconClassName="w-3.5 h-3.5"
                />
                <span
                  className={cn(
                    "text-xs text-text-muted tabular-nums",
                    stagedCategories.length >= MAX_CATEGORIES_MEDIA &&
                      "text-text",
                  )}
                >
                  {stagedCategories.length}/{MAX_CATEGORIES_MEDIA}
                </span>
              </div>
              {/* The picker has no disabled state, so a busy media just makes it inert. */}
              <div
                className={cn(
                  isPending && "pointer-events-none select-none opacity-60",
                )}
                aria-busy={isPending}
              >
                <MediaCategoriesPicker
                  selected={stagedCategories}
                  onChange={(categories) => patchDraft({ categories })}
                />
              </div>
              {stagedCategories.length === 0 && (
                <span className="block text-xs text-text-muted">
                  {t("categoriesAiHint")}
                </span>
              )}
              {/* Only once the pick differs from what is saved: the SEO text was written around the
                  old categories, so it is the metadata that is now out of step. */}
              {categoriesChanged && (
                <span className="flex items-start gap-1.5 border-l-2 border-border-em pl-2 text-xs leading-relaxed text-text">
                  <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  {t("categoriesRegenerateHint")}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="media-is-active"
                checked={stagedIsActive}
                onCheckedChange={(checked) =>
                  patchDraft({ is_active: checked === true })
                }
                disabled={isPending}
              />
              <Label
                htmlFor="media-is-active"
                className="cursor-pointer text-sm font-medium text-text"
              >
                {t("activeLabel")}
              </Label>
              <InfoTooltip
                content={<p className="text-sm">{t("activeInfo")}</p>}
                openDelay={200}
                iconClassName="w-3.5 h-3.5"
              />
            </div>
          </>
        );
      case "seo":
        return (
          <>
            <FormComponent.LabelInput
              id="seo_title"
              name="seo_title"
              label={t("seoTitleLabel")}
              value={getFieldValue("seo_title")}
              onChange={(e) => handleInputChange("seo_title", e.target.value)}
              placeholder={t("seoTitlePlaceholder")}
              maxChars={MEDIA_SEO_MAX}
              labelClassName="text-sm font-medium text-text"
              extraInfo={t("seoTitleInfo")}
              error={inputErrors?.seo_title}
              disabled={isPending}
            />
            <FormComponent.LabelTextarea
              id="seo_description"
              name="seo_description"
              label={t("seoDescriptionLabel")}
              value={getFieldValue("seo_description")}
              onChange={(e) =>
                handleInputChange("seo_description", e.target.value)
              }
              placeholder={t("seoDescriptionPlaceholder")}
              maxChars={MEDIA_SEO_MAX}
              rows={5}
              labelClassName="text-sm font-medium text-text"
              extraInfo={t("seoDescriptionInfo")}
              error={inputErrors?.seo_description}
              disabled={isPending}
            />
            <FormComponent.LabelInput
              id="seo_alt"
              name="seo_alt"
              label={t("altTextLabel")}
              value={getFieldValue("seo_alt")}
              onChange={(e) => handleInputChange("seo_alt", e.target.value)}
              placeholder={t("altTextPlaceholder")}
              maxChars={MEDIA_SEO_MAX}
              labelClassName="text-sm font-medium text-text"
              extraInfo={t("altTextInfo")}
              error={inputErrors?.seo_alt}
              disabled={isPending}
            />
            <div className="space-y-2">
              <Label className="text-sm font-medium text-text">
                {t("filenameLabel")}
              </Label>
              <p className="text-xs font-mono text-text bg-fg-2 px-3 py-2 break-all">
                {savedMedia.seo_filename}
              </p>
              <p className="text-xs text-text-muted">{t("filenameInfo")}</p>
            </div>
          </>
        );
    }
  };

  const renderPreviewTabContent = (tab: MediaTabs) => {
    switch (tab) {
      case "overall":
        return (
          <>
            {savedMedia.title && (
              <DetailField label={t("titleLabel")}>
                <p className="text-sm text-text leading-relaxed">
                  {savedMedia.title}
                </p>
              </DetailField>
            )}
            {savedMedia.description && (
              <DetailField label={t("descriptionLabel")}>
                <p className="text-sm text-text leading-relaxed whitespace-pre-wrap">
                  {savedMedia.description}
                </p>
              </DetailField>
            )}
            {savedMedia.location && (
              <DetailField label={t("locationLabel")}>
                <p className="text-sm text-text">
                  {savedMedia.location.formatted}
                </p>
              </DetailField>
            )}
            {!!savedMedia.categories?.length && (
              <DetailField label={t("categoriesLabel")}>
                <p className="text-sm text-text">
                  {savedMedia.categories.map((c) => c.name).join(", ")}
                </p>
              </DetailField>
            )}
            {/* Short facts pair up so the panel isn't one long column on a phone. */}
            <div className="grid grid-cols-2 gap-x-4 gap-y-6">
              {savedMedia.media_type && (
                <DetailField label={t("typeLabel")}>
                  <p className="text-sm text-text">
                    {tMedia(`mediaType.${savedMedia.media_type}`)}
                  </p>
                </DetailField>
              )}
              {savedMedia.compression_level && (
                <DetailField label={t("compressionLabel")}>
                  <p className="text-sm text-text">
                    {tMedia(`compressionLevel.${savedMedia.compression_level}`)}
                  </p>
                </DetailField>
              )}
              {savedMedia.bytes != null && savedMedia.bytes > 0 && (
                <DetailField label={t("sizeLabel")}>
                  <p className="text-sm text-text">
                    {bytesToMB(savedMedia.bytes).toFixed(2)} MB
                  </p>
                </DetailField>
              )}
              {formattedDate && (
                <DetailField label={t("lastUpdated")}>
                  <p className="text-sm text-text">{formattedDate}</p>
                </DetailField>
              )}
              {canChangeCover && (
                <DetailField label={t("coverLabel")}>
                  {pendingCover ? (
                    <p
                      role="status"
                      className="flex items-center gap-2 text-sm text-text-muted"
                    >
                      <Spinner className="size-3.5" />
                      {t("coverPending")}
                    </p>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-9 px-3"
                      onClick={() => setIsCoverDialogOpen(true)}
                      disabled={isPending}
                    >
                      <Film className="size-3.5" aria-hidden />
                      {t("coverChange")}
                    </Button>
                  )}
                </DetailField>
              )}
              <DetailField label={t("visibilityLabel")}>
                <p className="text-sm text-text">
                  {savedMedia.is_active
                    ? t("visibilityActive")
                    : t("visibilityInactive")}
                </p>
              </DetailField>
              {formattedMetadataDate && (
                <DetailField label={t("metadataGeneratedLabel")}>
                  <p className="text-sm text-text">{formattedMetadataDate}</p>
                </DetailField>
              )}
            </div>
            {mediaPublicUrl && (
              <DetailField label={t("urlLabel")}>
                <div className="flex items-center bg-fg-2">
                  <p
                    className="min-w-0 flex-1 truncate px-3 py-2 text-xs font-mono text-text"
                    title={mediaPublicUrl}
                  >
                    {mediaPublicUrl}
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="shrink-0 focus-visible:ring-2 focus-visible:ring-border-em focus-visible:outline-none"
                    onClick={handleCopyUrl}
                    aria-label={urlCopied ? t("urlCopied") : t("copyUrl")}
                  >
                    {urlCopied ? (
                      <Check className="size-3.5" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </Button>
                </div>
              </DetailField>
            )}
          </>
        );
      case "seo":
        return (
          <>
            {savedMedia.seo_title && (
              <DetailField label={t("seoTitleLabel")}>
                <p className="text-sm text-text leading-relaxed">
                  {savedMedia.seo_title}
                </p>
              </DetailField>
            )}
            {savedMedia.seo_description && (
              <DetailField label={t("seoDescriptionLabel")}>
                <p className="text-sm text-text leading-relaxed whitespace-pre-wrap">
                  {savedMedia.seo_description}
                </p>
              </DetailField>
            )}
            {savedMedia.seo_alt && (
              <DetailField label={t("altTextLabel")}>
                <p className="text-sm text-text leading-relaxed">
                  {savedMedia.seo_alt}
                </p>
              </DetailField>
            )}
            <DetailField label={t("filenameLabel")}>
              <p className="text-xs font-mono text-text bg-fg-2 px-3 py-2 break-all">
                {savedMedia.seo_filename}
              </p>
            </DetailField>
          </>
        );
    }
  };

  return (
    <>
      {/* Full-screen on phones, a side panel from `sm`. The height comes from `inset-y-0` alone:
          a fixed box pinned to both edges follows the visible viewport as mobile toolbars show and
          hide, where a viewport-unit height can outgrow it and hide the footer. The shared
          drawer's drag handle is meant for bottom sheets, so it is hidden on this side panel. */}
      <DrawerContent className="inset-y-0 right-0 left-auto mt-0 h-auto max-h-none w-full sm:w-150 sm:max-w-[90vw] [&>div:first-child]:hidden">
        <DrawerHeader className="shrink-0 gap-3 border-b px-4 py-3 text-left sm:px-6">
          <div className="flex min-w-0 items-center justify-between gap-3">
            <DrawerTitle className="flex min-w-0 flex-1 items-center gap-2 text-base!">
              <span className="truncate">
                {isEditing
                  ? t("editMedia")
                  : savedMedia.title ||
                    savedMedia.seo_filename ||
                    t("mediaPreview")}
              </span>
              {!isEditing && mediaPublicPath && (
                <a
                  href={mediaPublicPath}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t("viewPublicPage")}
                  title={t("viewPublicPage")}
                  className="-m-1.5 shrink-0 p-1.5 text-text-muted transition-colors hover:text-text"
                  onClick={(e) => e.stopPropagation()}
                >
                  <ExternalLink className="size-4" />
                </a>
              )}
            </DrawerTitle>
            {!isEditing && (
              <Button
                variant="ghost"
                size="sm"
                className="h-9 shrink-0 px-2.5 text-error hover:bg-error/10 hover:text-error"
                onClick={() => setShowDeleteDialog(true)}
                aria-label={t("delete")}
              >
                <Trash2 className="size-4" />
                <span className="hidden text-xs font-medium sm:inline">
                  {t("delete")}
                </span>
              </Button>
            )}
          </div>
          {isEditing && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="h-9 px-3"
                onClick={handleGenerateSeo}
                disabled={isPending || !hasEnoughCredits}
              >
                {isPending ? (
                  <Spinner />
                ) : (
                  <Sparkles className="size-3.5 shrink-0" />
                )}
                <span className="text-xs font-medium whitespace-nowrap">
                  {t("generateSeo")}
                </span>
              </Button>
              <div className="flex items-center gap-1">
                <span
                  className={cn(
                    "text-xs",
                    hasEnoughCredits
                      ? "text-text-muted"
                      : "text-error font-medium",
                  )}
                >
                  {aiCreditsInfo.consumed}/{aiCreditsInfo.total}
                  {!hasEnoughCredits && t("noCreditsSuffix")}
                </span>
                <InfoTooltip
                  content={
                    hasEnoughCredits
                      ? t("generateSeoTooltip")
                      : t("noCreditsAvailable", {
                          imageCost: aiCreditsInfo.costFor("IMAGE"),
                          videoCost: aiCreditsInfo.costFor("VIDEO"),
                        })
                  }
                  openDelay={200}
                  iconClassName="w-3.5 h-3.5"
                />
              </div>
            </div>
          )}
        </DrawerHeader>
        {isEditing ? (
          <FormComponent.Form
            key={savedMedia.id}
            onSubmit={handleSubmit}
            className="h-auto min-h-0 flex-1 gap-0"
          >
            <MediaTab
              activeTab={activeTab}
              onTabChange={handleTabChange}
              renderTabContent={renderEditTabContent}
              disabled={isPending}
            />
            <MediaDrawerFooter>
              <Button
                type="button"
                onClick={handleCancel}
                variant="outline"
                className="h-11 flex-1 hover:bg-fg-2 hover:text-text sm:h-10"
                disabled={isPending}
              >
                {t("cancel")}
              </Button>
              <Button
                type="submit"
                variant="secondary"
                className="h-11 flex-1 sm:h-10"
                disabled={isPending || !hasUnsavedChanges}
              >
                {isPending ? <Spinner /> : t("saveChanges")}
              </Button>
            </MediaDrawerFooter>
          </FormComponent.Form>
        ) : (
          <>
            <MediaTab
              activeTab={activeTab}
              onTabChange={handleTabChange}
              renderTabContent={renderPreviewTabContent}
            />
            <MediaDrawerFooter>
              <DrawerClose asChild>
                <Button
                  variant="outline"
                  className="h-11 flex-1 hover:bg-fg-2 hover:text-text sm:h-10"
                >
                  {t("close")}
                </Button>
              </DrawerClose>
              <Button
                onClick={() => setIsEditing(true)}
                variant="default"
                className="h-11 flex-1 sm:h-10"
              >
                <Pencil className="size-3.5" />
                {t("edit")}
              </Button>
            </MediaDrawerFooter>
          </>
        )}
      </DrawerContent>

      {canChangeCover && (
        <ChangeVideoCoverDialog
          media={savedMedia}
          open={isCoverDialogOpen}
          onOpenChange={setIsCoverDialogOpen}
          onQueued={handleCoverQueued}
        />
      )}
      {pendingCover && (
        <PendingCoverWatcher
          mediaId={savedMedia.id}
          onSettled={handleCoverSettled}
        />
      )}

      <Dialog open={showDiscardDialog} onOpenChange={setShowDiscardDialog}>
        <DialogContent className="max-w-md z-100">
          <DialogHeader>
            <DialogTitle>{t("discardTitle")}</DialogTitle>
            <DialogDescription>{t("discardBody")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="base" onClick={() => setShowDiscardDialog(false)}>
              {t("keepEditing")}
            </Button>
            <Button variant="default" onClick={discardDraft}>
              {t("discardChanges")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <DialogContent className="max-w-md z-100">
          <DialogHeader>
            <DialogTitle>{t("deleteTitle")}</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-3">
                <p>{t("deleteConfirm")}</p>
                <ul className="space-y-2 list-disc pl-4">
                  <li>{t("deleteWarningMetadata")}</li>
                  <li>{t("deleteWarningUsage")}</li>
                </ul>
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="base"
              onClick={() => setShowDeleteDialog(false)}
              disabled={isPending}
            >
              {t("cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={isPending}
              onClick={handleDelete}
            >
              {isPending ? <Spinner /> : t("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * The editor's side drawer, opened from the context. `children` sit inside the drawer root (the
 * library tile, so its `DrawerTrigger` works); `onOpenChange` lets the tile veto an open (a ghost
 * click after the expand preview closes).
 */
export function EditMediaDrawer({
  children,
  onOpenChange,
}: {
  children?: ReactNode;
  onOpenChange?: (open: boolean) => void;
}) {
  const { isDrawerOpen, setDrawerOpen } = useEditMedia();

  return (
    <Drawer
      direction="right"
      open={isDrawerOpen}
      onOpenChange={onOpenChange ?? setDrawerOpen}
      // vaul's keyboard handling is built for bottom sheets: on phones it writes a pixel height
      // onto the panel when a field is focused and keeps it after the keyboard closes, which
      // pushes the pinned footer below the screen. A full-height side panel doesn't need it.
      repositionInputs={false}
    >
      {children}
      <EditMediaDrawerContent />
    </Drawer>
  );
}
