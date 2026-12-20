"use client";

import { MAX_COLLECTION_ITEMS } from "@repo/common-lib/constants/limits";
import { COLLECTION_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import type {
  CollectionInput,
  CreateCollectionPayload,
  FullCollection,
  FullCollectionMedia,
} from "@repo/common-lib/types/collection";
import type { Media } from "@repo/common-lib/types/media";
import { isSameRichText } from "@repo/common-lib/utils/rich-text";
import { toast } from "@repo/ui/sonner";
import { useTranslations } from "next-intl";
import {
  createContext,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { requestMilestoneClaim } from "@/lib/analytics/milestones";
import { toastErrorThrottled } from "@/lib/utils/throttled-toast";
import type { UserAuth } from "@/modules/auth/auth.types";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { BoardMediaLandingSync } from "@/modules/media/components/items-board/board-media-landing-sync";
import {
  type BoardMediaEditing,
  useBoardMediaEditing,
} from "@/modules/media/hooks/use-board-media-editing";
import { mergeBoardMedia } from "@/modules/media/utils/board-media";
import { createOrUpdateCollectionAction } from "../server-actions/create-update-collection.action";

/** Builds the single-source-of-truth input from an existing collection (edit) or an empty draft (create). */
function buildCollectionInput(
  user: UserAuth,
  collection?: FullCollection,
): CollectionInput {
  if (!collection) {
    return {
      user_id: user.id,
      media: [],
    };
  }

  return {
    user_id: collection.user_id,
    title: collection.title,
    description: collection.description ?? "",
    is_highlight: collection.is_highlight,
    is_active: collection.is_active,
    media: [...collection.media].sort((a, b) => a.position - b.position),
  };
}

type CollectionContextType = {
  user: UserAuth;
  handleSubmit: (e: React.FormEvent<HTMLFormElement>) => Promise<void>;
  /** Submits the collection without requiring a form submit event (e.g. from a confirmation dialog). */
  submitCollection: () => Promise<void>;
  handleSetFormData: (
    key: keyof CreateCollectionPayload,
    value: string | number | boolean | FullCollectionMedia[],
  ) => void;
  /** Single source of truth for the whole create/update form. */
  collectionInput: CollectionInput;
  setCollectionInput: Dispatch<SetStateAction<CollectionInput>>;
  mediaSelected: FullCollectionMedia[];
  handlePushMediaSelected: (media: Media) => void;
  handleRemoveMediaSelected: (mediaId: number) => void;
  /**
   * Shows a media's newly saved fields on its board tile; its place and position stay. A no-op
   * when the tile already shows them. Landed saves, AI runs and cover changes call it already.
   */
  handleUpdateCollectionMedia: (media: Media) => void;
  /**
   * The board editor's state (loaded records, queued cover changes), kept for the whole draft:
   * the editor pages mount and unmount, this provider doesn't.
   */
  mediaEditing: BoardMediaEditing;
  inputErrors: Record<string, string> | undefined;
  isPending: boolean;
  success: boolean;
  canSubmit: boolean;
  deleteInputErrorProperty: (key: string) => void;
  reset: () => void;
  clear: () => void;
  currentCollection: FullCollection | undefined;
  /** The open collection has edits that aren't saved yet. */
  hasFormChanged: boolean;
  /**
   * The saved collection whose update is in flight; `null` when idle or while creating. It
   * outlives the editor page, so the list can show it saving.
   */
  updatingCollection: { id: number; slug: string; title: string } | null;
  setCollection: (collection: FullCollection) => void;
  mediaItemLimit: number;
  isMediaLimitReached: boolean;
};

const CollectionContext = createContext<CollectionContextType | null>(null);

export const useCollection = () => {
  const context = useContext(CollectionContext);
  if (!context) {
    throw new Error("useCollection must be used within a CollectionProvider");
  }
  return context;
};

type CollectionProviderProps = {
  children: ReactNode;
  user: UserAuth;
};

export const CollectionProvider = ({
  children,
  user,
}: CollectionProviderProps) => {
  const t = useTranslations("atelier.collections");
  const router = useRouter();
  const pathname = usePathname();
  const [currentCollection, setCurrentCollection] = useState<
    FullCollection | undefined
  >(undefined);

  const [collectionInput, setCollectionInput] = useState<CollectionInput>(() =>
    buildCollectionInput(user),
  );

  // The collection a running save was started for (see `updatingCollection`); `null` for a create.
  const [savingCollection, setSavingCollection] = useState<{
    id: number;
    slug: string;
    title: string;
  } | null>(null);

  // A save that finished after the author opened another entry: its success belongs elsewhere,
  // so the open form's Save button must not show it.
  const [resultElsewhere, setResultElsewhere] = useState(false);
  const {
    handleAction,
    isPending,
    success,
    deleteInputErrorProperty,
    inputErrors,
    reset,
  } = useHandleAction({
    action: async () => {
      setSavingCollection(
        currentCollection
          ? {
              id: currentCollection.id,
              slug: currentCollection.slug,
              title: currentCollection.title,
            }
          : null,
      );
      const media = collectionInput.media.map((m, idx) => ({
        id: m.id,
        position: idx + 1,
      }));

      const payload: Partial<CreateCollectionPayload> = {
        title: (collectionInput.title ?? "") as string,
        description: (collectionInput.description ?? "") as string,
        user_id: (collectionInput.user_id ?? user.id) as number,
        is_highlight: collectionInput.is_highlight ?? false,
        is_active: collectionInput.is_active ?? true,
        media: media.length ? media : undefined,
      };

      return await createOrUpdateCollectionAction(payload, currentCollection);
    },
    afterAction: async (result) => {
      if (result.errors) {
        for (const error of result.errors) {
          toast.error(error);
        }
      } else if (result.data) {
        const saved = result.data;
        const wasCreate = savingCollection === null;
        // `currentCollection` here is the latest render's: if the author opened another
        // collection (or the create page) while this save ran, don't clear what is open now.
        const stillOpen = wasCreate
          ? !currentCollection
          : currentCollection?.id === saved.id;
        setResultElsewhere(!stillOpen);
        requestMilestoneClaim();
        if (stillOpen) {
          clear();
          toast.success(wasCreate ? t("toastCreated") : t("toastUpdated"));
          // Only from a collection editor: elsewhere the author already moved on.
          if (pathname.startsWith("/atelier/collections/")) {
            router.push("/atelier/collections");
          } else {
            // Landed while the author is on the list (or elsewhere): show the saved data.
            router.refresh();
          }
        } else {
          router.refresh();
          toast.success(wasCreate ? t("toastCreated") : t("toastUpdated"));
        }
      }
    },
    beforeAction: async () => {
      reset();
    },
  });

  const setCollection = useCallback(
    (collection: FullCollection) => {
      setCurrentCollection(collection);
      setCollectionInput(buildCollectionInput(user, collection));
      // The previous collection's save result must not show as this one's.
      reset();
    },
    [user, reset],
  );

  const handleSubmit = useCallback(
    async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      await handleAction();
    },
    [handleAction],
  );

  const submitCollection = useCallback(async () => {
    await handleAction();
  }, [handleAction]);

  const handleSetFormData = useCallback(
    (key: keyof CreateCollectionPayload, value: any) => {
      setCollectionInput((prev) => ({
        ...prev,
        [key]: value,
      }));
    },
    [],
  );

  const handlePushMediaSelected = useCallback((m: Media) => {
    setCollectionInput((prev) => {
      const current = prev.media;
      if (current.length >= MAX_COLLECTION_ITEMS) {
        toastErrorThrottled(
          `Collections can have up to ${MAX_COLLECTION_ITEMS} media items`,
        );
        return prev;
      }
      if (current.some((x) => x.id === m.id)) return prev;
      const media: FullCollectionMedia = { ...m, position: current.length + 1 };
      return { ...prev, media: [...current, media] };
    });
  }, []);

  const handleRemoveMediaSelected = useCallback((mediaId: number) => {
    setCollectionInput((prev) => ({
      ...prev,
      media: prev.media.filter((media) => media.id !== mediaId),
    }));
  }, []);

  // A media deleted anywhere leaves the draft (the API won't save one pending deletion). No-op,
  // same state, when the draft doesn't hold it.
  const handleDeletedCollectionMedia = useCallback((mediaId: number) => {
    setCollectionInput((prev) =>
      prev.media.some((m) => m.id === mediaId)
        ? { ...prev, media: prev.media.filter((m) => m.id !== mediaId) }
        : prev,
    );
  }, []);

  // Only the media's own fields: the collection's title, visibility and order never change here,
  // and `position` stays, so a landed save alone never counts as an unsaved change.
  const handleUpdateCollectionMedia = useCallback((media: Media) => {
    setCollectionInput((prev) => {
      let changed = false;
      const next = prev.media.map((m) => {
        if (m.id !== media.id) return m;
        const merged = mergeBoardMedia(m, media);
        if (merged !== m) changed = true;
        return merged;
      });
      return changed ? { ...prev, media: next } : prev;
    });
  }, []);

  const mediaEditing = useBoardMediaEditing({
    userId: user.id,
    callbackId: "collection-board-media",
    onLanded: handleUpdateCollectionMedia,
    onDeleted: handleDeletedCollectionMedia,
  });

  const mediaSelected = useMemo(() => {
    return [...collectionInput.media].sort((a, b) => a.position - b.position);
  }, [collectionInput.media]);

  const isMediaLimitReached = mediaSelected.length >= MAX_COLLECTION_ITEMS;

  const hasFormChanged = useMemo(() => {
    if (!currentCollection) return false;
    if (collectionInput.title !== currentCollection.title) return true;
    // Same normalisation the editor loads with, so a legacy plain-text
    // description that hasn't been touched doesn't count as a change.
    if (
      !isSameRichText(
        collectionInput.description,
        currentCollection.description,
        COLLECTION_DESCRIPTION_ALLOWED_TAGS,
      )
    )
      return true;
    if (collectionInput.is_highlight !== currentCollection.is_highlight)
      return true;
    if ((collectionInput.is_active ?? true) !== currentCollection.is_active)
      return true;

    const currentMedia = collectionInput.media;
    const originalMedia = [...currentCollection.media].sort(
      (a, b) => a.position - b.position,
    );
    if (currentMedia.length !== originalMedia.length) return true;
    for (let i = 0; i < currentMedia.length; i++) {
      if (
        currentMedia[i].id !== originalMedia[i].id ||
        currentMedia[i].position !== originalMedia[i].position
      )
        return true;
    }

    return false;
  }, [collectionInput, currentCollection]);

  const requiredFieldsPresent = !!(
    collectionInput.title && collectionInput.media.length
  );

  const canSubmit = useMemo(() => {
    if (!requiredFieldsPresent) return false;
    if (currentCollection) return hasFormChanged;
    return true;
  }, [requiredFieldsPresent, currentCollection, hasFormChanged]);

  const clear = useCallback(() => {
    setCollectionInput(buildCollectionInput(user));
    setCurrentCollection(undefined);
    reset();
  }, [user, reset]);

  const visibleSuccess = success && !resultElsewhere;

  const contextValue: CollectionContextType = {
    user,
    handleSubmit,
    submitCollection,
    handleSetFormData,
    collectionInput,
    setCollectionInput,
    mediaSelected,
    handlePushMediaSelected,
    handleRemoveMediaSelected,
    handleUpdateCollectionMedia,
    mediaEditing,
    inputErrors,
    isPending,
    success: visibleSuccess,
    canSubmit,
    deleteInputErrorProperty,
    reset,
    clear,
    currentCollection,
    hasFormChanged,
    updatingCollection: isPending ? savingCollection : null,
    setCollection,
    mediaItemLimit: MAX_COLLECTION_ITEMS,
    isMediaLimitReached,
  };

  return (
    <CollectionContext.Provider value={contextValue}>
      {children}
      <BoardMediaLandingSync
        onLanded={handleUpdateCollectionMedia}
        updateMediaRecord={mediaEditing.mediaRecords.update}
      />
    </CollectionContext.Provider>
  );
};
