"use client";

import {
  JOURNAL_MAX_CATEGORIES,
  JOURNAL_MIN_CATEGORIES,
} from "@repo/common-lib/constants/limits";
import type { CategoryBase } from "@repo/common-lib/types/category";
import type {
  FullJournal,
  JournalCategoryItem,
  TiptapContent,
  TiptapNode,
} from "@repo/common-lib/types/journal";
import type { ActionReturn } from "@repo/common-lib/types/response";
import { toast } from "@repo/ui/sonner";
import { useTranslations } from "next-intl";
import {
  createContext,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "@/i18n/navigation";
import type { UserAuth } from "@/modules/auth/auth.types";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import {
  createOrUpdateJournalAction,
  type JournalActionErrorFields,
} from "../server-actions/create-update-journal.action";

export const EMPTY_TIPTAP_DOC: TiptapContent = {
  type: "doc",
  content: [{ type: "paragraph" }],
};

export function normalizeTiptapContent(
  content?: TiptapContent | null,
): TiptapContent {
  if (
    content?.type !== "doc" ||
    !Array.isArray(content.content) ||
    content.content.length === 0
  ) {
    return EMPTY_TIPTAP_DOC;
  }
  return content;
}

function hasTextInNodes(nodes?: TiptapNode[]): boolean {
  if (!nodes?.length) return false;
  for (const node of nodes) {
    if (typeof node.text === "string" && node.text.trim().length > 0) {
      return true;
    }
    if (node.type === "horizontalRule" || node.type === "image") {
      return true;
    }
    if (hasTextInNodes(node.content)) {
      return true;
    }
  }
  return false;
}

export function hasNonEmptyTiptapContent(
  content?: TiptapContent | null,
): boolean {
  if (content?.type !== "doc") return false;
  return hasTextInNodes(content.content);
}

function toCategoryBase(item: JournalCategoryItem): CategoryBase {
  return {
    id: item.id,
    name: item.name,
    slug: item.slug,
    tags: [],
    thumbnail: null,
    is_featured: false,
    is_active: true,
    type: item.type ?? "JOURNAL",
    parent_id: null,
  };
}

function categoryIdsEqual(a: CategoryBase[], b: CategoryBase[]): boolean {
  const idsA = a
    .map((c) => c.id)
    .sort((x, y) => x - y)
    .join(",");
  const idsB = b
    .map((c) => c.id)
    .sort((x, y) => x - y)
    .join(",");
  return idsA === idsB;
}

export type JournalDraftInput = {
  title: string;
  content: TiptapContent;
  coverImageFile?: File;
  removeCoverImage: boolean;
  categories: CategoryBase[];
  is_active: boolean;
  is_official: boolean;
};

function buildJournalInput(journal?: FullJournal): JournalDraftInput {
  if (!journal) {
    return {
      title: "",
      content: EMPTY_TIPTAP_DOC,
      coverImageFile: undefined,
      removeCoverImage: false,
      categories: [],
      is_active: false,
      is_official: false,
    };
  }

  return {
    title: journal.title,
    content: normalizeTiptapContent(journal.content),
    coverImageFile: undefined,
    removeCoverImage: false,
    categories: (journal.categories ?? []).map(toCategoryBase),
    is_active: journal.is_active,
    is_official: journal.is_official,
  };
}

type JournalContextType = {
  user: UserAuth;
  isAdmin: boolean;
  handleSubmit: (e: React.FormEvent<HTMLFormElement>) => Promise<void>;
  /** Submits the journal without requiring a form submit event (e.g. from a confirmation dialog). */
  submitJournal: () => Promise<void>;
  handleSetFormData: <K extends keyof JournalDraftInput>(
    key: K,
    value: JournalDraftInput[K],
  ) => void;
  setCoverImageFile: (file: File | undefined) => void;
  markRemoveCoverImage: () => void;
  journalInput: JournalDraftInput;
  setJournalInput: Dispatch<SetStateAction<JournalDraftInput>>;
  inputErrors: Record<string, string> | undefined;
  isPending: boolean;
  /**
   * The saved journal whose update is in flight (`null` when idle or creating). Captured when
   * the save starts, so it stays right even if the author opens another journal meanwhile.
   */
  updatingJournal: { id: number; slug: string; title: string } | null;
  success: boolean;
  journalResult: ActionReturn<
    FullJournal | null,
    JournalActionErrorFields
  > | null;
  hasFormChanged: boolean;
  hasUnsavedWork: boolean;
  canSubmit: boolean;
  /**
   * `false` during SSR and the initial client render, `true` after mount.
   * Consumers gate hydration-sensitive UI (e.g. button `disabled` state) to avoid mismatches.
   */
  isHydrated: boolean;
  deleteInputErrorProperty: (key: string) => void;
  reset: () => void;
  clear: () => void;
  currentJournal: FullJournal | undefined;
  /** Incremented whenever the draft is reset or replaced with another journal. */
  editorRevision: number;
  /** Incremented whenever the cover image picker should clear held files (reset, switch, save). */
  coverRevision: number;
  setJournal: (journal: FullJournal) => void;
  /** Replaces `currentJournal` with the server's copy without clearing the draft input. */
  syncSavedJournal: (journal: FullJournal) => void;
  setCategorySelected: (category: CategoryBase) => void;
  removeCategorySelected: (category: CategoryBase) => void;
};

const JournalContext = createContext<JournalContextType | null>(null);

export const useJournal = () => {
  const context = useContext(JournalContext);
  if (!context) {
    throw new Error(
      "useJournal must be used within a CreateUpdateJournalProvider",
    );
  }
  return context;
};

type CreateUpdateJournalProviderProps = {
  children: ReactNode;
  user: UserAuth;
  defaultJournal?: FullJournal;
};

export const CreateUpdateJournalProvider = ({
  children,
  user,
  defaultJournal,
}: CreateUpdateJournalProviderProps) => {
  const router = useRouter();
  const t = useTranslations();
  const isAdmin = user.role?.name === "ADMIN";

  const [isHydrated, setIsHydrated] = useState(false);
  useEffect(() => {
    setIsHydrated(true);
  }, []);

  const [currentJournal, setCurrentJournal] = useState<FullJournal | undefined>(
    defaultJournal,
  );
  const [editorRevision, setEditorRevision] = useState(0);
  const [coverRevision, setCoverRevision] = useState(0);

  const initialDraftRef = useRef<JournalDraftInput>(
    buildJournalInput(defaultJournal),
  );
  const initialContentJsonRef = useRef<string>(
    JSON.stringify(normalizeTiptapContent(initialDraftRef.current.content)),
  );

  const [journalInput, setJournalInput] = useState<JournalDraftInput>(
    initialDraftRef.current,
  );

  // The journal a running save was started for (see `updatingJournal`).
  const [savingJournal, setSavingJournal] = useState<{
    id: number;
    slug: string;
    title: string;
  } | null>(null);

  // Ref to read latest journalInput inside action callback without stale closures.
  const journalInputRef = useRef(journalInput);
  journalInputRef.current = journalInput;

  // A save that finished after the author opened another entry: its success belongs elsewhere,
  // so the open form's Save button must not show it.
  const [resultElsewhere, setResultElsewhere] = useState(false);
  const {
    result: journalResult,
    handleAction,
    isPending,
    success,
    deleteInputErrorProperty,
    inputErrors,
    reset,
  } = useHandleAction({
    action: async () => {
      const draft = journalInputRef.current;
      const initial = initialDraftRef.current;
      const currentContentJson = JSON.stringify(
        normalizeTiptapContent(draft.content),
      );

      // Client-side guard (also repairs legacy entries with 0 or 3+ categories).
      const categoryCount = draft.categories.length;
      if (
        categoryCount < JOURNAL_MIN_CATEGORIES ||
        categoryCount > JOURNAL_MAX_CATEGORIES
      ) {
        return {
          errors: [],
          inputErrors: {
            category_ids:
              categoryCount < JOURNAL_MIN_CATEGORIES
                ? t("atelier.journal.validation.minCategories", {
                    min: JOURNAL_MIN_CATEGORIES,
                  })
                : t("atelier.journal.validation.maxCategories", {
                    max: JOURNAL_MAX_CATEGORIES,
                  }),
          },
          data: null,
        };
      }

      const formData = new FormData();
      setSavingJournal(
        currentJournal
          ? {
              id: currentJournal.id,
              slug: currentJournal.slug,
              title: currentJournal.title,
            }
          : null,
      );

      if (currentJournal) {
        if (draft.title !== initial.title) {
          formData.append("title", draft.title);
        }
        if (currentContentJson !== initialContentJsonRef.current) {
          formData.append("content", currentContentJson);
        }
        if (!categoryIdsEqual(draft.categories, initial.categories)) {
          formData.append(
            "category_ids",
            JSON.stringify(draft.categories.map((c) => c.id)),
          );
        }
        if (draft.is_active !== initial.is_active) {
          formData.append("is_active", String(draft.is_active));
        }
        if (isAdmin && draft.is_official !== initial.is_official) {
          formData.append("is_official", String(draft.is_official));
        }
        if (draft.coverImageFile) {
          formData.append("cover_image", draft.coverImageFile);
        } else if (draft.removeCoverImage) {
          formData.append("remove_cover_image", "true");
        }
      } else {
        formData.append("title", draft.title);
        formData.append("content", currentContentJson);
        formData.append(
          "category_ids",
          JSON.stringify(draft.categories.map((c) => c.id)),
        );
        formData.append("is_active", String(draft.is_active));
        if (isAdmin) {
          formData.append("is_official", String(draft.is_official));
        }
        if (draft.coverImageFile) {
          formData.append("cover_image", draft.coverImageFile);
        }
      }

      return await createOrUpdateJournalAction(formData, currentJournal?.id);
    },
    afterAction: async (result) => {
      if (result.errors && result.errors.length > 0) {
        for (const error of result.errors) {
          toast.error(error);
        }
      } else if (result.data) {
        const saved = result.data;
        setResultElsewhere(
          Boolean(currentJournal && currentJournal.id !== saved.id),
        );
        // `currentJournal` here is the latest render's: if the author opened another journal
        // while this save ran, don't write this journal's data into that draft.
        if (currentJournal && currentJournal.id !== saved.id) {
          router.refresh();
          toast.success(t("atelier.journal.toastUpdated"));
        } else if (currentJournal) {
          // Keep the user's current editor content reference intact while updating the saved snapshot.
          const syncedDraft: JournalDraftInput = {
            ...buildJournalInput(saved),
            content: journalInputRef.current.content,
          };
          initialDraftRef.current = syncedDraft;
          initialContentJsonRef.current = JSON.stringify(
            normalizeTiptapContent(syncedDraft.content),
          );
          setCurrentJournal(saved);
          setJournalInput(syncedDraft);
          setCoverRevision((prev) => prev + 1);
          router.refresh();
          toast.success(t("atelier.journal.toastUpdated"));
        } else {
          toast.success(t("atelier.journal.toastCreated"));
          clear();
          router.push(`/atelier/journal/edit/${saved.slug}`);
        }
      }
    },
    beforeAction: async () => {
      reset();
    },
  });

  const setJournal = useCallback(
    (journal: FullJournal) => {
      const next = buildJournalInput(journal);
      initialDraftRef.current = next;
      initialContentJsonRef.current = JSON.stringify(
        normalizeTiptapContent(next.content),
      );
      setCurrentJournal(journal);
      setJournalInput(next);
      setEditorRevision((prev) => prev + 1);
      setCoverRevision((prev) => prev + 1);
      reset();
    },
    [reset],
  );

  const syncSavedJournal = useCallback((journal: FullJournal) => {
    setCurrentJournal(journal);
  }, []);

  const clear = useCallback(() => {
    const empty = buildJournalInput();
    initialDraftRef.current = empty;
    initialContentJsonRef.current = JSON.stringify(EMPTY_TIPTAP_DOC);
    setJournalInput(empty);
    setCurrentJournal(undefined);
    setEditorRevision((prev) => prev + 1);
    setCoverRevision((prev) => prev + 1);
    reset();
  }, [reset]);

  const handleSetFormData = useCallback(
    <K extends keyof JournalDraftInput>(
      key: K,
      value: JournalDraftInput[K],
    ) => {
      setJournalInput((prev) => ({
        ...prev,
        [key]: value,
      }));
    },
    [],
  );

  const setCoverImageFile = useCallback((file: File | undefined) => {
    setJournalInput((prev) => ({
      ...prev,
      coverImageFile: file,
      removeCoverImage: false,
    }));
  }, []);

  const markRemoveCoverImage = useCallback(() => {
    setJournalInput((prev) => ({
      ...prev,
      coverImageFile: undefined,
      removeCoverImage: true,
    }));
  }, []);

  const setCategorySelected = useCallback(
    (category: CategoryBase) => {
      setJournalInput((prev) => {
        if (prev.categories.some((c) => c.id === category.id)) return prev;
        if (prev.categories.length >= JOURNAL_MAX_CATEGORIES) {
          toast.error(
            t("atelier.journal.validation.maxCategories", {
              max: JOURNAL_MAX_CATEGORIES,
            }),
          );
          return prev;
        }
        return { ...prev, categories: [...prev.categories, category] };
      });
    },
    [t],
  );

  const removeCategorySelected = useCallback((category: CategoryBase) => {
    setJournalInput((prev) => ({
      ...prev,
      categories: prev.categories.filter((c) => c.id !== category.id),
    }));
  }, []);

  const handleSubmit = useCallback(
    async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      await handleAction();
    },
    [handleAction],
  );

  const submitJournal = useCallback(async () => {
    await handleAction();
  }, [handleAction]);

  const hasFormChanged = useMemo(() => {
    if (!currentJournal) return false;

    const initial = initialDraftRef.current;

    if (journalInput.title !== initial.title) return true;
    if (
      JSON.stringify(normalizeTiptapContent(journalInput.content)) !==
      initialContentJsonRef.current
    ) {
      return true;
    }
    if (journalInput.coverImageFile) return true;
    if (journalInput.removeCoverImage && currentJournal.cover_image) {
      return true;
    }
    if (!categoryIdsEqual(journalInput.categories, initial.categories)) {
      return true;
    }
    if (journalInput.is_active !== initial.is_active) return true;
    if (isAdmin && journalInput.is_official !== initial.is_official) {
      return true;
    }

    return false;
  }, [journalInput, currentJournal, isAdmin]);

  const hasUnsavedWork = useMemo(() => {
    if (isPending) return true;
    if (currentJournal) return hasFormChanged;
    return Boolean(
      journalInput.title.trim() ||
        hasNonEmptyTiptapContent(journalInput.content) ||
        journalInput.coverImageFile ||
        journalInput.categories.length > 0 ||
        journalInput.is_active ||
        (isAdmin && journalInput.is_official),
    );
  }, [isPending, currentJournal, hasFormChanged, journalInput, isAdmin]);

  const canSubmit = useMemo(() => {
    if (!journalInput.title.trim()) return false;
    if (currentJournal) return hasFormChanged;
    return true;
  }, [journalInput.title, currentJournal, hasFormChanged]);

  // The provider lives in the atelier layout, so this survives leaving the edit page: the journal
  // list uses it to mark the card whose save is still running.
  const updatingJournal = isPending ? savingJournal : null;

  const visibleSuccess = success && !resultElsewhere;

  const contextValue = useMemo<JournalContextType>(
    () => ({
      user,
      isAdmin,
      handleSubmit,
      submitJournal,
      handleSetFormData,
      setCoverImageFile,
      markRemoveCoverImage,
      journalInput,
      setJournalInput,
      inputErrors,
      isPending,
      updatingJournal,
      success: visibleSuccess,
      journalResult,
      hasFormChanged,
      hasUnsavedWork,
      canSubmit,
      isHydrated,
      deleteInputErrorProperty,
      reset,
      clear,
      currentJournal,
      editorRevision,
      coverRevision,
      setJournal,
      syncSavedJournal,
      setCategorySelected,
      removeCategorySelected,
    }),
    [
      user,
      isAdmin,
      handleSubmit,
      submitJournal,
      handleSetFormData,
      setCoverImageFile,
      markRemoveCoverImage,
      journalInput,
      inputErrors,
      isPending,
      updatingJournal,
      visibleSuccess,
      journalResult,
      hasFormChanged,
      hasUnsavedWork,
      canSubmit,
      isHydrated,
      deleteInputErrorProperty,
      reset,
      clear,
      currentJournal,
      editorRevision,
      coverRevision,
      setJournal,
      syncSavedJournal,
      setCategorySelected,
      removeCategorySelected,
    ],
  );

  return (
    <JournalContext.Provider value={contextValue}>
      {children}
    </JournalContext.Provider>
  );
};
