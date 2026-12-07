import {
  artistListPath,
  artistPortfolioPath,
} from "@repo/common-lib/utils/artist-path";
import { normalizeUsername } from "@repo/common-lib/utils/username";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { buildArtistListMetadata } from "@/app/[locale]/(artists)/__components/artist-list-metadata";
import Artist from "@/app/[locale]/(artists)/__components/artist-page.component";
import { getContactSubject } from "@/app/[locale]/(artists)/__components/contact-subject";
import { Link } from "@/i18n/navigation";
import { type PageSearchParams, resolveUsername } from "@/lib/seo/core";
import {
  artistDisplayName,
  buildArtistListJsonLd,
  JsonLd,
} from "@/lib/seo/json-ld";
import { PortfolioCard } from "@/modules/portfolios/components/portfolio-card";
import userPortfolioService from "@/modules/user-portfolios/user-portfolio.service";
import { getArtistProfile } from "@/modules/users/get-artist-share-ready";

type Props = {
  params: Promise<{ locale: string; username: string }>;
  searchParams: Promise<PageSearchParams>;
};

/** Public list: deactivated portfolios are the owner's business, not visitors'. */
const PUBLIC_FILTERS = { blocked: false, is_active: true } as const;

export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { locale, username: rawUsername } = await params;
  await resolveUsername(locale, rawUsername, "/portfolios", searchParams);
  const username = normalizeUsername(rawUsername);
  const { data: portfolios } = await userPortfolioService.getAllByUsername(
    username,
    PUBLIC_FILTERS,
  );
  return buildArtistListMetadata({
    kind: "portfolios",
    locale,
    username,
    count: portfolios?.length ?? 0,
    image: portfolios?.[0]?.thumbnail,
  });
}

export default async function Page({ params, searchParams }: Props) {
  const { locale, username: rawUsername } = await params;
  // Repeated from `generateMetadata` on purpose: see `resolveUsername`.
  await resolveUsername(locale, rawUsername, "/portfolios", searchParams);
  const username = normalizeUsername(rawUsername);

  const [t, response, profile] = await Promise.all([
    getTranslations("artists.portfolios"),
    userPortfolioService.getAllByUsername(username, PUBLIC_FILTERS),
    getArtistProfile(username),
  ]);

  const portfolios = response.data || [];
  const name = profile ? artistDisplayName(profile) : `@${username}`;
  const contactSubject = await getContactSubject("portfolios", name);

  return (
    <Artist.Container>
      {profile?.is_share_ready && portfolios.length > 0 && (
        <JsonLd
          data={buildArtistListJsonLd({ username, name }, locale, {
            path: artistListPath(username, "portfolios"),
            name: t("listTitle", { name }),
            items: portfolios.map((p) => ({
              name: p.title,
              path: artistPortfolioPath(username, p.slug),
              image: p.thumbnail,
            })),
          })}
        />
      )}
      <Artist.Breadcrumbs
        username={username}
        items={[
          {
            url: artistListPath(username, "portfolios"),
            title: t("pageTitle"),
            isActive: true,
          },
        ]}
      />

      <Artist.Header
        resource={{
          title: t("pageTitle"),
          description: t("listIntro", { name }),
        }}
      />

      {portfolios.length > 0 ? (
        <Artist.List columns="grid-cols-1 phone:grid-cols-2 tablet-lg:grid-cols-3 desktop:grid-cols-4 desktop-lg:grid-cols-5">
          {portfolios.map((portfolio) => (
            <Link
              className="block w-full min-w-0"
              key={portfolio.id}
              href={artistPortfolioPath(username, portfolio.slug)}
            >
              <PortfolioCard.Item portfolio={portfolio} />
            </Link>
          ))}
        </Artist.List>
      ) : (
        <div className="flex min-h-[40vh] items-center justify-center border-t border-border font-serif text-lg italic text-text-muted">
          {t("empty")}
        </div>
      )}
      <Artist.Footer contactSubject={contactSubject} />
    </Artist.Container>
  );
}
