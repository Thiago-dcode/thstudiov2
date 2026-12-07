import { getTranslations } from "next-intl/server";
import { PORTFOLIO_DEMO_PHOTOS } from "./portfolio-demo.data";
import {
  PortfolioDemoBoard,
  type PortfolioDemoCopy,
} from "./portfolio-demo-board";

/**
 * Step 3's interactive stand-in for a screenshot: photos to drag into order and the three
 * portfolio layouts to switch between. The choice is kept in `FirstMinutesProvider`, so step 4
 * shows it published. Nothing is saved.
 */
export async function PortfolioDemo({ label }: { label: string }) {
  const t = await getTranslations("landing.firstMinutes");

  const copy: PortfolioDemoCopy = {
    label,
    hint: t("portfolioDemo.hint"),
    layout: t("portfolioDemo.layout"),
    layouts: t.raw("portfolioDemo.layouts") as PortfolioDemoCopy["layouts"],
    // ICU placeholders are filled per photo on the client.
    dragLabel: t.raw("portfolioDemo.dragLabel") as string,
    photoLabel: t.raw("portfolioDemo.photoLabel") as string,
  };

  return <PortfolioDemoBoard copy={copy} photos={PORTFOLIO_DEMO_PHOTOS} />;
}
