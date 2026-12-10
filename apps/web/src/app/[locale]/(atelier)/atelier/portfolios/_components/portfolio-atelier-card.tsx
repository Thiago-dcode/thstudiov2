"use client";

import type { ModuleStatus } from "@repo/common-lib/types/module-status";
import { artistPortfolioPath } from "@repo/common-lib/utils/artist-path";
import { useTranslations } from "next-intl";
import { requestMilestoneClaim } from "@/lib/analytics/milestones";
import { trackEvent } from "@/lib/analytics/track";
import { updatePortfolioStatusAction } from "@/modules/portfolios/server-actions/update-portfolio-status.action";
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

  return (
    <ModuleStatusCard
      item={item}
      idPrefix="portfolio"
      editHref={`/atelier/portfolios/edit/${item.slug}`}
      viewHref={artistPortfolioPath(username, item.slug)}
      labels={{
        active: tForm("active"),
        activeInfo: tForm("activeInfo"),
      }}
      updateStatus={updatePortfolioStatusAction}
      controls={controls}
      onStatusUpdated={onStatusUpdated}
    />
  );
}
