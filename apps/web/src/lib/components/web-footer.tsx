import { BrandLogo } from "@repo/ui/components/custom/brand-logo";
import { ThemeToggle } from "@repo/ui/components/custom/theme-toggle";
import { getTranslations } from "next-intl/server";
import type { ComponentType, SVGProps } from "react";
import { serverEnv } from "@/env/server";
import { Link } from "@/i18n/navigation";
import { CookieSettingsButton } from "@/lib/components/cookie-settings-button";
import { FooterSignInLink } from "@/lib/components/footer-sign-in-link";
import { RegistrationCtaButton } from "@/lib/components/registration-cta-button";
import {
  InstagramIcon,
  LinkedInIcon,
  PinterestIcon,
  YoutubeIcon,
} from "@/lib/components/social-icons";
import { WebFooterLanguageSwitcher } from "@/lib/components/web-footer-language-switcher";
import { config } from "@/lib/config";
import { DIRECTORY_PATHS, isDirectoryOpen } from "@/lib/directory-visibility";
import { SOCIAL, type SocialKey } from "@/lib/social";

const legalLinks = [
  { href: "/legal/privacy", key: "privacy" },
  { href: "/legal/terms", key: "terms" },
  { href: "/legal/cookies", key: "cookies" },
  { href: "/legal/notice", key: "notice" },
  // DSA art. 16: the notice-and-action form must be easy to find from every page.
  { href: "/report", key: "report" },
] as const;

/**
 * The two directory pages. Before this column existed, `/portfolios` had **zero** inbound links
 * anywhere in the app and `/artists` had one — inside a landing section that renders `null` when no
 * artist is featured. Both are indexable and in the sitemap, so they were effectively orphaned from
 * the crawl graph. The footer renders on every public page, which makes them reachable at depth 1.
 */
const discoverLinks = [
  { href: "/artists", key: "artists" },
  { href: "/portfolios", key: "portfolios" },
  // The discipline landings and platform journal need an inbound link from every page for the same reason.
  { href: "/for/photographers", key: "forPhotographers" },
  { href: "/journals", key: "journals" },
] as const;

/** Icon + aria-label key for each {@link SOCIAL} entry, so adding a network only needs a row here. */
const socialMeta: Record<
  SocialKey,
  {
    Icon: ComponentType<SVGProps<SVGSVGElement>>;
    labelKey: SocialKey;
  }
> = {
  instagram: { Icon: InstagramIcon, labelKey: "instagram" },
  linkedin: { Icon: LinkedInIcon, labelKey: "linkedin" },
  youtube: { Icon: YoutubeIcon, labelKey: "youtube" },
  pinterest: { Icon: PinterestIcon, labelKey: "pinterest" },
};

export const WebFooter = async ({
  artistPage = false,
  directoryLinks = true,
}: {
  /** On an artist's pages the sign-up prompt is a quiet, tracked link instead of the accent button:
   * the artist's work, not our CTA, owns the page. */
  artistPage?: boolean;
  /** `false` skips the `isDirectoryOpen()` lookup and hides the directory links. Used by the 404,
   * so that a 404 render (scanner probes included) never calls the API. */
  directoryLinks?: boolean;
} = {}) => {
  const [t, directoryOpen] = await Promise.all([
    getTranslations("footer"),
    directoryLinks ? isDirectoryOpen() : false,
  ]);
  // The directory links only once it is open; the discipline landings always.
  const visibleDiscoverLinks = discoverLinks.filter(
    (link) => directoryOpen || !DIRECTORY_PATHS.has(link.href),
  );
  const year = new Date().getFullYear();
  const supportEmail = serverEnv.SUPPORT_EMAIL;

  return (
    <footer className="w-full border-t border-fg-2 bg-bg">
      <div className="mx-auto max-w-(--screen-ultrawide) px-5 py-10 tablet:px-10 tablet:py-12">
        {/* Four columns only from `tablet-lg`: at iPad portrait (768px) the four were too narrow,
            wrapping link labels and pushing the support email past the viewport (horizontal
            scroll). Below that the brand takes its own row above three link columns. */}
        <div className="grid grid-cols-1 gap-10 phone-lg:grid-cols-2 tablet:grid-cols-3 tablet:gap-8 tablet-lg:grid-cols-4">
          <div className="flex flex-col gap-3 phone-lg:col-span-2 tablet:col-span-3 tablet-lg:col-span-1">
            {/* Wrapped in a link: the logo is the conventional way back to the home page, and it
                gives `/` an inbound link from every page instead of none. */}
            <Link href="/" aria-label={t("home")} className="w-fit">
              <BrandLogo />
            </Link>
            <p className="max-w-xs text-xs leading-relaxed tracking-wider text-text">
              {t("tagline")}
            </p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              {artistPage ? (
                <RegistrationCtaButton
                  size="sm"
                  variant="outline"
                  invitePlacement="footer"
                  className="min-h-11 w-fit border-border-em px-4 text-sm tracking-wider text-text hover:bg-fg"
                />
              ) : (
                <RegistrationCtaButton size="sm" className="w-fit" />
              )}
              <FooterSignInLink />
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <span className="text-[10px] font-medium uppercase tracking-[0.2em] text-text">
              {t("discover.heading")}
            </span>
            <nav className="flex flex-col gap-2">
              {visibleDiscoverLinks.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="w-fit text-sm tracking-wider text-text transition-colors hover:text-text"
                >
                  {t(`discover.${link.key}`)}
                </Link>
              ))}
            </nav>
          </div>

          <div className="flex flex-col gap-3">
            <span className="text-[10px] font-medium uppercase tracking-[0.2em] text-text">
              {t("legal.heading")}
            </span>
            <nav className="flex flex-col gap-2">
              {legalLinks.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="w-fit text-sm tracking-wider text-text transition-colors hover:text-text"
                >
                  {t(`legal.${link.key}`)}
                </Link>
              ))}
              <CookieSettingsButton />
            </nav>
          </div>

          <div className="flex flex-col gap-3">
            <span className="text-[10px] font-medium uppercase tracking-[0.2em] text-text">
              {t("contact.heading")}
            </span>
            <nav className="flex flex-col gap-2">
              <Link
                href="/about"
                className="w-fit text-sm tracking-wider text-text transition-colors hover:text-text"
              >
                {t("contact.about")}
              </Link>
              <Link
                href="/faqs"
                className="w-fit text-sm tracking-wider text-text transition-colors hover:text-text"
              >
                {t("contact.faqs")}
              </Link>
              <Link
                href="/support"
                className="w-fit text-sm tracking-wider text-text transition-colors hover:text-text"
              >
                {t("contact.support")}
              </Link>
              <a
                href={`mailto:${supportEmail}`}
                className="w-fit max-w-full text-sm tracking-wider text-text transition-colors [overflow-wrap:anywhere] hover:text-text"
              >
                {supportEmail}
              </a>
            </nav>
          </div>
        </div>

        <div className="mt-10 flex flex-col gap-4 border-t border-fg-2 pt-6 tablet:mt-12 phone-lg:flex-row phone-lg:items-center phone-lg:justify-center phone-lg:gap-8">
          <p className="text-center text-xs! tracking-wider text-text phone-lg:text-left">
            {t("copyright", { year })}
            <span className="ml-2 text-text-muted/60 text-xs!">
              v{config.app_version}
            </span>
          </p>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-3 phone-lg:justify-end">
            <nav
              aria-label={t("social.heading")}
              className="flex items-center gap-1"
            >
              {(Object.keys(SOCIAL) as SocialKey[]).map((key) => {
                const { Icon, labelKey } = socialMeta[key];
                return (
                  <a
                    key={key}
                    href={SOCIAL[key]}
                    target="_blank"
                    rel="noreferrer noopener"
                    aria-label={t(`social.${labelKey}`)}
                    className="inline-flex size-11 items-center justify-center text-text-muted transition-colors hover:text-text"
                  >
                    <Icon className="size-[18px]" />
                  </a>
                );
              })}
            </nav>
            <WebFooterLanguageSwitcher />
            <ThemeToggle />
          </div>
        </div>
      </div>
    </footer>
  );
};
