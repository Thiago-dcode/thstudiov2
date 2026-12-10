import { artistCollectionPath } from "@repo/common-lib/utils/artist-path";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  AdminPageContainer,
  AdminPageTitle,
} from "@/app/[locale]/(atelier)/__components/admin-page.component";
import { hasVisibleMedia } from "@/lib/utils/visible-media";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import userCollectionService from "@/modules/user-collections/user-collection.service";
import { CreateOrUpdateCollection } from "../../_components/create-update-collection";
import { DeleteCollectionDialog } from "../../_components/delete-collection-dialog";

type Props = {
  params: Promise<{ slug: string }>;
};

export default async function CollectionEdit({ params }: Props) {
  const t = await getTranslations("atelier.collections");
  const tCard = await getTranslations("atelier.common.moduleCard");
  const userAuth = await userSession();
  if (!userAuth) {
    redirect("/");
  }

  const { slug } = await params;
  const collectionResponse = await userCollectionService.getForOwner(
    userAuth.id,
    slug,
  );

  if (collectionResponse.error) {
    return <div>{collectionResponse?.error?.message || t("loadError")}</div>;
  }

  if (!collectionResponse.data) {
    notFound();
  }

  const collection = collectionResponse.data;
  const publicHref = userAuth.username
    ? artistCollectionPath(userAuth.username, collection.slug)
    : undefined;

  return (
    <AdminPageContainer>
      <AdminPageTitle
        title={t("editTitlePrefix", { title: collection.title })}
        publicHref={publicHref}
        publicHiddenReason={
          hasVisibleMedia(collection) ? undefined : tCard("hiddenEmpty")
        }
        info={t("pageInfo")}
      >
        <DeleteCollectionDialog
          collectionId={collection.id}
          collectionTitle={collection.title}
        />
      </AdminPageTitle>
      <CreateOrUpdateCollection defaultCollection={collection} />
    </AdminPageContainer>
  );
}
