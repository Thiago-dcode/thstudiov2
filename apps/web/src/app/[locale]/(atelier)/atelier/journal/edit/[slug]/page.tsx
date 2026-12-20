import { artistJournalPath } from "@repo/common-lib/utils/artist-path";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  AdminPageContainer,
  AdminPageTitle,
} from "@/app/[locale]/(atelier)/__components/admin-page.component";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import { primaryJournalPath } from "@/modules/journals/journal.paths";
import journalService from "@/modules/journals/journal.service";
import { CreateOrUpdateJournal } from "../../_components/create-or-update-journal";
import { DeleteJournalDialog } from "../../_components/delete-journal-dialog";

type Props = {
  params: Promise<{ slug: string }>;
};

export default async function JournalEditPage({ params }: Props) {
  const t = await getTranslations("atelier.journal");
  const tCard = await getTranslations("atelier.common.moduleCard");
  const userAuth = await userSession();
  if (!userAuth) {
    redirect("/");
  }

  const { slug } = await params;
  const journalResponse = await journalService.findOneForOwner(slug);

  if (journalResponse.error) {
    if (journalResponse.error.status_code === 404) {
      notFound();
    }
    return <div>{journalResponse.error.message || t("loadError")}</div>;
  }

  if (!journalResponse.data) {
    notFound();
  }

  const journal = journalResponse.data;
  const publicHref = journal.is_official
    ? (primaryJournalPath(journal) ?? undefined)
    : userAuth.username
      ? artistJournalPath(userAuth.username, journal.slug)
      : undefined;

  return (
    <AdminPageContainer>
      <AdminPageTitle
        title={t("editTitlePrefix", { title: journal.title })}
        publicHref={publicHref}
        publicHiddenReason={
          journal.is_active ? undefined : tCard("hiddenInactive")
        }
        info={t("pageInfo")}
      >
        <DeleteJournalDialog
          journalId={journal.id}
          journalTitle={journal.title}
        />
      </AdminPageTitle>
      <CreateOrUpdateJournal defaultJournal={journal} />
    </AdminPageContainer>
  );
}
