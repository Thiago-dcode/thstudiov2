import {
  artistListPath,
  artistServicePath,
} from "@repo/common-lib/utils/artist-path";
import { normalizeUsername } from "@repo/common-lib/utils/username";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArtistBreadcrumb } from "@/app/[locale]/(artists)/__components/artist-breadcrumb";
import { ArtistContactDialog } from "@/app/[locale]/(artists)/__components/artist-contact.dialog";
import { ArtistContactTrigger } from "@/app/[locale]/(artists)/__components/artist-contact-trigger";
import { buildArtistListMetadata } from "@/app/[locale]/(artists)/__components/artist-list-metadata";
import Web from "@/lib/components/web-page.component";
import { type PageSearchParams, resolveUsername } from "@/lib/seo/core";
import {
  artistDisplayName,
  buildArtistListJsonLd,
  JsonLd,
} from "@/lib/seo/json-ld";
import { ServiceCard } from "@/modules/user-services/components/service-card";
import userServiceService from "@/modules/user-services/user-service.service";
import { getArtistProfile } from "@/modules/users/get-artist-share-ready";

type Props = {
  params: Promise<{ locale: string; username: string }>;
  searchParams: Promise<PageSearchParams>;
};

const PUBLIC_FILTERS = { is_active: true, blocked: false } as const;

export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { locale, username: rawUsername } = await params;
  await resolveUsername(locale, rawUsername, "/services", searchParams);
  const username = normalizeUsername(rawUsername);
  const { data } = await userServiceService.getAllByUsername(
    username,
    PUBLIC_FILTERS,
  );
  const services = (data ?? []).filter((s) => s.is_active);
  return buildArtistListMetadata({
    kind: "services",
    locale,
    username,
    count: services.length,
    image: services[0]?.thumbnail,
  });
}

export default async function Page({ params, searchParams }: Props) {
  const { locale, username: rawUsername } = await params;
  // Repeated from `generateMetadata` on purpose: see `resolveUsername`.
  await resolveUsername(locale, rawUsername, "/services", searchParams);
  const username = normalizeUsername(rawUsername);

  const [t, response, profile] = await Promise.all([
    getTranslations("artists.services"),
    userServiceService.getAllByUsername(username, PUBLIC_FILTERS),
    getArtistProfile(username),
  ]);

  if (!response.data) {
    notFound();
  }

  const services = response.data.filter((s) => s.is_active);
  const name = profile ? artistDisplayName(profile) : `@${username}`;

  return (
    <Web.Container>
      {profile?.is_share_ready && services.length > 0 && (
        <JsonLd
          data={buildArtistListJsonLd({ username, name }, locale, {
            path: artistListPath(username, "services"),
            name: t("listTitle", { name }),
            items: services.map((s) => ({
              name: s.title,
              path: artistServicePath(username, s.slug),
              image: s.thumbnail,
            })),
          })}
        />
      )}
      <ArtistBreadcrumb
        username={username}
        items={[
          {
            url: artistListPath(username, "services"),
            title: t("pageTitle"),
            isActive: true,
          },
        ]}
      />

      <Web.Header
        align="start"
        title={t("pageTitle")}
        description={t("listIntro", { name })}
      />

      {services.length > 0 ? (
        <section className=" grid-cols-1 tablet:grid-cols-2 gap-5 grid laptop:grid-cols-3 desktop-lg:grid-cols-5 tablet:gap-6">
          {services.map((service) => (
            <ServiceCard
              key={service.id}
              service={service}
              username={username}
            />
          ))}
        </section>
      ) : (
        <div className="flex min-h-[40vh] items-center justify-center border-t border-border font-serif text-lg italic text-text-muted">
          {t("empty")}
        </div>
      )}

      {/* After the list, the next step: one quiet way to ask about a service. */}
      <div className="mt-16 border-t border-border pt-8 tablet:mt-24">
        <ArtistContactDialog surface="service_list">
          <ArtistContactTrigger label={t("contactList")} />
        </ArtistContactDialog>
      </div>
    </Web.Container>
  );
}
