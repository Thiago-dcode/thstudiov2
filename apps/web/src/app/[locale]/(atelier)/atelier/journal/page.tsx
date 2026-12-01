import { Suspense } from "react";
import {
  AdminPageContainer,
  AdminPageTitle,
} from "../../__components/admin-page.component";
import { CreateOrUpdateJournal } from "./_components/create-or-update-journal";

export default async function JournalPage() {
  return (
    <AdminPageContainer>
      <AdminPageTitle title={"Tiptap"} info={"Tiptap"}></AdminPageTitle>
      <Suspense>
        <CreateOrUpdateJournal />
      </Suspense>
    </AdminPageContainer>
  );
}
