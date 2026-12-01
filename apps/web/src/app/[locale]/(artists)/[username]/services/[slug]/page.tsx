import { PLATFORM_CURRENCY_SYMBOL } from "@repo/common-lib/constants/limits";
import { SERVICE_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import {
  artistListPath,
  artistServicePath,
} from "@repo/common-lib/utils/artist-path";
import { sanitizeRichText } from "@repo/common-lib/utils/sanitize-html";
import {
  EDITORIAL_LABEL_CLASS,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { Button } from "@repo/ui/components/shadcn/button";
import { cn } from "@repo/ui/lib/utils";
import { Check, Circle, Mail, Pencil } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArtistBreadcrumb } from "@/app/[locale]/(artists)/__components/artist-breadcrumb";
import { ArtistContactDialog } from "@/app/[locale]/(artists)/__components/artist-contact.dialog";
import { ArtistNeighboursNav } from "@/app/[locale]/(artists)/__components/artist-neighbours-nav";
import { ArtistRelatedWork } from "@/app/[locale]/(artists)/__components/artist-related-work";
import { Link } from "@/i18n/navigation";
import { urlLocaleToLanguageCode } from "@/i18n/routing";
import { RichText } from "@/lib/components/rich-text/rich-text";
import Web from "@/lib/components/web-page.component";
import { buildSeoMetadata } from "@/lib/seo/build-metadata";
import {
  isMissingResponse,
  type PageSearchParams,
  resolveUsername,
} from "@/lib/seo/core";
import {
  artistDisplayName,
  buildServiceJsonLd,
  JsonLd,
} from "@/lib/seo/json-ld";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import userPortfolioService from "@/modules/user-portfolios/user-portfolio.service";
import userServiceService from "@/modules/user-services/user-service.service";
import { getArtistProfile } from "@/modules/users/get-artist-share-ready";

type Props = {
  params: Promise<{ locale: string; username: string; slug: string }>;
  searchParams: Promise<PageSearchParams>;
};

export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { locale, username, slug } = await params;
  await resolveUsername(locale, username, `/services/${slug}`, searchParams);
  const response = await userServiceService.getSeoMetadata(
    username,
    slug,
    urlLocaleToLanguageCode(locale),
  );
  // Resolved before the first byte, so a missing or blocked service is a real 404.
  if (isMissingResponse(response)) notFound();
  const { data } = response;
  if (!data) return { robots: { index: false, follow: false } };

  return buildSeoMetadata(data, locale, { title: slug });
}

/** "What's included" / "Terms": one step above the kit's 12px label, so the lists read as content. */
const DETAIL_HEADING_CLASS = "text-sm!";

/**
 * Below tablet, room for the sticky contact bar, scoped by `:has` so it only applies while the bar
 * is rendered:
 * - the site footer (the only <footer> on the page) gets the bar's height as bottom padding, so its
 *   language and theme controls scroll clear of the bar. Not <body>: it is `h-dvh`, so padding there
 *   adds no scroll room;
 * - `scroll-padding-bottom`, so Tab scrolls a control that is under the bar into view.
 * 5rem ≈ the bar's height plus its own padding.
 */
const STICKY_CONTACT_SPACE_CSS =
  "@media (width < 48rem) { body:has([data-sticky-contact]) footer { padding-bottom: calc(5rem + env(safe-area-inset-bottom)); } html:has([data-sticky-contact]) { scroll-padding-bottom: 5rem; } }";

export default async function Page({ params, searchParams }: Props) {
  const { locale, username, slug } = await params;
  // Repeated from `generateMetadata` on purpose: see `resolveUsername`.
  await resolveUsername(locale, username, `/services/${slug}`, searchParams);

  const [t, tEdit, response, userAuth, profile] = await Promise.all([
    getTranslations("artists.services"),
    getTranslations("artists.editAria"),
    userServiceService.getByUsernameWithNeighbours(username, slug),
    userSession(),
    getArtistProfile(username),
  ]);

  const service = response.data;
  if (!service || service.blocked_at) {
    notFound();
  }

  const canEdit = userAuth?.id === service.user_id;
  // A deactivated service is hidden from visitors; its owner can still preview it.
  if (!service.is_active && !canEdit) {
    notFound();
  }
  // The API only links a portfolio this viewer may see, and the portfolio read applies the same
  // rule again, so a hidden one never renders. Its slug comes from the service, hence after it.
  const relatedPortfolio = service.portfolio
    ? (
        await userPortfolioService.getByUsername(
          username,
          service.portfolio.slug,
        )
      ).data
    : null;
  // Locality + primary discipline feed `areaServed` / `serviceType` — what local service searches
  // ("wedding photographer in A Coruña") match on.
  const artist = {
    username,
    name: profile ? artistDisplayName(profile) : `@${username}`,
    city: profile?.address?.city,
    region: profile?.address?.state,
    countryCode: profile?.address?.country_code,
    discipline: profile?.categories?.[0]?.name,
  };
  const hasDetails = service.features.length > 0 || service.terms.length > 0;
  const descriptionHtml = sanitizeRichText(
    service.description,
    SERVICE_DESCRIPTION_ALLOWED_TAGS,
  );
  const hasDescription = Boolean(descriptionHtml);
  // By code point, so the cut never splits a surrogate pair (emoji).
  const contactSubject = t("contactSubject", {
    title: Array.from(service.title).slice(0, 200).join(""),
  });

  return (
    <Web.Container className="">
      <JsonLd
        data={buildServiceJsonLd(service, artist, locale, t("pageTitle"))}
      />
      <ArtistBreadcrumb
        username={username}
        items={[
          {
            url: artistListPath(username, "services"),
            title: t("pageTitle"),
            isActive: false,
          },
          {
            url: artistServicePath(username, slug),
            title: service.title,
            isActive: true,
          },
        ]}
      />

      <div className="grid grid-cols-1 gap-10 md:grid-cols-12 md:gap-16">
        {/* Left Column: Image */}
        <div className="md:col-span-5">
          <div className="sticky top-24 space-y-6">
            {service.thumbnail ? (
              <div className="relative aspect-4/3 w-full overflow-hidden border border-border/30 bg-fg">
                <Image
                  src={service.thumbnail}
                  alt={service.title}
                  fill
                  className="object-cover"
                  sizes="(max-width: 768px) 100vw, 40vw"
                  priority
                />
              </div>
            ) : (
              <div className="relative aspect-4/3 w-full flex flex-col items-center justify-center gap-3 border border-border/20 bg-fg">
                <span className="font-serif text-7xl  text-text-muted/10">
                  {service.title.charAt(0)}
                </span>
              </div>
            )}

            {service.show_price && service.price != null && (
              <div className="flex items-baseline justify-between">
                <span className="font-serif text-xl text-text-muted  tracking-tight">
                  {PLATFORM_CURRENCY_SYMBOL}
                  {service.price.toFixed(2)}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Content */}
        <div className="md:col-span-7 flex flex-col">
          <header className="pb-8">
            <div className="flex items-start justify-between gap-4">
              {/* One step below the kit's `section` size: a service name reads as a title, not a banner. */}
              <h1
                className={cn(
                  editorialHeadlineClass("section"),
                  "text-2xl! tablet:text-3xl! laptop:text-4xl!",
                )}
              >
                {service.title}
              </h1>
              {canEdit && (
                <Link
                  href={`/atelier/services/edit/${service.slug}`}
                  aria-label={tEdit("editService")}
                  className="mt-2 inline-flex size-11 shrink-0 items-center justify-center text-text-muted transition-colors hover:text-text"
                >
                  <Pencil className="size-3.5" />
                </Link>
              )}
            </div>
          </header>

          <div className="h-px bg-border/40" />

          {hasDescription && (
            <div className="py-8">
              <RichText
                html={descriptionHtml}
                allowedTags={SERVICE_DESCRIPTION_ALLOWED_TAGS}
                className="text-lg! leading-[1.75]! text-text-muted md:text-xl! md:leading-[1.8]!"
              />
            </div>
          )}

          {/* The page's primary action, right after what the service is. From tablet up it sits
              here; on phones it lives in the sticky bar at the end of the page instead. Not in
              the sticky left column: on phones that one renders before the <h1>. */}
          <div
            className={cn(
              "hidden tablet:block",
              hasDescription ? "pb-8" : "pt-8 pb-8",
            )}
          >
            <ArtistContactDialog
              surface="service_detail"
              defaultSubject={contactSubject}
            >
              <Button variant="primary" className="min-h-11 px-5 text-sm">
                <Mail aria-hidden="true" />
                {t("contactDetail")}
              </Button>
            </ArtistContactDialog>
          </div>

          {hasDetails && (
            <>
              <div className="h-px bg-border/40" />

              <div className="grid grid-cols-1 gap-10 py-8 sm:grid-cols-2 sm:gap-12">
                {service.features.length > 0 && (
                  <section className="space-y-5">
                    {/* h2 (not h4): the page's only other heading is the h1 service title. */}
                    <h2
                      className={cn(
                        EDITORIAL_LABEL_CLASS,
                        DETAIL_HEADING_CLASS,
                      )}
                    >
                      {t("whatsIncluded")}
                    </h2>
                    <ul className="space-y-3.5">
                      {service.features.map((feature) => (
                        <li
                          key={feature.id}
                          className="flex items-start gap-3 text-base leading-relaxed text-text/80"
                        >
                          <Check className="mt-1 size-4 shrink-0 text-text-muted/60" />
                          <span className="min-w-0 wrap-break-word">
                            {feature.title}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {service.terms.length > 0 && (
                  <section className="space-y-5">
                    <h2
                      className={cn(
                        EDITORIAL_LABEL_CLASS,
                        DETAIL_HEADING_CLASS,
                      )}
                    >
                      {t("terms")}
                    </h2>
                    <ul className="space-y-3.5">
                      {service.terms.map((term) => (
                        <li
                          key={term.id}
                          className="flex items-start gap-3 text-base leading-relaxed text-text-muted"
                        >
                          <Circle className="mt-2.5 size-1.5 shrink-0 fill-current opacity-40" />
                          <span className="min-w-0 wrap-break-word">
                            {term.title}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Full width under the service: a gallery needs more room than the text column. */}
      {relatedPortfolio && (
        <ArtistRelatedWork
          username={username}
          portfolio={relatedPortfolio}
          labels={{
            heading: t("relatedWork"),
            viewAll: t("viewFullPortfolio"),
          }}
        />
      )}

      <ArtistNeighboursNav
        kind="services"
        username={username}
        prev={service.prev}
        next={service.next}
        labels={{
          nav: t("neighboursNav"),
          previous: t("previous"),
          next: t("next"),
          previousShort: t("previousShort"),
          nextShort: t("nextShort"),
        }}
      />

      {/* Phones: the contact action stays in reach while the visitor scrolls. Shown to the owner
          too, so they preview the page visitors get (the dialog tells them it's their own page).
          z-40 keeps it under the cookie banner (z-50) until that's answered. The space it needs is
          reserved in the site footer (the <style> below, see STICKY_CONTACT_SPACE_CSS), not inside
          this container, or the bar would cover the footer's language and theme controls. */}
      <style>{STICKY_CONTACT_SPACE_CSS}</style>
      <div
        data-sticky-contact
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-bg px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] tablet:hidden"
      >
        <ArtistContactDialog
          surface="service_detail"
          defaultSubject={contactSubject}
        >
          <Button variant="primary" className="min-h-11 w-full text-sm">
            <Mail aria-hidden="true" />
            {t("contactDetail")}
          </Button>
        </ArtistContactDialog>
      </div>
    </Web.Container>
  );
}
