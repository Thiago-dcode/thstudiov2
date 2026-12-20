"use client";

import { artistCollectionPath } from "@repo/common-lib/utils/artist-path";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { requestMilestoneClaim } from "@/lib/analytics/milestones";
import {
  CollectionCoverStack,
  collectionCoverImages,
} from "@/modules/collections/components/collection-card";
import { useCollection } from "@/modules/collections/providers/create-update-collection.provider";
import { updateCollectionStatusAction } from "@/modules/collections/server-actions/update-collection-status.action";
import { useCardEditingState } from "../../../__components/card-editing-state";
import { EntrySwitchGuard } from "../../../__components/entry-switch-guard";
import {
  type AtelierModuleItem,
  ModuleStatusCard,
} from "../../../__components/module-status-card";
import type { SortableControls } from "../../../__components/sortable-module";

/** `media` is pre-rendered on the server so `CollectionCover` stays out of the client bundle. */
export type AtelierCollectionItem = AtelierModuleItem & { slug: string };

/** The first listed collection is recorded server-side; the browser only asks to claim it. */
const onStatusUpdated = () => requestMilestoneClaim();

type Props = {
  item: AtelierCollectionItem;
  username: string;
  controls: SortableControls;
};

export function CollectionAtelierCard({ item, username, controls }: Props) {
  const tForm = useTranslations("atelier.collections.form");
  const tCommon = useTranslations("atelier.common");
  // A save started in the editor keeps running after the author comes back to the list.
  const {
    updatingCollection,
    currentCollection,
    hasFormChanged,
    collectionInput,
    handleSetFormData,
  } = useCollection();
  const { isUpdating, isEditing, blocker } = useCardEditingState({
    itemId: item.id,
    current: currentCollection,
    hasFormChanged,
    updating: updatingCollection,
  });
  const editHref = `/atelier/collections/edit/${item.slug}`;
  // The draft's cover, only once its first thumbnails differ from the saved ones.
  let draftMedia: ReactNode = null;
  if (isEditing && currentCollection) {
    const draftImages = collectionCoverImages(collectionInput.media);
    const savedImages = collectionCoverImages(currentCollection.media);
    if (draftImages.join("\n") !== savedImages.join("\n")) {
      draftMedia = (
        <CollectionCoverStack
          images={draftImages}
          // Same frame as the saved cover: a blocked collection stays visibly blocked.
          isBlocked={item.is_blocked}
          blockedLabel={tCommon("blocked")}
          title={
            collectionInput.title?.trim() ? collectionInput.title : item.title
          }
        />
      );
    }
  }

  return (
    <EntrySwitchGuard
      blocker={blocker}
      editHref={editHref}
      editHrefFor={(slug) => `/atelier/collections/edit/${slug}`}
    >
      <ModuleStatusCard
        item={item}
        idPrefix="collection"
        editHref={editHref}
        viewHref={artistCollectionPath(username, item.slug)}
        labels={{
          active: tForm("active"),
          activeInfo: tForm("activeInfo"),
        }}
        updateStatus={updateCollectionStatusAction}
        controls={controls}
        onStatusUpdated={onStatusUpdated}
        editing={{
          isUpdating,
          isEditing,
          draftTitle: collectionInput.title,
          draftActive: collectionInput.is_active ?? true,
          onDraftActiveChange: (checked) =>
            handleSetFormData("is_active", checked),
          draftMedia,
        }}
      />
    </EntrySwitchGuard>
  );
}
