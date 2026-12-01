/** URL prefix per user language: the web uses `localePrefix: "as-needed"`, so EN has none. */
const LOCALE_PATH_PREFIX: Record<string, string> = { EN: '', ES: '/es', PT: '/pt' };

/** The web path prefix for a mail link in `lang` (`''` for EN or an unknown language). */
export const localePathPrefix = (lang?: string | null): string =>
  (lang && LOCALE_PATH_PREFIX[lang.toUpperCase()]) || '';
