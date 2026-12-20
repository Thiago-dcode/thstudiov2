"use client";

import type {
  ModuleStatus,
  ModuleStatusInput,
} from "@repo/common-lib/types/module-status";
import type { ActionReturn } from "@repo/common-lib/types/response";
import { isHiddenFromPublic } from "@repo/common-lib/utils/public-entity";
import { cn } from "@repo/ui/lib/utils";
import { toast } from "@repo/ui/sonner";
import { Eye, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { ModuleCard } from "./module-card";
import type { SortableControls } from "./sortable-module";

export type AtelierModuleItem = {
  id: number;
  title: string;
  is_active: boolean;
  is_blocked: boolean;
  /** `false`: no public media yet, so the public page is a 404. Omitted for modules without the rule. */
  has_visible_media?: boolean;
  /** For the list's "Auto-order" helper. ISO strings over the wire. */
  created_at: Date | string;
  updated_at: Date | string;
  /** Pre-rendered on the server so the module's card/cover stays out of the client bundle. */
  media: ReactNode;
};

/** The card only toggles `is_active`; `is_highlight` is not editable from the web. */
type CardStatusInput = Pick<ModuleStatusInput, "is_active">;

/** How the editor relates to this card (see `useCardEditingState`); omit it for a plain card. */
export type ModuleCardEditing = {
  /** This entry's save is running. */
  isUpdating: boolean;
  /** This entry holds the editor's unsaved draft: the card mirrors it. */
  isEditing: boolean;
  draftTitle?: string;
  draftActive?: boolean;
  /** The draft's cover; `null` keeps the saved one. */
  draftMedia?: ReactNode | null;
  /** The switch edits the draft instead of calling the server. */
  onDraftActiveChange?: (checked: boolean) => void;
};

type Props = {
  item: AtelierModuleItem;
  /** DOM ids are `${idPrefix}-${item.id}-active|note`. */
  idPrefix: string;
  editHref: string;
  viewHref: string;
  labels: {
    active: string;
    activeInfo?: string;
  };
  updateStatus: (
    id: number,
    input: ModuleStatusInput,
  ) => Promise<ActionReturn<ModuleStatus>>;
  controls: SortableControls;
  /** After the API confirmed a toggle: the stored status, and the item as it was before. */
  onStatusUpdated?: (status: ModuleStatus, previous: AtelierModuleItem) => void;
  editing?: ModuleCardEditing;
};

export function ModuleStatusCard({
  item,
  idPrefix,
  editHref,
  viewHref,
  labels,
  updateStatus,
  controls,
  onStatusUpdated,
  editing,
}: Props) {
  const t = useTranslations("atelier.common.moduleCard");

  const [optimistic, setOptimistic] = useState<CardStatusInput>({});
  const pendingRef = useRef<CardStatusInput>({});

  // Adjust state while rendering: once the refreshed item matches, the optimistic value is spent.
  const optimisticKeys = Object.keys(optimistic) as (keyof CardStatusInput)[];
  if (
    optimisticKeys.length > 0 &&
    optimisticKeys.every((key) => optimistic[key] === item[key])
  ) {
    setOptimistic({});
  }

  const { handleAction, isPending } = useHandleAction({
    action: () => updateStatus(item.id, pendingRef.current),
    afterAction: async (result) => {
      if (result.errors) {
        for (const error of result.errors) toast.error(error);
        setOptimistic({});
        return;
      }
      if (result.data) onStatusUpdated?.(result.data, item);
    },
  });

  const displayed = {
    is_active: optimistic.is_active ?? item.is_active,
  };

  const toggle = (patch: CardStatusInput) => {
    pendingRef.current = patch;
    setOptimistic((prev) => ({ ...prev, ...patch }));
    // A thrown action never reaches `afterAction`: roll back here.
    handleAction().catch(() => {
      setOptimistic({});
      toast.error(t("invalidStatus"));
    });
  };

  // The editor's draft on the card being edited; View and the note keep following the saved state.
  const isEditing = editing?.isEditing ?? false;
  const isUpdating = editing?.isUpdating ?? false;
  const shownTitle =
    isEditing && editing?.draftTitle?.trim() ? editing.draftTitle : item.title;
  const shownMedia =
    isEditing && editing?.draftMedia ? editing.draftMedia : item.media;
  const shownActive = isEditing
    ? (editing?.draftActive ?? displayed.is_active)
    : displayed.is_active;

  const isEmpty = item.has_visible_media === false;
  const isHidden =
    isEmpty ||
    isHiddenFromPublic({
      is_active: displayed.is_active,
      blocked_at: item.is_blocked ? new Date(0) : null,
    });
  const noteId = `${idPrefix}-${item.id}-note`;
  // Blocked, then switched off, then empty: the first thing the owner can act on.
  const reason = item.is_blocked
    ? t("hiddenBlocked")
    : !displayed.is_active
      ? t("hiddenInactive")
      : isEmpty
        ? t("hiddenEmpty")
        : null;

  return (
    <ModuleCard
      href={editHref}
      title={shownTitle}
      media={shownMedia}
      dragHandle={controls.dragHandle}
      className={cn(
        controls.isDragging && "pointer-events-none",
        // Unmistakable on the list: a strong outline around the card holding the unsaved draft.
        isEditing && "outline outline-2 outline-offset-2 outline-text",
      )}
      badges={
        !shownActive || isEmpty || isUpdating ? (
          <>
            {!shownActive || isEmpty ? (
              <ModuleCard.Badge>{t("badgeNotPublic")}</ModuleCard.Badge>
            ) : null}
            {isUpdating ? (
              <ModuleCard.SavingBadge label={t("statusUpdating")} />
            ) : null}
          </>
        ) : null
      }
      toggles={
        <ModuleCard.Toggle
          id={`${idPrefix}-${item.id}-active`}
          label={labels.active}
          checked={shownActive}
          // No status change while the editor's save is in flight: it would race the update.
          disabled={isPending || item.is_blocked || isUpdating}
          pending={isPending}
          info={labels.activeInfo ? <p>{labels.activeInfo}</p> : undefined}
          onCheckedChange={(checked) =>
            isEditing && editing?.onDraftActiveChange
              ? editing.onDraftActiveChange(checked)
              : toggle({ is_active: checked })
          }
        />
      }
      actions={
        <>
          <ModuleCard.Action
            href={editHref}
            emphasis={isEditing}
            icon={<Pencil aria-hidden="true" />}
            aria-label={
              isEditing
                ? t("continueEditingLabel", { title: shownTitle })
                : t("editLabel", { title: item.title })
            }
          >
            {isEditing ? t("continueEditing") : t("edit")}
          </ModuleCard.Action>
          <ModuleCard.Action
            href={viewHref}
            external
            disabled={isHidden}
            icon={<Eye aria-hidden="true" />}
            aria-label={t("viewLabel", { title: item.title })}
            aria-describedby={isHidden ? noteId : undefined}
          >
            {t("view")}
          </ModuleCard.Action>
        </>
      }
      note={
        reason ? (
          <p id={noteId} className="text-xs text-text-muted">
            {reason}
          </p>
        ) : null
      }
    />
  );
}
