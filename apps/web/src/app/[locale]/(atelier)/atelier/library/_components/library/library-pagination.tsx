"use client";

import { queryParamBuilder } from "@repo/common-lib/utils/query-builder";
import { AppPagination } from "@repo/ui/components/custom/app-pagination";
import { useLocale, useTranslations } from "next-intl";
import { getPathname } from "@/i18n/navigation";
import { libraryFolderPath, useLibrary } from "./library";
import { mediaListQueryParams } from "./media.params";

/** Pages through the open folder's media, keeping the filters and the locale. */
export function LibraryPagination() {
  const t = useTranslations("search.pagination");
  const locale = useLocale();
  const { folder, pagination, query } = useLibrary();
  if (!pagination) return null;

  const path = libraryFolderPath(folder);
  return (
    <AppPagination
      pagination={pagination}
      buildHref={(page) =>
        getPathname({
          href: queryParamBuilder(path, {
            ...mediaListQueryParams(query),
            page,
          }),
          locale,
        })
      }
      labels={{
        previous: t("previous"),
        next: t("next"),
        previousAria: t("previousAria"),
        nextAria: t("nextAria"),
      }}
    />
  );
}
