import { artistPortfolioPath } from "@repo/common-lib/utils/artist-path";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  AdminPageContainer,
  AdminPageTitle,
} from "@/app/[locale]/(atelier)/__components/admin-page.component";
import { hasVisibleMedia } from "@/lib/utils/visible-media";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import userPortfolioService from "@/modules/user-portfolios/user-portfolio.service";
import { CreateOrUpdatePortfolio } from "../../_components/create-update-porfolio";
import { DeletePortfolioDialog } from "../../_components/delete-portfolio-dialog";

type Props = {
  params: Promise<{ slug: string }>;
};

export default async function PortfolioDetail({ params }: Props) {
  const t = await getTranslations("atelier.portfolios");
  const tCard = await getTranslations("atelier.common.moduleCard");
  const userAuth = await userSession();
  if (!userAuth) {
    redirect("/");
  }

  const { slug } = await params;
  const portfolioResponse = await userPortfolioService.getForOwner(
    userAuth.id,
    slug,
  );

  if (portfolioResponse.error) {
    return <div>{portfolioResponse?.error?.message || t("loadError")}</div>;
  }

  if (!portfolioResponse.data) {
    notFound();
  }

  const portfolio = portfolioResponse.data;
  const publicHref = userAuth.username
    ? artistPortfolioPath(userAuth.username, portfolio.slug)
    : undefined;

  return (
    <AdminPageContainer>
      <AdminPageTitle
        title={t("editTitlePrefix", { title: portfolio.title })}
        publicHref={publicHref}
        publicHiddenReason={
          hasVisibleMedia(portfolio) ? undefined : tCard("hiddenEmpty")
        }
        info={t("pageInfo")}
      >
        <DeletePortfolioDialog
          portfolioId={portfolio.id}
          portfolioTitle={portfolio.title}
        />
      </AdminPageTitle>
      <CreateOrUpdatePortfolio defaultPortfolio={portfolio} />
    </AdminPageContainer>
  );
}
