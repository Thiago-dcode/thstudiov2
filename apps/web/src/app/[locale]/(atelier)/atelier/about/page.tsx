import { artistAboutPath } from "@repo/common-lib/utils/artist-path";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CreateOrUpdateAboutPage } from "@/modules/about-page/components/create-update-about-page";
import { DeleteAboutPageDialog } from "@/modules/about-page/components/delete-about-page-dialog";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import usersService from "@/modules/users/users.service";
import {
  AdminPageContainer,
  AdminPageTitle,
} from "../../__components/admin-page.component";

export default async function AboutPage() {
  const t = await getTranslations("atelier.about");
  const userAuth = await userSession();
  if (!userAuth) {
    redirect("/");
  }

  const aboutPageResponse = await usersService.getAboutPage(userAuth.username);
  const aboutPage = aboutPageResponse.data;
  const publicHref = aboutPage ? artistAboutPath(userAuth.username) : undefined;

  return (
    <AdminPageContainer>
      <AdminPageTitle
        title={t("pageTitle")}
        info={t("pageInfo")}
        publicHref={publicHref}
      >
        {aboutPage ? (
          <DeleteAboutPageDialog aboutPageId={aboutPage.id} />
        ) : null}
      </AdminPageTitle>
      {/* Edited in place: "View online" in the header shows the public result. Keyed on the
          stored photo so a save clears the picked file; the text fields already hold what was saved. */}
      <CreateOrUpdateAboutPage
        key={aboutPage ? `${aboutPage.id}-${aboutPage.photo ?? ""}` : "new"}
        currentAboutPage={aboutPage || undefined}
      />
    </AdminPageContainer>
  );
}
