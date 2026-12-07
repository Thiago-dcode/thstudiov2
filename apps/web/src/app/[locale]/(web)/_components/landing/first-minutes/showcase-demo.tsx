import { artistPortfolioPath } from "@repo/common-lib/utils/artist-path";
import { getTranslations } from "next-intl/server";
import { getGalleryLabels } from "@/lib/gallery-labels";
import { PORTFOLIO_DEMO_PHOTOS } from "./portfolio-demo.data";
import { type ShowcaseDemoCopy, ShowcaseDemoView } from "./showcase-demo-view";

/**
 * Step 4's stand-in for a screenshot: the portfolio arranged in step 3, as it looks published.
 * Made-up title and description; the page chrome (breadcrumbs, footer…) is left out.
 */
export async function ShowcaseDemo({ label }: { label: string }) {
  const [t, tArtists, labels] = await Promise.all([
    getTranslations("landing.firstMinutes"),
    getTranslations("artists"),
    getGalleryLabels(),
  ]);

  const copy: ShowcaseDemoCopy = {
    label,
    title: t("showcaseDemo.title"),
    description: t("showcaseDemo.description"),
    address: `a11studio.com${artistPortfolioPath(
      t("showcaseDemo.username"),
      t("showcaseDemo.slug"),
    )}`,
    pieces: tArtists("pieceCount", { count: PORTFOLIO_DEMO_PHOTOS.length }),
    edit: tArtists("editAria.editPortfolio"),
    // "Photo {number}", filled per tile on the client.
    photoLabel: t.raw("portfolioDemo.photoLabel") as string,
  };

  return (
    <ShowcaseDemoView
      copy={copy}
      labels={labels}
      photos={PORTFOLIO_DEMO_PHOTOS}
    />
  );
}
