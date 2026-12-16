import { getTranslations } from "next-intl/server";

/** What an artist page is about, for the prefilled contact subject. */
export type ContactResource =
  | "portfolio"
  | "portfolios"
  | "collection"
  | "collections"
  | "service"
  | "services"
  | "journal"
  | "journals"
  | "media"
  | "about";

/** The subject field takes 255 characters; the title is cut by code point so emoji stay whole. */
const TITLE_MAX = 200;

/**
 * The contact subject every artist page prefills: "{resource}: {title}" (e.g. "Portfolio: Street
 * nights", "Portfolios: Jane Doe" on a list page). Server-only; pass the string to the dialog.
 */
export const getContactSubject = async (
  resource: ContactResource,
  title: string,
): Promise<string> => {
  const t = await getTranslations("artists.contactSubject");
  return t("format", {
    resource: t(`resource.${resource}`),
    title: Array.from(title.trim()).slice(0, TITLE_MAX).join(""),
  });
};
