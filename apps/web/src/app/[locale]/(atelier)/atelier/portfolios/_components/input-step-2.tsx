import type {
  CollectionPortfolioItem,
  MediaPortfolioItem,
} from "@repo/common-lib/types/portfolio";
import { InfoTooltip } from "@repo/ui/components/custom/info-tooltip";
import { cn } from "@repo/ui/lib/utils";
import { Image } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { SelectCollectionDrawer } from "@/modules/collections/components/select-collection-drawer";
import { buildPortfolioLayout } from "@/modules/layouts/layout.helpers";
import { SelectMediaDrawer } from "@/modules/media/components/select-media-drawer";
import { usePortfolio } from "@/modules/portfolios/providers/create-update-portfolio.provider";
import { PortfolioItemsBoard } from "./portfolio-items-board";
import {
  PortfolioLayoutControls,
  usePortfolioLayouts,
} from "./portfolio-layout-controls";

export default function InputStep2() {
  const t = useTranslations("atelier.portfolios.items");
  const {
    user,
    portfolioInput,
    portfolioItemCount,
    portfolioItemLimit,
    isPortfolioItemsLimitReached,
    handleShiftPortfolioItem,
    handleSetPortfolioItems,
    handleRemovePortfolioItem,
  } = usePortfolio();

  const portfolioItems = portfolioInput.portfolioItems;

  const selectedItems = useMemo(() => {
    const media: MediaPortfolioItem[] = [];
    const collections: CollectionPortfolioItem[] = [];
    for (const item of portfolioItems) {
      switch (item.item) {
        case "media":
          media.push(item);
          break;
        case "collection":
          collections.push(item);
          break;
      }
    }
    return { media, collections };
  }, [portfolioItems]);

  const layouts = usePortfolioLayouts();
  const layout = useMemo(
    () => buildPortfolioLayout(layouts, portfolioInput.layout),
    [layouts, portfolioInput.layout],
  );

  return (
    <section className="space-y-4">
      {/* Layout controls + add buttons */}
      <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
        <PortfolioLayoutControls layouts={layouts} />
        <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:flex-wrap sm:justify-end">
          <SelectCollectionDrawer
            userId={user.id}
            collectionsSelected={selectedItems.collections}
            onSelect={(collection) => {
              handleShiftPortfolioItem({
                ...collection,
                item: "collection",
              });
            }}
            onDeselect={(id) => handleRemovePortfolioItem(id, "collection")}
          />
          <SelectMediaDrawer
            userId={user.id}
            mediaSelected={selectedItems.media}
            onSelect={(media) => {
              handleShiftPortfolioItem({ ...media, item: "media" });
            }}
            onDeselect={(id) => handleRemovePortfolioItem(id, "media")}
          />
        </div>
      </div>

      {/* Item count + reorder hint */}
      <div className="flex flex-wrap items-center gap-1.5">
        <InfoTooltip
          iconClassName="size-3.5"
          content={
            <p className="text-sm">
              {t("countInfo", { limit: portfolioItemLimit })}
            </p>
          }
        />
        <p
          className={cn(
            "text-xs! tabular-nums",
            isPortfolioItemsLimitReached ? "text-error" : "text-text-muted",
          )}
        >
          {t("itemsCountLabel", {
            count: portfolioItemCount,
            limit: portfolioItemLimit,
          })}
        </p>
        {portfolioItems.length > 1 && (
          <span className="text-xs! text-text-muted/70">
            {t("dragToReorder")}
          </span>
        )}
      </div>

      {/* Selected media grid */}
      {portfolioItems.length === 0 ? (
        <div className="w-full min-h-[200px] border-2 border-dashed border-border/60 bg-fg-2/5 flex flex-col items-center justify-center gap-3 p-8">
          <Image className="size-8 text-text-muted/30" />
          <p className="text-sm text-text-muted/70">{t("noItems")}</p>
        </div>
      ) : portfolioInput.layout && !layout ? (
        // A saved layout is waiting on the layouts list: hold the space rather than drawing the
        // items in masonry first and re-flowing them a moment later.
        <div
          aria-hidden="true"
          className="min-h-[200px] w-full animate-pulse bg-fg/60 motion-reduce:animate-none"
        />
      ) : (
        <PortfolioItemsBoard
          items={portfolioItems}
          layout={layout}
          onReorder={handleSetPortfolioItems}
          onRemove={(item) => handleRemovePortfolioItem(item.id, item.item)}
        />
      )}
    </section>
  );
}
