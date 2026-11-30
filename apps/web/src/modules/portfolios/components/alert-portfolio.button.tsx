"use client";

import { PORTFOLIO_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import { htmlToText } from "@repo/common-lib/utils/rich-text";
import { useTranslations } from "next-intl";
import { AlertButton } from "@/lib/components/alert-button";
import { usePortfolio } from "../providers/create-update-portfolio.provider";

export function AlertPortfolioButton() {
  const t = useTranslations("atelier.common");
  const { portfolioInput, currentPortfolio, isPending, canSubmit } =
    usePortfolio();

  const hasUnsavedWork =
    isPending ||
    !!currentPortfolio ||
    !!(
      portfolioInput.title ||
      htmlToText(
        portfolioInput.description,
        PORTFOLIO_DESCRIPTION_ALLOWED_TAGS,
      ) ||
      portfolioInput.portfolioItems.length
    );

  return (
    <AlertButton
      condition={!hasUnsavedWork || !canSubmit}
      skipPath="atelier/portfolios"
      navigateTo={
        currentPortfolio
          ? `/atelier/portfolios/edit/${currentPortfolio.slug}`
          : "/atelier/portfolios/create"
      }
      label={currentPortfolio ? t("editingPortfolio") : t("creatingPortfolio")}
    />
  );
}
