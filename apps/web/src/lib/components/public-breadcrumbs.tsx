import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@repo/ui/components/shadcn/breadcrumb";
import { cn } from "@repo/ui/lib/utils";
import { ChevronRight } from "lucide-react";
import { Fragment } from "react";
import { Link } from "@/i18n/navigation";

export type PublicBreadcrumbItem = {
  url: string;
  title: string;
  isActive: boolean;
};

/** Generic breadcrumb trail for public pages. Same look as the artist breadcrumbs. */
export function PublicBreadcrumbs({
  items,
  ariaLabel,
  className,
}: {
  items: PublicBreadcrumbItem[];
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <Breadcrumb
      {...(ariaLabel ? { "aria-label": ariaLabel } : {})}
      // Same space to the header above and the content below as the artist breadcrumbs.
      className={cn("mb-12 flex w-full tablet:mb-16 laptop:mb-20", className)}
    >
      <BreadcrumbList className="gap-2 tracking-wider text-text-muted">
        {items.map((item, index) => (
          <Fragment key={`${index}-${item.url}`}>
            <BreadcrumbItem className="gap-2">
              {item.isActive ? (
                <BreadcrumbPage className="cursor-default font-normal tracking-wider text-text-muted">
                  {item.title}
                </BreadcrumbPage>
              ) : (
                <BreadcrumbLink asChild>
                  <Link
                    href={item.url}
                    className="inline-flex min-h-11 cursor-pointer items-center tracking-wider text-text-muted transition-colors hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em"
                  >
                    {item.title}
                  </Link>
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
            {index < items.length - 1 && (
              <BreadcrumbSeparator className="[&>svg]:size-3">
                <ChevronRight className="size-3" />
              </BreadcrumbSeparator>
            )}
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
