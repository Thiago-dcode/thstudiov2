"use client";

import type { CategoryBase } from "@repo/common-lib/types/category";
import type { LocationInput } from "@repo/common-lib/types/location";
import type { Media } from "@repo/common-lib/types/media";
import { artistMediaPath } from "@repo/common-lib/utils/artist-path";
import { MediaHelper } from "@repo/common-lib/utils/media";
import { toast } from "@repo/ui/sonner";
import { format } from "date-fns";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { clientEnv } from "@/env/client";
import { useMedia } from "@/modules/media/providers/media.provider";
import {
  categoryIds,
  draftDiffersFromSaved,
  draftFromMedia,
  type EditableTextField,
  type MediaDraft,
} from "@/modules/media/utils/media-draft";
import { useUserData } from "@/modules/users/providers/user-data.provider";
import type { MediaTabs } from "./media-tab";

/** What the cover looked like when a change was queued, to tell a landed change from a refused one. */
export type PendingCover = Pick<Media, "thumbnail" | "thumbnail_time_seconds">;

/**
 * The storage object an asset URL points at, without its query. The page and the notification
 * may sign the same key differently, so whole URLs can differ while the cover has not moved.
 */
function assetPath(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).pathname;
  } catch {
    return url.split("?")[0] ?? url;
  }
}

/** Whether a landed cover differs from the one queued against: a change, not a refused frame. */
export function coverMoved(pending: PendingCover, landed: Media): boolean {
  return (
    assetPath(landed.thumbnail) !== assetPath(pending.thumbnail) ||
    landed.thumbnail_time_seconds !== pending.thumbnail_time_seconds
  );
}

/**
 * Gives up waiting on the worker after this long; the tile then just shows what it has. Longer
 * than the job's whole retry ladder (~1.5min of backoff while the row is busy), so a change that
 * was only waiting its turn still lands while the editor is watching.
 */
export const COVER_PENDING_TIMEOUT_MS = 3 * 60 * 1000;

/**
 * A cover change the caller tracks itself (its tile spinner, the updated / refused toast, the
 * timeout), so it outlives this editor. The drawer still shows it and picks up the landed cover.
 */
export type CoverTracking = {
  pendingCover: PendingCover | null;
  onQueued: (cover: PendingCover) => void;
};

export type UseMediaEditorOptions = {
  media: Media;
  /** For the media's public URL. */
  username: string;
  /** Called after a confirmed delete, before `onDeleted`. The caller owns the drawer. */
  closeDrawer: () => void;
  /** The media was deleted from the drawer. */
  onDeleted?: (media: Media) => void;
  /** Without it, the editor tracks a cover change itself, for as long as it is mounted. */
  coverTracking?: CoverTracking;
};

/**
 * Everything the media editor drawer holds: the saved state, the draft in the media provider,
 * the save / AI / cover / delete flows and the drawer's own UI state. Only `EditMediaProvider`
 * calls it; everything else reads it through `useEditMedia`.
 */
export function useMediaEditor({
  media,
  username,
  closeDrawer,
  onDeleted,
  coverTracking,
}: UseMediaEditorOptions) {
  const t = useTranslations("atelier.media.card");
  // What the server has — updated only when a save or AI run lands. Unsaved edits live in the
  // provider's upload entry (the draft), never in here.
  const [savedMedia, setSavedMedia] = useState(media);
  const [isEditing, setIsEditing] = useState(false);
  const [activeTab, setActiveTab] = useState<MediaTabs>("overall");
  const [showDiscardDialog, setShowDiscardDialog] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [urlCopied, setUrlCopied] = useState(false);
  const [isCoverDialogOpen, setIsCoverDialogOpen] = useState(false);
  const [ownPendingCover, setPendingCover] = useState<PendingCover | null>(
    null,
  );
  const pendingCover = coverTracking
    ? coverTracking.pendingCover
    : ownPendingCover;
  const { aiCreditsInfo } = useUserData();
  const {
    upsertMediaUpload,
    removeMediaUpload,
    mediaUploads,
    uploadSingleMedia,
    generateSeoSingleMedia,
    deleteSingleMedia,
    generateUniqueMediaId,
  } = useMedia();

  const currentMediaUpload = useMemo(
    () =>
      mediaUploads.find(
        (m) => m.id === savedMedia.id || m.data?.id === savedMedia.id,
      ),
    [mediaUploads, savedMedia.id],
  );

  // The page re-rendered with the server's row (e.g. after a batch edit that left a draft alone).
  useEffect(() => {
    setSavedMedia((prev) => (prev === media ? prev : { ...prev, ...media }));
  }, [media]);

  // A save or AI run landed: that is the new saved state. The notification's media carries no
  // categories, so a save that changed them has to bring its own — otherwise the saved set would
  // read as the old one until the page next re-renders.
  const landedMedia = currentMediaUpload?.data;
  const savedCategories = currentMediaUpload?.input.categories;
  useEffect(() => {
    if (!landedMedia) return;
    setSavedMedia((prev) => ({
      ...prev,
      ...landedMedia,
      ...(savedCategories && { categories: savedCategories }),
    }));
  }, [landedMedia, savedCategories]);

  // Once `data` lands the entry is a record of what was saved, not a draft: its input is stale.
  const draft =
    currentMediaUpload &&
    !currentMediaUpload.data &&
    !currentMediaUpload.deleted
      ? currentMediaUpload.input
      : null;
  const hasUnsavedChanges = !!draft && draftDiffersFromSaved(draft, savedMedia);

  const inputErrors = currentMediaUpload?.error?.inputErrors;

  // The row's own status counts too: a media parked in UPLOADING / UPDATING / GENERATING_METADATA
  // by a job this tab never started (page load, another tab, a realtime upsert) has no upload
  // entry, so the upload state alone would leave it clickable while it is still processing.
  const isPending =
    !!currentMediaUpload?.pending ||
    MediaHelper.isLoading(savedMedia) ||
    (currentMediaUpload?.data
      ? MediaHelper.isLoading(currentMediaUpload.data)
      : false);

  // AI Credits calculation — weighted by this media's type, so a video (cost 3) is correctly
  // blocked when only 1-2 credits remain even though `hasCredits` alone would say yes.
  const hasEnoughCredits = aiCreditsInfo.canAfford(savedMedia.media_type);

  // Only a finished video has frames to pick from; an unfinished one has no stored MP4 yet.
  const canChangeCover =
    savedMedia.media_type === "VIDEO" &&
    !!savedMedia.url &&
    !!savedMedia.completed_at &&
    savedMedia.status !== "FAILED";

  const isCoverTracked = !!coverTracking;
  const handleCoverSettled = useCallback(
    (landed: Media | null) => {
      // A tracking caller toasts and clears the change itself; the drawer only takes the cover.
      if (!isCoverTracked) {
        if (pendingCover && landed) {
          if (coverMoved(pendingCover, landed))
            toast.success(t("coverUpdated"));
          else toast.error(t("coverRejected"));
        }
        setPendingCover(null);
      }
      if (landed) setSavedMedia((prev) => ({ ...prev, ...landed }));
    },
    [isCoverTracked, pendingCover, t],
  );

  const onCoverQueued = coverTracking?.onQueued;
  const handleCoverQueued = useCallback(() => {
    const cover = {
      thumbnail: savedMedia.thumbnail,
      thumbnail_time_seconds: savedMedia.thumbnail_time_seconds,
    };
    if (onCoverQueued) onCoverQueued(cover);
    else setPendingCover(cover);
  }, [onCoverQueued, savedMedia.thumbnail, savedMedia.thumbnail_time_seconds]);

  const handleGenerateSeo = useCallback(async () => {
    if (!savedMedia.user_id || !savedMedia.id || !hasEnoughCredits) return;
    // Always show the SEO tab when generating
    setActiveTab("seo");
    await generateSeoSingleMedia(savedMedia);
  }, [savedMedia, generateSeoSingleMedia, hasEnoughCredits]);

  // Format date - use updated_at if available, otherwise fallback to created_at
  const formattedDate = useMemo(() => {
    const dateValue = savedMedia.updated_at || savedMedia.created_at;
    if (!dateValue) return null;
    try {
      return format(new Date(dateValue), "MMM d, yyyy");
    } catch {
      return null;
    }
  }, [savedMedia.updated_at, savedMedia.created_at]);

  // Stamped by the AI metadata job; null until it has run once.
  const formattedMetadataDate = useMemo(() => {
    if (!savedMedia.seo_generated_at) return null;
    try {
      return format(new Date(savedMedia.seo_generated_at), "MMM d, yyyy");
    } catch {
      return null;
    }
  }, [savedMedia.seo_generated_at]);

  const mediaPublicPath = savedMedia.public_id
    ? artistMediaPath(username, savedMedia.public_id)
    : null;
  const mediaPublicUrl = useMemo(() => {
    if (!mediaPublicPath || !username) return null;
    return new URL(mediaPublicPath, clientEnv.NEXT_PUBLIC_APP_URL).href;
  }, [mediaPublicPath, username]);

  const handleCopyUrl = useCallback(async () => {
    if (!mediaPublicUrl) return;
    try {
      await navigator.clipboard.writeText(mediaPublicUrl);
      setUrlCopied(true);
      toast.success(t("urlCopied"));
      window.setTimeout(() => setUrlCopied(false), 2000);
    } catch {
      toast.error(t("urlCopyFailed"));
    }
  }, [mediaPublicUrl, t]);

  const discardDraft = () => {
    if (draft && currentMediaUpload) {
      removeMediaUpload(currentMediaUpload.unique_id);
    }
    setIsEditing(false);
    setShowDiscardDialog(false);
  };

  // Only ask when there is something to lose — after a save, or with no edits, just leave.
  const handleCancel = () => {
    if (hasUnsavedChanges) {
      setShowDiscardDialog(true);
      return;
    }
    discardDraft();
  };

  const handleUpdate = async () => {
    if (!currentMediaUpload || !hasUnsavedChanges) return;
    await uploadSingleMedia(currentMediaUpload.unique_id);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // The drawer is portalled, but React still bubbles its submit through the component tree:
    // inside a collection/portfolio editor it would also submit that form.
    e.stopPropagation();
    await handleUpdate();
  };

  const patchDraft = (patch: MediaDraft) => {
    if (!savedMedia.id || !savedMedia.user_id || isPending) return;

    const nextInput = { ...(draft ?? draftFromMedia(savedMedia)), ...patch };

    // Edited back to what is saved: drop the draft, so nothing reads as pending.
    if (!draftDiffersFromSaved(nextInput, savedMedia)) {
      if (draft && currentMediaUpload) {
        removeMediaUpload(currentMediaUpload.unique_id);
      }
      return;
    }

    upsertMediaUpload({
      input: nextInput,
      id: savedMedia.id,
      action: "edit",
      pending: false,
      data: undefined,
      error: undefined,
      previewUrl: savedMedia.thumbnail || undefined,
      unique_id: currentMediaUpload?.unique_id ?? generateUniqueMediaId(),
    });
  };

  // The draft's value when there is one, otherwise the saved one.
  const getFieldValue = (key: EditableTextField): string =>
    String((draft ? draft[key] : savedMedia[key]) ?? "");

  const handleInputChange = (key: EditableTextField, value: string) => {
    if (getFieldValue(key) === value) return;
    patchDraft({ [key]: value });
  };

  /** The place the edit would save: the staged pick when there is one, else the saved place. */
  const stagedLocation =
    draft && "location" in draft
      ? (draft.location ?? null)
      : (savedMedia.location ?? null);

  /** The categories the edit would save: the staged pick when there is one, else the saved ones. */
  const stagedCategories: CategoryBase[] =
    draft && "categories" in draft
      ? (draft.categories ?? [])
      : (savedMedia.categories ?? []);

  const categoriesChanged =
    !!draft &&
    "categories" in draft &&
    categoryIds(draft.categories) !== categoryIds(savedMedia.categories);

  const stagedIsActive =
    draft && "is_active" in draft
      ? draft.is_active !== false
      : savedMedia.is_active;

  const handleLocationChange = (location: LocationInput | null) => {
    patchDraft({ location });
  };

  const handleDelete = async () => {
    const result = await deleteSingleMedia(savedMedia);
    if (result.data) {
      setShowDeleteDialog(false);
      closeDrawer();
      onDeleted?.(savedMedia);
    } else {
      toast.error(result.errors?.[0] ?? t("deleteFailed"));
    }
  };

  const handleTabChange = (value: string) => {
    if (isPending) return;
    setActiveTab(value as MediaTabs);
  };

  return {
    savedMedia,
    currentMediaUpload,
    draft,
    hasUnsavedChanges,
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
    handleUpdate,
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
    showDiscardDialog,
    setShowDiscardDialog,
    showDeleteDialog,
    setShowDeleteDialog,
    isCoverDialogOpen,
    setIsCoverDialogOpen,
  };
}

export type MediaEditor = ReturnType<typeof useMediaEditor>;
