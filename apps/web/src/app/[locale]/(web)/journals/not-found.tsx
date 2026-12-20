import {
  EDITORIAL_STANDFIRST_CLASS,
  EditorialLabel,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import { getTranslations } from "next-intl/server";
import { ShowAllJournals } from "@/modules/journals/components/show-all-journals";
import { officialJournalsPath } from "@/modules/journals/journal.paths";

/**
 * 404 for an unknown journal category or entry. Renders inside the `(web)` chrome; Next sends the
 * 404 status and the `noindex` itself.
 */
export default async function JournalsNotFound() {
  const [t, tNotFound] = await Promise.all([
    getTranslations("journals"),
    getTranslations("notFoundPage"),
  ]);

  return (
    <section className="mx-auto w-full max-w-xl px-6 py-20 tablet:py-28">
      <EditorialLabel>{tNotFound("eyebrow")}</EditorialLabel>
      <h1 className={`mt-8 ${editorialHeadlineClass("section")}`}>
        {t("notFound.heading")}
      </h1>
      <p className={cn(EDITORIAL_STANDFIRST_CLASS, "mt-6")}>
        {t("notFound.body")}
      </p>
      <div className="mt-10">
        <ShowAllJournals href={officialJournalsPath()} />
      </div>
    </section>
  );
}
