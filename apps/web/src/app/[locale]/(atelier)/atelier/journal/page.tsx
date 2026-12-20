import { AppPagination } from "@repo/ui/components/custom/app-pagination";
import { buttonVariants } from "@repo/ui/components/shadcn/button";
import { cn } from "@repo/ui/lib/utils";
import { NotebookPen, Plus } from "lucide-react";
import NextImage from "next/image";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import journalService from "@/modules/journals/journal.service";
import {
  AdminPageContainer,
  AdminPageEmptyState,
  AdminPageTitle,
} from "../../__components/admin-page.component";
import { JournalAtelierCard } from "./_components/journal-atelier-card";

const COVER_SIZES = "(min-width: 640px) 320px, 100vw";
const JOURNALS_PER_PAGE = 12;

type Props = {
  searchParams: Promise<{ page?: string }>;
};

function parsePage(raw: string | undefined): number {
  if (!raw) return 1;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 1 ? n : 1;
}

function JournalCoverPreview({
  src,
  alt,
}: {
  src: string | null;
  alt: string;
}) {
  return (
    <div className="relative aspect-[3/2] w-full overflow-hidden bg-fg-1">
      {src ? (
        <NextImage
          src={src}
          alt={alt}
          fill
          sizes={COVER_SIZES}
          className="object-cover transition-transform duration-700 ease-out group-hover:scale-[1.02]"
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center bg-fg-1 text-text-muted/40">
          <NotebookPen className="size-8 stroke-[1.5]" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

export default async function JournalPage({ searchParams }: Props) {
  const [t, tPagination, userAuth] = await Promise.all([
    getTranslations("atelier.journal"),
    getTranslations("search.pagination"),
    userSession(),
  ]);
  if (!userAuth) {
    redirect("/");
  }

  const { page: rawPage } = await searchParams;
  const page = parsePage(rawPage);

  const journalsResponse = await journalService.findAllForOwner({
    page,
    per_page: JOURNALS_PER_PAGE,
  });

  if (journalsResponse.error) {
    return <div>{journalsResponse.error.message || t("loadError")}</div>;
  }

  const journals = journalsResponse.data;

  return (
    <AdminPageContainer>
      <AdminPageTitle title={t("pageTitle")} info={t("pageInfo")}>
        <Link
          href="/atelier/journal/create"
          className={cn(
            buttonVariants({ variant: "primary" }),
            "min-h-11 gap-2",
          )}
        >
          <Plus className="size-4" aria-hidden="true" />
          <span>{t("createButtonLabel")}</span>
        </Link>
      </AdminPageTitle>

      {journals.length > 0 ? (
        <>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),20rem))] gap-6">
            {journals.map((journal) => (
              <JournalAtelierCard
                key={journal.id}
                username={userAuth.username}
                item={{
                  id: journal.id,
                  slug: journal.slug,
                  title: journal.title,
                  is_active: journal.is_active,
                  is_official: journal.is_official,
                  primary_category_slug: journal.primary_category_slug ?? null,
                  media: (
                    <JournalCoverPreview
                      src={journal.cover_image}
                      alt={journal.title}
                    />
                  ),
                }}
              />
            ))}
          </div>
          {journalsResponse.pagination &&
          journalsResponse.pagination.last_page > 1 ? (
            <div className="mt-8">
              <AppPagination
                pagination={journalsResponse.pagination}
                buildHref={(p) =>
                  p <= 1 ? "/atelier/journal" : `/atelier/journal?page=${p}`
                }
                labels={{
                  previous: tPagination("previous"),
                  next: tPagination("next"),
                  previousAria: tPagination("previousAria"),
                  nextAria: tPagination("nextAria"),
                }}
              />
            </div>
          ) : null}
        </>
      ) : (
        <AdminPageEmptyState
          icon={<NotebookPen />}
          description={t("emptyStateDescription")}
        >
          <Link
            href="/atelier/journal/create"
            className={cn(
              buttonVariants({ variant: "primary" }),
              "min-h-11 gap-2",
            )}
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>{t("createButtonLabel")}</span>
          </Link>
        </AdminPageEmptyState>
      )}
    </AdminPageContainer>
  );
}
