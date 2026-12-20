import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

/** "Show all journals": the way back to the unfiltered list (`href`) from any empty or not-found state. */
export async function ShowAllJournals({ href }: { href: string }) {
  const t = await getTranslations("journals");

  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center border border-text bg-text px-7 py-3 text-xs uppercase tracking-[0.15em] text-bg transition-colors duration-300 hover:bg-text/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
    >
      {t("showAll")}
    </Link>
  );
}
