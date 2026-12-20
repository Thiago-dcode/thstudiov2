import { artistPath } from "@repo/common-lib/utils/artist-path";
import { tiptapToPlainText } from "@repo/common-lib/utils/tiptap";
import { EDITORIAL_LINK_CLASS } from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { localePrefix } from "@/i18n/routing";
import { PublicBreadcrumbs } from "@/lib/components/public-breadcrumbs";
import {
  isMissingResponse,
  type PageSearchParams,
  resolveLocale,
  toQueryString,
} from "@/lib/seo/core";
import {
  artistDisplayName,
  buildOfficialJournalJsonLd,
  JsonLd,
} from "@/lib/seo/json-ld";
import { buildStaticPageMetadata } from "@/lib/seo/static-metadata";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import { JournalArticle } from "@/modules/journals/components/journal-article";
import { getPublicOfficialJournal } from "@/modules/journals/get-public-official-journal";
import {
  officialJournalPath,
  officialJournalsPath,
  primaryCategory,
} from "@/modules/journals/journal.paths";
import { toIsoDate } from "@/modules/journals/journal.utils";
import { getCategories } from "../../_components/journals-index.data";
import { OfficialJournalNeighbours } from "../../_components/official-journal-neighbours";

type Props = {
  params: Promise<{ locale: string; category: string; slug: string }>;
  searchParams: Promise<PageSearchParams>;
};

/** The entry, or a 404 when it is missing, not official, or has no primary category (no public URL). */
async function loadEntry(slug: string) {
  const response = await getPublicOfficialJournal(slug);
  if (isMissingResponse(response)) notFound();
  const journal = response.data;
  if (!journal?.is_official) notFound();
  const primary = primaryCategory(journal);
  if (!primary) notFound();
  return { journal, primary };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  const { journal, primary } = await loadEntry(slug);

  const noindex = !journal.is_active;
  const authorName = artistDisplayName(journal.author);
  const description =
    journal.seo_description?.trim() || tiptapToPlainText(journal.content);
  const publishedTime = toIsoDate(journal.published_at ?? journal.created_at);
  const modifiedTime = toIsoDate(
    journal.updated_at ?? journal.published_at ?? journal.created_at,
  );
  const tags = journal.categories.map((c) => c.name).filter(Boolean);

  return buildStaticPageMetadata({
    path: officialJournalPath(primary, journal.slug),
    title: journal.seo_title?.trim() || journal.title,
    description,
    locale,
    image: noindex ? null : journal.cover_image,
    ogType: "article",
    article: {
      publishedTime,
      modifiedTime,
      authors: [authorName],
      tags: tags.length ? tags : undefined,
    },
    noindex,
  });
}

export default async function OfficialJournalDetailPage({
  params,
  searchParams,
}: Props) {
  const { locale, category, slug } = await params;

  const [t, tEdit, { journal, primary }, userAuth, publicCategories] =
    await Promise.all([
      getTranslations("journals"),
      getTranslations("artists.editAria"),
      loadEntry(slug),
      userSession(),
      getCategories(),
    ]);

  // Drafts 404 before anything else, so a wrong-category URL never reveals one exists.
  const canEdit = userAuth?.id === journal.user_id;
  if (!journal.is_active && !canEdit && userAuth?.role?.name !== "ADMIN") {
    notFound();
  }

  // Viewable through any public category the entry carries; anything else goes to the primary URL.
  const viewedCategory = journal.categories.find((c) => c.slug === category);
  const isViewable =
    category === primary ||
    (viewedCategory !== undefined &&
      publicCategories.some((c) => c.slug === category));
  if (!isViewable) {
    permanentRedirect(
      `${localePrefix(resolveLocale(locale))}${officialJournalPath(primary, journal.slug)}${toQueryString(await searchParams)}`,
    );
  }
  const categoryName =
    viewedCategory?.name ??
    publicCategories.find((c) => c.slug === category)?.name ??
    category;
  const categoryPath = officialJournalsPath(category);
  const primaryPath = officialJournalPath(primary, journal.slug);

  const authorName = artistDisplayName(journal.author);
  const authorProfession = journal.author.profession?.trim() || null;
  const authorAvatar = journal.author.avatar || null;
  const isAuthorShareReady = journal.author.is_share_ready === true;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col px-5 py-6 tablet:px-10 tablet:py-10">
      {journal.is_active && (
        <JsonLd
          data={buildOfficialJournalJsonLd(
            journal,
            locale,
            t("label"),
            primaryPath,
            { name: categoryName, path: categoryPath },
          )}
        />
      )}

      <PublicBreadcrumbs
        ariaLabel={t("breadcrumbAria")}
        items={[
          { url: officialJournalsPath(), title: t("label"), isActive: false },
          { url: categoryPath, title: categoryName, isActive: false },
          {
            url: officialJournalPath(category, journal.slug),
            title: journal.title,
            isActive: true,
          },
        ]}
      />

      <JournalArticle
        journal={journal}
        locale={locale}
        author={{
          name: authorName,
          profession: authorProfession,
          avatar: authorAvatar,
          href: isAuthorShareReady
            ? artistPath(journal.author.username)
            : undefined,
        }}
        categoryHref={(slug) =>
          publicCategories.some((c) => c.slug === slug)
            ? officialJournalsPath(slug)
            : null
        }
        canEdit={canEdit}
        editHref={`/atelier/journal/edit/${encodeURIComponent(journal.slug)}`}
        labels={{
          published: t("publishedLabel"),
          updated: t("updatedLabel"),
          edit: tEdit("editJournal"),
        }}
      />

      <OfficialJournalNeighbours
        prev={journal.prev}
        next={journal.next}
        labels={{
          nav: t("neighboursNav"),
          previous: t("previous"),
          next: t("next"),
          previousShort: t("previousShort"),
          nextShort: t("nextShort"),
        }}
      />

      <div className="mt-16 flex justify-center tablet:mt-20">
        <Link
          href={officialJournalsPath()}
          className={cn(
            EDITORIAL_LINK_CLASS,
            "inline-flex min-h-11 items-center text-text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em",
          )}
        >
          {t("backToJournal")}
        </Link>
      </div>
    </div>
  );
}
