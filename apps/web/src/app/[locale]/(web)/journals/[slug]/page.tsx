import { tiptapToPlainText } from "@repo/common-lib/utils/tiptap";
import {
  EDITORIAL_LABEL_CLASS,
  EDITORIAL_LINK_CLASS,
  EditorialHeader,
} from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import { Pencil } from "lucide-react";
import type { Metadata } from "next";
import NextImage from "next/image";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { isMissingResponse, SITE_NAME } from "@/lib/seo/core";
import { buildInternalJournalJsonLd, JsonLd } from "@/lib/seo/json-ld";
import { buildStaticPageMetadata } from "@/lib/seo/static-metadata";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import { JournalContent } from "@/modules/journals/components/journal-content";
import { getPublicInternalJournal } from "@/modules/journals/get-public-internal-journal";
import { InternalJournalNeighbours } from "../_components/internal-journal-neighbours";

type Props = {
  params: Promise<{ locale: string; slug: string }>;
};

function toIsoDate(value?: Date | string | null): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function formatEditorialDate(
  value: Date | string,
  locale: string,
): string | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function utcDayKey(value?: Date | string | null): string | null {
  const iso = toIsoDate(value);
  return iso ? iso.slice(0, 10) : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  const response = await getPublicInternalJournal(slug);

  if (isMissingResponse(response)) notFound();
  const journal = response.data;
  if (!journal?.is_internal) notFound();

  const noindex = !journal.is_active;
  const description =
    journal.seo_description?.trim() || tiptapToPlainText(journal.content);
  const publishedTime = toIsoDate(journal.published_at ?? journal.created_at);
  const modifiedTime = toIsoDate(
    journal.updated_at ?? journal.published_at ?? journal.created_at,
  );
  const tags = journal.categories.map((c) => c.name).filter(Boolean);

  return buildStaticPageMetadata({
    path: `/journals/${encodeURIComponent(journal.slug)}`,
    title: journal.seo_title?.trim() || journal.title,
    description,
    locale,
    image: noindex ? null : journal.cover_image,
    ogType: "article",
    article: {
      publishedTime,
      modifiedTime,
      authors: [SITE_NAME],
      tags: tags.length ? tags : undefined,
    },
    noindex,
  });
}

export default async function InternalJournalDetailPage({ params }: Props) {
  const { locale, slug } = await params;

  const [t, tEdit, response, userAuth] = await Promise.all([
    getTranslations("journals"),
    getTranslations("artists.editAria"),
    getPublicInternalJournal(slug),
    userSession(),
  ]);

  if (isMissingResponse(response)) notFound();
  const journal = response.data;
  if (!journal?.is_internal) notFound();

  const canEdit = userAuth?.id === journal.user_id;
  if (!journal.is_active && !canEdit && userAuth?.role?.name !== "ADMIN") {
    notFound();
  }

  const publishedRaw = journal.published_at ?? journal.created_at;
  const publishedIso = toIsoDate(publishedRaw);
  const publishedFormatted = publishedIso
    ? formatEditorialDate(publishedRaw, locale)
    : null;
  const updatedIso = toIsoDate(journal.updated_at);
  const updatedFormatted = updatedIso
    ? formatEditorialDate(journal.updated_at, locale)
    : null;
  const showUpdated =
    Boolean(updatedIso && updatedFormatted) &&
    utcDayKey(publishedRaw) !== utcDayKey(journal.updated_at);

  const categoryLabel = journal.categories
    .map((c) => c.name)
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col px-5 py-20 tablet:px-10 tablet:py-28">
      {journal.is_active && (
        <JsonLd
          data={buildInternalJournalJsonLd(journal, locale, t("label"))}
        />
      )}

      <article className="mx-auto w-full max-w-6xl">
        <EditorialHeader
          align="center"
          as="h1"
          size="page"
          label={t("label")}
          qualifier={categoryLabel || undefined}
          title={journal.title}
          standfirst={journal.seo_description?.trim() || undefined}
        >
          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 border-t border-border pt-5">
            <p className={EDITORIAL_LABEL_CLASS}>
              <span>{t("bylineLabel")} </span>
              <span className="text-text">{SITE_NAME}</span>
            </p>

            {publishedIso && publishedFormatted ? (
              <p className={EDITORIAL_LABEL_CLASS}>
                <span>{t("publishedLabel")} </span>
                <time dateTime={publishedIso} className="tabular-nums">
                  {publishedFormatted}
                </time>
              </p>
            ) : null}

            {showUpdated && updatedIso && updatedFormatted ? (
              <p className={EDITORIAL_LABEL_CLASS}>
                <span>{t("updatedLabel")} </span>
                <time dateTime={updatedIso} className="tabular-nums">
                  {updatedFormatted}
                </time>
              </p>
            ) : null}

            {canEdit ? (
              <Link
                href={`/atelier/journal/edit/${encodeURIComponent(journal.slug)}`}
                className={cn(
                  EDITORIAL_LINK_CLASS,
                  "inline-flex min-h-11 items-center gap-1.5 text-text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em",
                )}
              >
                <Pencil className="size-3" aria-hidden="true" />
                {tEdit("editJournal")}
              </Link>
            ) : null}
          </div>
        </EditorialHeader>

        {journal.cover_image ? (
          <figure className="mt-10 tablet:mt-14">
            <div className="relative aspect-[16/9] w-full overflow-hidden bg-fg">
              <NextImage
                src={journal.cover_image}
                alt={journal.title}
                fill
                priority
                sizes="(min-width: 1280px) 1152px, 100vw"
                className="object-cover"
              />
            </div>
          </figure>
        ) : null}

        <div className="mx-auto mt-12 w-full max-w-[42rem] tablet:mt-16">
          <JournalContent content={journal.content} />
        </div>
      </article>

      <InternalJournalNeighbours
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
          href="/journals"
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
