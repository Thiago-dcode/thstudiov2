import { InfoTooltip } from "@repo/ui/components/custom/info-tooltip";
import { cn } from "@repo/ui/lib/utils";
import { ExternalLink } from "lucide-react";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";

type AdminPageContainerProps = {
  children: ReactNode;
};

export const AdminPageContainer = ({ children }: AdminPageContainerProps) => {
  return (
    <section className="relative size-full p-4 sm:p-6 flex flex-col gap-5 sm:gap-6 overflow-auto">
      {children}
    </section>
  );
};

type AdminPageTitleProps = {
  title: string | ReactNode;
  publicHref?: string;
  /** Shown instead of the "View online" link when the public page would be a 404. */
  publicHiddenReason?: string;
  info?: string;
  /** Sits right beside the title (e.g. a "new folder" icon); `children` go to the far side. */
  titleAction?: ReactNode;
  children?: ReactNode;
};

export const AdminPageTitle = async ({
  title,
  publicHref,
  publicHiddenReason,
  info,
  titleAction,
  children,
}: AdminPageTitleProps) => {
  const t = await getTranslations("atelier.common");
  return (
    <div className="flex  flex-col tablet:flex-row items-start justify-between gap-3">
      <div className="flex flex-col gap-2 w-full">
        {publicHref && publicHiddenReason && (
          <p className="text-xs text-text-muted">{publicHiddenReason}</p>
        )}
        {publicHref && !publicHiddenReason && (
          <Link
            href={publicHref}
            // New tab, so leaving the editor never discards unsaved changes.
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("viewPublicPage")}
            className="shrink-0 text-text-muted hover:text-text transition-colors flex items-center gap-2"
          >
            {t("viewOnline")} <ExternalLink className="size-4" />
          </Link>
        )}
        <div
          className={cn(
            "flex items-center gap-4 min-w-0",
            titleAction && "w-full tablet:w-auto",
          )}
        >
          <h1
            className={cn(
              "text-xl! sm:text-2xl! font-semibold line-clamp-2",
              // Beside an action the row centres both; alone (or with the info icon) it stays on top.
              !titleAction && "self-start",
            )}
          >
            {title}
          </h1>

          {info && <InfoTooltip content={info} />}
          {/* Pushed to the right edge on phones, where the title row spans the width. */}
          <span className="ml-auto flex items-center tablet:ml-0">
            {titleAction}
          </span>
        </div>
      </div>
      {children && (
        <div className="flex shrink-0 items-center gap-1 w-full tablet:w-auto">
          {children}
        </div>
      )}
    </div>
  );
};

type AdminPageEmptyStateProps = {
  icon: ReactNode;
  description: string;
  children?: ReactNode;
};

export const AdminPageEmptyState = ({
  icon,
  description,
  children,
}: AdminPageEmptyStateProps) => {
  return (
    <div className="flex flex-col items-center justify-center py-24 text-text-muted gap-3">
      <div className="*:size-10 *:stroke-[1.5]">{icon}</div>
      <p className="text-sm text-center max-w-sm">{description}</p>
      {children && <div className="mt-2">{children}</div>}
    </div>
  );
};
