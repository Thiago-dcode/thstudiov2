import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  AdminPageContainer,
  AdminPageTitle,
} from "@/app/[locale]/(atelier)/__components/admin-page.component";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import { CreateOrUpdateJournal } from "../_components/create-or-update-journal";

export default async function JournalCreatePage() {
  const t = await getTranslations("atelier.journal");
  const userAuth = await userSession();
  if (!userAuth) {
    redirect("/");
  }

  return (
    <AdminPageContainer>
      <AdminPageTitle title={t("createTitle")} info={t("pageInfo")} />
      <CreateOrUpdateJournal />
    </AdminPageContainer>
  );
}
