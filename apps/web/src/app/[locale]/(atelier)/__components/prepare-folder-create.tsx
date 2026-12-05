"use client";

import type { Media } from "@repo/common-lib/types/media";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "@/i18n/navigation";
import { useCollection } from "@/modules/collections/providers/create-update-collection.provider";
import { usePortfolio } from "@/modules/portfolios/providers/create-update-portfolio.provider";
import {
  type FolderResource,
  MEDIA_PATH,
} from "../atelier/library/_components/library/media.params";

/** Keyed by source on the create page. Mount the regular form only after its provider is ready. */
export function PrepareFolderCreate({
  resource,
  media,
  children,
}: {
  resource: FolderResource;
  media: Media[] | null;
  children: ReactNode;
}) {
  const portfolio = usePortfolio();
  const collection = useCollection();
  const t = useTranslations("atelier.library");
  const initialized = useRef(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const editor = resource === "portfolio" ? portfolio : collection;
    if (media === null || initialized.current || editor.isPending) return;
    initialized.current = true;
    const items = Array.from(
      new Map(media.map((m) => [m.id, m])).values(),
      (m, i) => ({ ...m, position: i + 1 }),
    );
    if (resource === "portfolio") {
      if (portfolio.currentPortfolio) portfolio.clear();
      else portfolio.reset();
      portfolio.handleSetPortfolioItems(
        items.map((m) => ({ ...m, item: "media" })),
      );
    } else {
      if (collection.currentCollection) collection.clear();
      else collection.reset();
      collection.handleSetFormData("media", items);
    }
    setReady(true);
  }, [resource, media, portfolio, collection]);

  // Recovery hides the form, but a failed refresh doesn't start a new folder launch.
  if (media === null) {
    return (
      <div className="space-y-3">
        <p role="status">{t("folderResource.unavailable")}</p>
        <Link href={MEDIA_PATH} prefetch={false} className="underline">
          {t("backToLibrary")}
        </Link>
      </div>
    );
  }
  if (ready) return children;
  return (
    <div
      role="status"
      aria-busy="true"
      className="flex items-center gap-3 py-8 text-text-muted"
    >
      <Spinner className="size-5" />
      {t("folderResource.preparing")}
    </div>
  );
}
