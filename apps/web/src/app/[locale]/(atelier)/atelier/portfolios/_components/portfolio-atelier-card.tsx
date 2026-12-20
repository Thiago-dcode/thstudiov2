"use client";

import type { ModuleStatus } from "@repo/common-lib/types/module-status";
import { artistPortfolioPath } from "@repo/common-lib/utils/artist-path";
import { useTranslations } from "next-intl";
import { requestMilestoneClaim } from "@/lib/analytics/milestones";
import { trackEvent } from "@/lib/analytics/track";
import { usePortfolio } from "@/modules/portfolios/providers/create-update-portfolio.provider";
import { updatePortfolioStatusAction } from "@/modules/portfolios/server-actions/update-portfolio-status.action";
import { useCardEditingState } from "../../../__components/card-editing-state";
import { DraftCoverPreview } from "../../../__components/draft-cover-preview";
import { EntrySwitchGuard } from "../../../__components/entry-switch-guard";
import {
  type AtelierModuleItem,
  ModuleStatusCard,
} from "../../../__components/module-status-card";
import type { SortableControls } from "../../../__components/sortable-module";

/** `media` is pre-rendered on the server so `PortfolioCard` stays out of the client bundle. */
export type AtelierPortfolioItem = AtelierModuleItem & { slug: string };

type Props = {
  item: AtelierPortfolioItem;
  username: string;
  controls: SortableControls;
};

/** Hidden → live, confirmed by the API. The list data has no item count, so none is sent. */
const onStatusUpdated = (status: ModuleStatus, previous: AtelierModuleItem) => {
  // An empty portfolio isn't published (the server milestone skips it too).
  if (
    status.is_active &&
    !previous.is_active &&
    !previous.is_blocked &&
    previous.has_visible_media !== false
  ) {
    trackEvent("portfolio_published", { publish_source: "toggle" });
  }
  requestMilestoneClaim();
};

export function PortfolioAtelierCard({ item, username, controls }: Props) {
  const tForm = useTranslations("atelier.portfolios.form");
  // A save started in the editor keeps running after the author comes back to the list.
  const {
    updatingPortfolio,
    currentPortfolio,
    hasFormChanged,
    portfolioInput,
    handleSetFormData,
  } = usePortfolio();
  const { isUpdating, isEditing, blocker } = useCardEditingState({
    itemId: item.id,
    current: currentPortfolio,
    hasFormChanged,
    updating: updatingPortfolio,
  });
  // The draft's title on the card being edited (the saved one while the draft's is empty).
  const draftTitle = portfolioInput.title?.trim()
    ? portfolioInput.title
    : item.title;
  const editHref = `/atelier/portfolios/edit/${item.slug}`;

  return (
    <EntrySwitchGuard
      blocker={blocker}
      editHref={editHref}
      editHrefFor={(slug) => `/atelier/portfolios/edit/${slug}`}
    >
      <ModuleStatusCard
        item={item}
        idPrefix="portfolio"
        editHref={editHref}
        viewHref={artistPortfolioPath(username, item.slug)}
        labels={{
          active: tForm("active"),
          activeInfo: tForm("activeInfo"),
        }}
        updateStatus={updatePortfolioStatusAction}
        controls={controls}
        onStatusUpdated={onStatusUpdated}
        editing={{
          isUpdating,
          isEditing,
          draftTitle: portfolioInput.title,
          draftActive: portfolioInput.is_active ?? true,
          onDraftActiveChange: (checked) =>
            handleSetFormData("is_active", checked),
          // A newly picked thumbnail; otherwise the saved cover.
          draftMedia: isEditing ? (
            <DraftCoverPreview
              file={
                portfolioInput.thumbnail instanceof File
                  ? portfolioInput.thumbnail
                  : null
              }
              alt={draftTitle}
              frameClassName="aspect-[3/2] w-full bg-fg"
              sizes="(min-width: 640px) 320px, 100vw"
              placeholder={
                <div className="absolute inset-0 flex items-center justify-center">
                  <span
                    aria-hidden="true"
                    className="font-serif text-5xl text-text-muted/30"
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
