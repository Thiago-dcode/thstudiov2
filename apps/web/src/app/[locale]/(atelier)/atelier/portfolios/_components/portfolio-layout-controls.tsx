"use client";

import { COLUMN_BASE_RESPONSIVE_CAPS } from "@repo/common-lib/constants/limits";
import type { Layout } from "@repo/common-lib/types/layout";
import { InfoTooltip } from "@repo/ui/components/custom/info-tooltip";
import { Button } from "@repo/ui/components/shadcn/button";
import { Slider } from "@repo/ui/components/shadcn/slider";
import { Switch } from "@repo/ui/components/shadcn/switch";
import { cn } from "@repo/ui/lib/utils";
import { useTranslations } from "next-intl";
import { useEffect, useMemo } from "react";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import {
  COLUMN_BASE_COLUMN_LIMITS,
  getColumnBaseColumns,
  getDefaultLayoutConfig,
  getLayoutShowTitle,
  type LayoutConfigGroup,
  type LayoutName,
  layoutSupportsConfig,
  layoutSupportsShapeConfig,
  normalizeLayoutConfig,
  patchLayoutConfig,
} from "@/modules/layouts/layout.helpers";
import { getAllLayoutsAction } from "@/modules/layouts/server-actions/layouts.action";
import { usePortfolio } from "@/modules/portfolios/providers/create-update-portfolio.provider";

/**
 * The active layouts. A new portfolio starts on MASONRY once they arrive. Shared by the controls
 * (to pick one) and the items board (to draw the items in the picked one).
 */
export function usePortfolioLayouts(): Layout[] {
  const { portfolioInput, handleSetFormData } = usePortfolio();

  const { result, handleAction } = useHandleAction({
    action: async () => getAllLayoutsAction({ is_active: true }),
    afterAction: async (result) => {
      if (result.data && !portfolioInput.layout) {
        const defaultLayout = result.data.find((lay) => lay.name === "MASONRY");
        if (!defaultLayout) return;
        handleSetFormData("layout", {
          layout_id: defaultLayout.id,
          config: getDefaultLayoutConfig(defaultLayout.name),
        });
      }
    },
  });

  useEffect(() => {
    handleAction();
  }, [handleAction]);

  return useMemo(() => result?.data ?? [], [result]);
}

const formatLayoutLabel = (name: LayoutName) =>
  name.replace(/_/g, " ").toLowerCase();

/**
 * Layout picker with the picked layout's options inline beside it (columns, titles). There is no
 * preview: the items board below is drawn in the layout itself, so every change shows there.
 */
export function PortfolioLayoutControls({ layouts }: { layouts: Layout[] }) {
  const t = useTranslations("atelier.portfolios.layout");
  const { portfolioInput, handleSetFormData } = usePortfolio();

  const selectedLayout = useMemo(
    () => layouts.find((l) => l.id === portfolioInput.layout?.layout_id),
    [layouts, portfolioInput.layout],
  );

  if (!layouts.length) return null;

  const supportsConfig = selectedLayout
    ? layoutSupportsConfig(selectedLayout.name)
    : false;
  const supportsShapeConfig = selectedLayout
    ? layoutSupportsShapeConfig(selectedLayout.name)
    : false;
  const columns = getColumnBaseColumns(portfolioInput.layout);
  const showTitle = getLayoutShowTitle(portfolioInput.layout);

  const handleSelectLayout = (layoutId: number, name: LayoutName) => {
    if (layoutId === portfolioInput.layout?.layout_id) return;
    // Carry shared options (e.g. show titles) over to the new layout; anything
    // it does not support is dropped and missing options get their defaults.
    handleSetFormData("layout", {
      layout_id: layoutId,
      config: normalizeLayoutConfig(name, portfolioInput.layout?.config),
    });
  };

  const updateLayoutConfig = (
    group: LayoutConfigGroup,
    patch: Record<string, unknown>,
  ) => {
    if (!selectedLayout) return;
    handleSetFormData("layout", {
      layout_id: selectedLayout.id,
      config: patchLayoutConfig(
        selectedLayout.name,
        portfolioInput.layout?.config,
        group,
        patch,
      ),
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <span className="text-xs! font-medium text-text">{t("label")}</span>
        <InfoTooltip
          iconClassName="size-3.5"
          content={
            <div className="space-y-1.5">
              <p>{t("info")}</p>
              <p>
                {t("columnsInfo", {
                  mobile: COLUMN_BASE_RESPONSIVE_CAPS.mobile,
                  tablet: COLUMN_BASE_RESPONSIVE_CAPS.tablet,
                  max: COLUMN_BASE_COLUMN_LIMITS.max,
                })}
              </p>
            </div>
          }
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div
          className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap"
          role="group"
          aria-label={t("ariaGroup")}
        >
          {layouts.map((layout) => {
            const selected = layout.id === portfolioInput.layout?.layout_id;
            return (
              <Button
                key={layout.id}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleSelectLayout(layout.id, layout.name)}
                aria-pressed={selected}
                className={cn(
                  "cursor-pointer p-2 px-1 text-xs! text-[0.7rem]! capitalize active:scale-100",
                  selected
                    ? "border-text/25 bg-text text-bg font-medium hover:bg-text hover:text-bg"
                    : "border-border/50 bg-transparent text-text-muted hover:border-border hover:bg-fg/50 hover:text-text",
                )}
              >
                {formatLayoutLabel(layout.name)}
              </Button>
            );
          })}
        </div>

        {/* The picked layout's options, inline and quiet: only the ones it supports. */}
        {supportsConfig ? (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 sm:border-l sm:border-border sm:pl-5">
            {supportsShapeConfig ? (
              <div className="flex items-center gap-2.5">
                <span className="text-xs! text-text-muted">{t("columns")}</span>
                <Slider
                  className="w-24"
                  min={COLUMN_BASE_COLUMN_LIMITS.min}
                  max={COLUMN_BASE_COLUMN_LIMITS.max}
                  step={1}
                  value={[columns]}
                  aria-label={t("columns")}
                  onValueChange={(value) => {
                    const next = value[0];
                    if (typeof next === "number") {
                      updateLayoutConfig("layout", { columns: next });
                    }
                  }}
                />
                <span className="w-5 text-xs! font-medium tabular-nums text-text">
                  {columns}
                </span>
              </div>
            ) : null}
            <div className="flex items-center gap-1.5">
              <Switch
                id="layout-show-title"
                checked={showTitle}
                onCheckedChange={(checked) =>
                  updateLayoutConfig("items", { show_title: checked })
                }
              />
              <label
                htmlFor="layout-show-title"
                className="cursor-pointer pl-1 text-xs! text-text-muted"
              >
                {t("showTitles")}
              </label>
              <InfoTooltip
                iconClassName="size-3.5"
                content={<p className="text-sm">{t("showTitlesHint")}</p>}
              />
            </div>
          </div>
        ) : null}
      </div>

      {selectedLayout ? (
        <p className="max-w-xl text-xs! leading-relaxed text-text-muted">
          <span className="font-medium text-text">
            {t("recommendationLabel")}:
          </span>{" "}
          {t(`recommendations.${selectedLayout.name}`)}
        </p>
      ) : null}
    </div>
  );
}
