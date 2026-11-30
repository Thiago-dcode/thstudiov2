import { artistPath } from "@repo/common-lib/utils/artist-path";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@repo/ui/components/shadcn/breadcrumb";
import { cn } from "@repo/ui/lib/utils";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { getTranslations } from "next-intl/server";
import * as React from "react";
import { Link } from "@/i18n/navigation";
import { TrackedShareButton } from "@/lib/components/tracked-share-button";
import { getArtistShareReady } from "@/modules/users/get-artist-share-ready";

export type BreadcrumbEntry = {
  url: string;
  title: string;
  isActive: boolean;
};

type ArtistBreadcrumbProps = {
  username: string;
  items?: BreadcrumbEntry[];
  backUrl?: string;
  className?: string;
};

export const ArtistBreadcrumb = async ({
  username,
  items = [],
  backUrl,
  className,
}: ArtistBreadcrumbProps) => {
  const [t, shareReady] = await Promise.all([
    getTranslations("artists"),
    getArtistShareReady(username),
  ]);
  const allItems: BreadcrumbEntry[] = [
    {
      url: artistPath(username),
      title: `@${username}`,
      isActive: items.length === 0,
    },
    ...items,
  ];

  return (
    <Breadcrumb className={cn("mb-8 md:mb-12 flex gap-4 w-full", className)}>
      <BreadcrumbList className="flex-wrap gap-2 text-xs uppercase tracking-[0.24em] text-text-muted">
        {backUrl && (
          <BreadcrumbItem>
            <BreadcrumbLink asChild>
              <Link
                href={backUrl}
                aria-label={t("breadcrumb.goBack")}
                className="inline-flex cursor-pointer items-center gap-1.5 text-xs uppercase tracking-[0.24em] text-text-muted/70 transition-colors hover:text-text"
              >
                <ArrowLeft className="size-3.5" />
                <span>{t("breadcrumb.goBack")}</span>
              </Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
        )}
        {allItems.map((item, index) => (
          <React.Fragment key={item.url}>
            <BreadcrumbItem className="gap-2 line-clamp-1">
              {item.isActive ? (
                <BreadcrumbPage className="text-xs font-normal uppercase tracking-[0.24em] text-text-muted cursor-default">
                  {item.title}
                </BreadcrumbPage>
              ) : (
                <BreadcrumbLink asChild>
                  <Link
                    href={item.url}
                    className="cursor-pointer text-xs uppercase tracking-[0.24em] text-text-muted transition-colors hover:text-text"
                  >
                    {item.title}
                  </Link>
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
            {index < allItems.length - 1 && (
              <BreadcrumbSeparator className="[&>svg]:size-3">
                <ChevronRight className="size-3" />
              </BreadcrumbSeparator>
            )}
          </React.Fragment>
        ))}
      </BreadcrumbList>
      {/* No share affordance until the profile is complete enough to represent the artist. */}
      {shareReady && (
        <TrackedShareButton
          username={username}
          title={`@${username}`}
          ariaLabel={t("shareProfile")}
        />
      )}
    </Breadcrumb>
  );
};
