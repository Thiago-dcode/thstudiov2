"use client";

import { SERVICE_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import type { FullService, Service } from "@repo/common-lib/types/service";
import { htmlToText, isSameRichText } from "@repo/common-lib/utils/rich-text";
import { toast } from "@repo/ui/sonner";
import { useTranslations } from "next-intl";
import {
  createContext,
  type MutableRefObject,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import type { UserAuth } from "@/modules/auth/auth.types";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { createOrUpdateServiceAction } from "../server-actions/create-update-service.action";

type ServiceActionInput = Parameters<typeof createOrUpdateServiceAction>[0];

/**
 * Single source of truth for the ref-backed (uncontrolled) service form fields.
 * Kept in one ref so inputs stay uncontrolled and don't re-render on each keystroke.
 * Reactive lists (features/terms/portfolio) remain in React state.
 */
export type ServiceInput = {
  title: string;
  description: string;
  price: string;
  is_active: boolean;
  show_price: boolean;
  is_highlight: boolean;
  thumbnail: File | undefined;
};

const createEmptyServiceInput = (): ServiceInput => ({
  title: "",
  description: "",
  price: "",
  is_active: true,
  show_price: false,
  is_highlight: false,
  thumbnail: undefined,
});

/** The ref-backed fields the list cards mirror, as a snapshot that changes with every edit. */
export type ServiceDraft = Pick<
  ServiceInput,
  "title" | "is_active" | "thumbnail"
>;

type CreateUpdateServiceContextType = {
  user: UserAuth;
  currentService: FullService | undefined;
  setService: (service: FullService) => void;
  clear: () => void;
  handleSubmit: (e: React.FormEvent<HTMLFormElement>) => Promise<void>;
  /** Submits the service without requiring a form submit event (e.g. from a confirmation dialog). */
  submitService: () => Promise<void>;
  isPending: boolean;
  success: boolean;
  inputErrors: Record<string, string> | undefined;
  deleteInputErrorProperty: (key: string) => void;
  canSubmit: boolean;
  hasUnsavedWork: boolean;
  /** The open service has edits that aren't saved yet. */
  hasFormChanged: boolean;
  /**
   * The saved service whose update is in flight; `null` when idle or while creating. It
   * outlives the editor page, so the list can show it saving.
   */
  updatingService: { id: number; slug: string; title: string } | null;
  /** Reactive copy of the draft fields a list card shows (the ref itself doesn't re-render). */
  serviceDraft: ServiceDraft;
  /** Sets the draft's Public switch, as the editor's own switch does. */
  setDraftActive: (checked: boolean) => void;
  readOnly: boolean;
  isUpdate: boolean;
  /** Single source of truth for the ref-backed form fields. */
  serviceInput: MutableRefObject<ServiceInput>;
  notifyFormChange: () => void;
  handleThumbnailChange: (file: File | undefined) => void;
  features: string[];
  setFeatures: (value: string[]) => void;
  terms: string[];
  setTerms: (value: string[]) => void;
  selectedPortfolioId: number | undefined;
  setSelectedPortfolioId: (value: number | undefined) => void;
};

const CreateUpdateServiceContext =
  createContext<CreateUpdateServiceContextType | null>(null);

export const useCreateUpdateService = () => {
  const context = useContext(CreateUpdateServiceContext);
  if (!context) {
    throw new Error(
      "useCreateUpdateService must be used within a CreateUpdateServiceProvider",
    );
  }
  return context;
};

type CreateUpdateServiceProviderProps = {
  children: ReactNode;
  user: UserAuth;
};

export function CreateUpdateServiceProvider({
  children,
  user,
}: CreateUpdateServiceProviderProps) {
  const t = useTranslations("atelier.services");
  const router = useRouter();
  const pathname = usePathname();
  const [currentService, setCurrentService] = useState<FullService | undefined>(
    undefined,
  );
  const isUpdate = !!currentService;
  const readOnly = Boolean(currentService?.blocked_at);

  const serviceInput = useRef<ServiceInput>(createEmptyServiceInput());

  const [selectedPortfolioId, setSelectedPortfolioId] = useState<
    number | undefined
  >(undefined);
  const [features, setFeatures] = useState<string[]>([""]);
  const [terms, setTerms] = useState<string[]>([""]);
  const [formRevision, setFormRevision] = useState(0);
  // The service a running save was started for (see `updatingService`); `null` for a create.
  const [savingService, setSavingService] = useState<{
    id: number;
    slug: string;
    title: string;
  } | null>(null);

  const notifyFormChange = useCallback(() => {
    setFormRevision((revision) => revision + 1);
  }, []);

  // A save that finished after the author opened another entry: its success belongs elsewhere,
  // so the open form's Save button must not show it.
  const [resultElsewhere, setResultElsewhere] = useState(false);
  const {
    handleAction,
    isPending,
    success,
    inputErrors,
    deleteInputErrorProperty,
    reset,
  } = useHandleAction<ServiceActionInput, Service>({
    action: async () => {
      setSavingService(
        currentService
          ? {
              id: currentService.id,
              slug: currentService.slug,
              title: currentService.title,
            }
          : null,
      );
      const input = serviceInput.current;
      const payload: ServiceActionInput = {
        title: input.title,
        description: input.description ?? "",
        price: input.price ? Number(input.price) : undefined,
        is_active: input.is_active,
        show_price: input.show_price,
        is_highlight: input.is_highlight,
        portfolio_id: selectedPortfolioId,
        user_id: user.id,
        thumbnail: input.thumbnail,
        features: features
          .filter((f) => f.trim())
          .map((f) => ({ title: f.trim() })),
        terms: terms.filter((t) => t.trim()).map((t) => ({ title: t.trim() })),
      };

      return await createOrUpdateServiceAction(payload, currentService);
    },
    afterAction: async (result) => {
      if (result.errors) {
        for (const error of result.errors) {
          toast.error(error);
        }
      } else if (result.data) {
        const saved = result.data;
        const wasCreate = savingService === null;
        // `currentService` here is the latest render's: if the author opened another service
        // (or the create page) while this save ran, don't clear what is open now.
        const stillOpen = wasCreate
          ? !currentService
          : currentService?.id === saved.id;
        setResultElsewhere(!stillOpen);
        if (stillOpen) {
          clear();
          toast.success(wasCreate ? t("toastCreated") : t("toastUpdated"));
          // Only from a service editor: elsewhere the author already moved on.
          if (pathname.startsWith("/atelier/services/")) {
            router.push("/atelier/services");
          }
          router.refresh();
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

  const handleThumbnailChange = useCallback(
    (file: File | undefined) => {
      if (serviceInput.current.thumbnail === file) return;
      serviceInput.current.thumbnail = file;
      notifyFormChange();
    },
    [notifyFormChange],
  );

  const normalizeStringList = useCallback(
    (items: string[]) => items.map((item) => item.trim()).filter(Boolean),
    [],
  );

  const hasFormChanged = useMemo(() => {
    if (!currentService) return false;

    const input = serviceInput.current;

    if (input.title !== currentService.title) return true;
    if (
      !isSameRichText(
        input.description,
        currentService.description,
        SERVICE_DESCRIPTION_ALLOWED_TAGS,
      )
    ) {
      return true;
    }

    const currentPrice = input.price.trim();
    const originalPrice =
      currentService.price != null ? String(currentService.price) : "";
    if (currentPrice !== originalPrice) return true;

    if (input.is_active !== currentService.is_active) return true;
    if (input.show_price !== currentService.show_price) return true;
    if (input.is_highlight !== currentService.is_highlight) return true;

    if (
      (selectedPortfolioId ?? null) !== (currentService.portfolio_id ?? null)
    ) {
      return true;
    }

    if (input.thumbnail) return true;

    const originalFeatures =
      currentService.features?.map((feature) => feature.title) ?? [];
    const originalTerms = currentService.terms?.map((term) => term.title) ?? [];

    if (
      normalizeStringList(features).join("\n") !==
      normalizeStringList(originalFeatures).join("\n")
    ) {
      return true;
    }

    if (
      normalizeStringList(terms).join("\n") !==
      normalizeStringList(originalTerms).join("\n")
    ) {
      return true;
    }

    return false;
  }, [
    currentService,
    features,
    formRevision,
    normalizeStringList,
    selectedPortfolioId,
    terms,
  ]);

  const canSubmit = useMemo(() => {
    if (!serviceInput.current.title.trim()) return false;
    if (isUpdate) return hasFormChanged;
    return true;
  }, [formRevision, hasFormChanged, isUpdate]);

  const hasUnsavedWork = useMemo(() => {
    const input = serviceInput.current;
    const hasDraftContent =
      !!input.title.trim() ||
      !!htmlToText(input.description, SERVICE_DESCRIPTION_ALLOWED_TAGS) ||
      !!input.price.trim() ||
      features.some((feature) => feature.trim()) ||
      terms.some((term) => term.trim()) ||
      !!input.thumbnail ||
      selectedPortfolioId !== undefined;

    return isPending || (isUpdate ? hasFormChanged : hasDraftContent);
  }, [
    features,
    formRevision,
    hasFormChanged,
    isPending,
    isUpdate,
    selectedPortfolioId,
    terms,
  ]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (readOnly || !canSubmit) return;
      await handleAction();
    },
    [canSubmit, handleAction, readOnly],
  );

  const submitService = useCallback(async () => {
    if (readOnly || !canSubmit) return;
    await handleAction();
  }, [canSubmit, handleAction, readOnly]);

  const populateFromService = useCallback(
    (service: FullService) => {
      serviceInput.current = {
        title: service.title,
        description: service.description ?? "",
        price: service.price != null ? String(service.price) : "",
        is_active: service.is_active,
        show_price: service.show_price,
        is_highlight: service.is_highlight,
        thumbnail: undefined,
      };
      setSelectedPortfolioId(service.portfolio_id ?? undefined);
      setFeatures(
        service.features?.length ? service.features.map((f) => f.title) : [""],
      );
      setTerms(
        service.terms?.length ? service.terms.map((t) => t.title) : [""],
      );
      notifyFormChange();
    },
    [notifyFormChange],
  );

  const setService = useCallback(
    (service: FullService) => {
      setCurrentService(service);
      populateFromService(service);
      // The previous service's save result must not show as this one's.
      reset();
    },
    [populateFromService, reset],
  );

  const setDraftActive = useCallback(
    (checked: boolean) => {
      serviceInput.current.is_active = checked;
      notifyFormChange();
    },
    [notifyFormChange],
  );

  const serviceDraft = useMemo<ServiceDraft>(
    () => ({
      title: serviceInput.current.title,
      is_active: serviceInput.current.is_active,
      thumbnail: serviceInput.current.thumbnail,
    }),
    [formRevision, currentService],
  );

  const clear = useCallback(() => {
    setCurrentService(undefined);
    serviceInput.current = createEmptyServiceInput();
    setSelectedPortfolioId(undefined);
    setFeatures([""]);
    setTerms([""]);
    reset();
    notifyFormChange();
  }, [notifyFormChange, reset]);

  const visibleSuccess = success && !resultElsewhere;

  const contextValue = useMemo(
    (): CreateUpdateServiceContextType => ({
      user,
      currentService,
      setService,
      clear,
      handleSubmit,
      submitService,
      isPending,
      success: visibleSuccess,
      inputErrors,
      deleteInputErrorProperty,
      canSubmit,
      hasUnsavedWork,
      hasFormChanged,
      updatingService: isPending ? savingService : null,
      serviceDraft,
      setDraftActive,
      readOnly,
      isUpdate,
      serviceInput,
      notifyFormChange,
      handleThumbnailChange,
      features,
      setFeatures,
      terms,
      setTerms,
      selectedPortfolioId,
      setSelectedPortfolioId,
    }),
    [
      user,
      currentService,
      setService,
      clear,
      handleSubmit,
      submitService,
      isPending,
      visibleSuccess,
      inputErrors,
      deleteInputErrorProperty,
      canSubmit,
      hasUnsavedWork,
      hasFormChanged,
      savingService,
      serviceDraft,
      setDraftActive,
      readOnly,
      isUpdate,
      notifyFormChange,
      handleThumbnailChange,
      features,
      terms,
      selectedPortfolioId,
    ],
  );

  return (
    <CreateUpdateServiceContext.Provider value={contextValue}>
      {children}
    </CreateUpdateServiceContext.Provider>
  );
}
