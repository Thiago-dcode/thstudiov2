"use client";

import {
  EDITORIAL_STANDFIRST_CLASS,
  EditorialRule,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { Button } from "@repo/ui/components/shadcn/button";
import { cn } from "@repo/ui/lib/utils";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { useRouter } from "@/i18n/navigation";

/** Shown instead of the library when the API answers 429: the limit clears by itself. */
export const LibraryRateLimited = () => {
  const t = useTranslations("error");
  const router = useRouter();
  const [isRetrying, startRetry] = useTransition();

  return (
    <div
      role="alert"
      className="flex min-h-[60vh] w-full flex-col items-center justify-center px-6 py-8 text-center"
    >
      <EditorialRule />
      <div className="mt-8 space-y-5">
        <h1 className={editorialHeadlineClass("section")}>
          {t("rateLimitedTitle")}
        </h1>
        <p className={cn(EDITORIAL_STANDFIRST_CLASS, "mx-auto max-w-sm")}>
          {t("rateLimitedDescription")}
        </p>
      </div>
      <Button
        variant="outline"
        className="mt-10"
        disabled={isRetrying}
        onClick={() => startRetry(() => router.refresh())}
      >
        {t("tryAgain")}
      </Button>
    </div>
  );
};
