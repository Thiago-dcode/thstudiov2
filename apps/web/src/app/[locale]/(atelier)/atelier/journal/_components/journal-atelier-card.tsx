"use client";

import { artistJournalPath } from "@repo/common-lib/utils/artist-path";
import { toast } from "@repo/ui/sonner";
import { Eye, NotebookPen, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { primaryJournalPath } from "@/modules/journals/journal.paths";
import { useJournal } from "@/modules/journals/providers/create-update-journal.provider";
import { updateJournalStatusAction } from "@/modules/journals/server-actions/update-journal-status.action";
import { useCardEditingState } from "../../../__components/card-editing-state";
import { DraftCoverPreview } from "../../../__components/draft-cover-preview";
import { EntrySwitchGuard } from "../../../__components/entry-switch-guard";
import { ModuleCard } from "../../../__components/module-card";

/** `media` is pre-rendered on the server so cover markup stays light in the client bundle. */
export type AtelierJournalItem = {
  id: number;
  slug: string;
  title: string;
  is_active: boolean;
  is_official: boolean;
  /** Where an official entry's public page lives; none means no View link. */
  primary_category_slug?: string | null;
  media: ReactNode;
};

type Props = {
  item: AtelierJournalItem;
  username: string;
};

export function JournalAtelierCard({ item, username }: Props) {
  const t = useTranslations("atelier.journal");
  const tCard = useTranslations("atelier.common.moduleCard");
  // A save started in the editor keeps running after the author comes back to the list.
  const {
    updatingJournal,
    currentJournal,
    hasFormChanged,
    journalInput,
    handleSetFormData,
  } = useJournal();
  // The journal open in the editor with changes not saved yet (the draft outlives the page).
  const { isUpdating, isEditing, blocker } = useCardEditingState({
    itemId: item.id,
    current: currentJournal,
    hasFormChanged,
    updating: updatingJournal,
  });
  // The draft's title on the card being edited (the saved one while the draft's is empty).
  const shownTitle =
    isEditing && journalInput.title.trim() ? journalInput.title : item.title;
  // The draft's cover on the card being edited: a newly picked file, or none if it was removed.
  const media = isEditing ? (
    <DraftCoverPreview
      file={journalInput.coverImageFile}
      removed={journalInput.removeCoverImage}
      alt={shownTitle}
      frameClassName="aspect-[3/2] w-full bg-fg-1"
      sizes="(min-width: 640px) 320px, 100vw"
      placeholder={
        <div className="absolute inset-0 flex items-center justify-center text-text-muted/40">
          <NotebookPen className="size-8 stroke-[1.5]" aria-hidden="true" />
        </div>
      }
      fallback={item.media}
    />
  ) : (
    item.media
  );

  const [optimisticActive, setOptimisticActive] = useState<boolean | undefined>(
    undefined,
  );
  const pendingActiveRef = useRef<boolean>(item.is_active);

  // Clear optimistic override once the refreshed server item matches.
  if (optimisticActive !== undefined && optimisticActive === item.is_active) {
    setOptimisticActive(undefined);
  }

  const { handleAction, isPending } = useHandleAction({
    action: () =>
      updateJournalStatusAction(item.id, {
        is_active: pendingActiveRef.current,
      }),
    afterAction: async (result) => {
      if (result.errors && result.errors.length > 0) {
        for (const error of result.errors) {
          toast.error(error);
        }
        setOptimisticActive(undefined);
      }
    },
  });

  const isActive = optimisticActive ?? item.is_active;

  const handleToggleActive = (checked: boolean) => {
    // The card being edited mirrors the draft: the switch edits the draft, saved with the rest.
    if (isEditing) {
      handleSetFormData("is_active", checked);
      return;
    }
    pendingActiveRef.current = checked;
    setOptimisticActive(checked);
    handleAction().catch(() => {
      setOptimisticActive(undefined);
      toast.error(tCard("invalidStatus"));
    });
  };

  const editHref = `/atelier/journal/edit/${item.slug}`;
  const viewHref = item.is_official
    ? (primaryJournalPath(item) ?? undefined)
    : artistJournalPath(username, item.slug);
  const isViewDisabled = !isActive;
  // What the card shows: the editor's draft for the entry being edited, the saved entry otherwise.
  // View and its note keep following the saved state, since they describe what is live.
  const shownActive = isEditing ? journalInput.is_active : isActive;
  const shownOfficial = isEditing ? journalInput.is_official : item.is_official;
  const noteId = `journal-${item.id}-note`;
  // An official entry with no public category has no public page: say so instead of hiding View.
  const noPublicPage = item.is_official && !viewHref;

  return (
    <EntrySwitchGuard
      blocker={blocker}
      editHref={editHref}
      editHrefFor={(slug) => `/atelier/journal/edit/${slug}`}
    >
      <ModuleCard
        href={editHref}
        title={shownTitle}
        media={media}
        // Unmistakable on the list: a strong outline around the card holding the unsaved draft.
        className={
          isEditing
            ? "outline outline-2 outline-offset-2 outline-text"
            : undefined
        }
        badges={
          <>
            <ModuleCard.Badge>
              {shownActive ? t("statusPublished") : t("statusDraft")}
            </ModuleCard.Badge>
            {shownOfficial ? (
              <ModuleCard.Badge>{t("badgeOfficial")}</ModuleCard.Badge>
            ) : null}
            {isUpdating ? (
              <ModuleCard.SavingBadge label={tCard("statusUpdating")} />
            ) : null}
          </>
        }
        toggles={
          <ModuleCard.Toggle
            id={`journal-${item.id}-active`}
            label={t("form.publishLabel")}
            checked={shownActive}
            // No status change while the editor's save is in flight: it would race the update.
            disabled={isPending || isUpdating}
            pending={isPending}
            info={<p>{t("form.publishInfo")}</p>}
            onCheckedChange={handleToggleActive}
          />
        }
        actions={
          <>
            {/* The entry open in the editor with unsaved changes: nudge back to it. */}
            <ModuleCard.Action
              href={editHref}
              emphasis={isEditing}
              icon={<Pencil aria-hidden="true" />}
              aria-label={
                isEditing
                  ? tCard("continueEditingLabel", { title: shownTitle })
                  : tCard("editLabel", { title: item.title })
              }
            >
              {isEditing ? tCard("continueEditing") : tCard("edit")}
            </ModuleCard.Action>
            {viewHref || noPublicPage ? (
              <ModuleCard.Action
                href={viewHref}
                external
                disabled={isViewDisabled || noPublicPage}
                icon={<Eye aria-hidden="true" />}
                aria-label={tCard("viewLabel", { title: item.title })}
                aria-describedby={
                  !isActive || noPublicPage ? noteId : undefined
                }
              >
                {tCard("view")}
              </ModuleCard.Action>
            ) : null}
          </>
        }
        note={
          !isActive ? (
            <p id={noteId} className="text-xs text-text-muted">
              {tCard("hiddenInactive")}
            </p>
          ) : noPublicPage ? (
            <p id={noteId} className="text-xs text-text-muted">
              {t("noPublicCategory")}
            </p>
          ) : null
        }
      />
    </EntrySwitchGuard>
  );
}
