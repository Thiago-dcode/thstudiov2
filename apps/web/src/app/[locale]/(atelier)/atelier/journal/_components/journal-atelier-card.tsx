"use client";

import { artistJournalPath } from "@repo/common-lib/utils/artist-path";
import { toast } from "@repo/ui/sonner";
import { Eye, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { updateJournalStatusAction } from "@/modules/journals/server-actions/update-journal-status.action";
import { ModuleCard } from "../../../__components/module-card";

/** `media` is pre-rendered on the server so cover markup stays light in the client bundle. */
export type AtelierJournalItem = {
  id: number;
  slug: string;
  title: string;
  is_active: boolean;
  is_internal: boolean;
  media: ReactNode;
};

type Props = {
  item: AtelierJournalItem;
  username: string;
};

export function JournalAtelierCard({ item, username }: Props) {
  const t = useTranslations("atelier.journal");
  const tCard = useTranslations("atelier.common.moduleCard");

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
    pendingActiveRef.current = checked;
    setOptimisticActive(checked);
    handleAction().catch(() => {
      setOptimisticActive(undefined);
      toast.error(tCard("invalidStatus"));
    });
  };

  const editHref = `/atelier/journal/edit/${item.slug}`;
  const viewHref = item.is_internal
    ? `/journals/${encodeURIComponent(item.slug)}`
    : artistJournalPath(username, item.slug);
  const isViewDisabled = !isActive;
  const noteId = `journal-${item.id}-note`;

  return (
    <ModuleCard
      href={editHref}
      title={item.title}
      media={item.media}
      badges={
        <>
          <ModuleCard.Badge>
            {isActive ? t("statusPublished") : t("statusDraft")}
          </ModuleCard.Badge>
          {item.is_internal ? (
            <ModuleCard.Badge>{t("badgeInternal")}</ModuleCard.Badge>
          ) : null}
        </>
      }
      toggles={
        <ModuleCard.Toggle
          id={`journal-${item.id}-active`}
          label={t("form.publishLabel")}
          checked={isActive}
          disabled={isPending}
          pending={isPending}
          info={<p>{t("form.publishInfo")}</p>}
          onCheckedChange={handleToggleActive}
        />
      }
      actions={
        <>
          <ModuleCard.Action
            href={editHref}
            icon={<Pencil aria-hidden="true" />}
            aria-label={tCard("editLabel", { title: item.title })}
          >
            {tCard("edit")}
          </ModuleCard.Action>
          <ModuleCard.Action
            href={viewHref}
            external
            disabled={isViewDisabled}
            icon={<Eye aria-hidden="true" />}
            aria-label={tCard("viewLabel", { title: item.title })}
            aria-describedby={!isActive ? noteId : undefined}
          >
            {tCard("view")}
          </ModuleCard.Action>
        </>
      }
      note={
        !isActive ? (
          <p id={noteId} className="text-xs text-text-muted">
            {tCard("hiddenInactive")}
          </p>
        ) : null
      }
    />
  );
}
