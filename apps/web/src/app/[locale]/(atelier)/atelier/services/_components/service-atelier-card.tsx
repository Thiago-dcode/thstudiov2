"use client";

import { artistServicePath } from "@repo/common-lib/utils/artist-path";
import { useTranslations } from "next-intl";
import { useCreateUpdateService } from "@/modules/services/providers/create-update-service.provider";
import { updateServiceStatusAction } from "@/modules/services/server-actions/update-service-status.action";
import { useCardEditingState } from "../../../__components/card-editing-state";
import { DraftCoverPreview } from "../../../__components/draft-cover-preview";
import { EntrySwitchGuard } from "../../../__components/entry-switch-guard";
import {
  type AtelierModuleItem,
  ModuleStatusCard,
} from "../../../__components/module-status-card";
import type { SortableControls } from "../../../__components/sortable-module";

/** `media` is pre-rendered on the server so `ServiceCover` stays out of the client bundle. */
export type AtelierServiceItem = AtelierModuleItem & { slug: string };

type Props = {
  item: AtelierServiceItem;
  username: string;
  controls: SortableControls;
};

export function ServiceAtelierCard({ item, username, controls }: Props) {
  const tForm = useTranslations("atelier.services.form");
  // A save started in the editor keeps running after the author comes back to the list.
  const {
    updatingService,
    currentService,
    hasFormChanged,
    serviceDraft,
    setDraftActive,
  } = useCreateUpdateService();
  const { isUpdating, isEditing, blocker } = useCardEditingState({
    itemId: item.id,
    current: currentService,
    hasFormChanged,
    updating: updatingService,
  });
  // The draft's title on the card being edited (the saved one while the draft's is empty).
  const draftTitle = serviceDraft.title.trim()
    ? serviceDraft.title
    : item.title;
  const editHref = `/atelier/services/edit/${item.slug}`;

  return (
    <EntrySwitchGuard
      blocker={blocker}
      editHref={editHref}
      editHrefFor={(slug) => `/atelier/services/edit/${slug}`}
    >
      <ModuleStatusCard
        item={item}
        idPrefix="service"
        editHref={editHref}
        viewHref={artistServicePath(username, item.slug)}
        labels={{
          active: tForm("active"),
          activeInfo: tForm("activeInfo"),
        }}
        updateStatus={updateServiceStatusAction}
        controls={controls}
        editing={{
          isUpdating,
          isEditing,
          draftTitle: serviceDraft.title,
          draftActive: serviceDraft.is_active,
          onDraftActiveChange: setDraftActive,
          // A newly picked thumbnail; otherwise the saved cover.
          draftMedia: isEditing ? (
            <DraftCoverPreview
              file={serviceDraft.thumbnail}
              alt={draftTitle}
              frameClassName="aspect-3/2 w-full bg-fg"
              sizes="(min-width: 640px) 320px, 100vw"
              placeholder={
                <div className="absolute inset-0 flex items-center justify-center">
                  <span
                    aria-hidden="true"
                    className="font-serif text-4xl text-text-muted/20"
                  >
                    {draftTitle.charAt(0)}
                  </span>
                </div>
              }
              fallback={item.media}
            />
          ) : null,
        }}
      />
    </EntrySwitchGuard>
  );
}
