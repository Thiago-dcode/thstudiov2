import { Search, X } from "lucide-react";
import { Link } from "@/i18n/navigation";

export const JOURNAL_SEARCH_MAX_LENGTH = 80;

/** Plain GET form, so search works without JavaScript. Submitting drops `page`. */
export function JournalSearchForm({
  action,
  query,
  clearHref,
  labels,
  hiddenFields,
}: {
  /** Locale-prefixed path of the current view (e.g. `/journals/<category>` or `/<username>/journals`). */
  action: string;
  query: string;
  /** The current view without `q`; shown only while a search is active. */
  clearHref: string;
  /** Params the form must carry (e.g. the active `category`): a GET form drops everything else. */
  hiddenFields?: Record<string, string>;
  labels: {
    placeholder: string;
    aria: string;
    submit: string;
    clear: string;
  };
}) {
  return (
    <form
      role="search"
      method="get"
      action={action}
      className="relative mb-3 flex min-h-11 w-full shrink-0 items-center border border-border bg-fg tablet:mb-3 tablet:w-64"
    >
      {hiddenFields
        ? Object.entries(hiddenFields).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))
        : null}
      <input
        type="search"
        name="q"
        defaultValue={query}
        maxLength={JOURNAL_SEARCH_MAX_LENGTH}
        placeholder={labels.placeholder}
        aria-label={labels.aria}
        className="h-11 min-w-0 flex-1 bg-transparent pr-20 pl-3 text-sm text-text placeholder:text-text-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-em [&::-webkit-search-cancel-button]:appearance-none"
      />
      {/* Overlaid on the field, so showing or hiding it never moves the input. */}
      {query ? (
        <Link
          href={clearHref}
          aria-label={labels.clear}
          title={labels.clear}
          className="absolute top-0 right-11 inline-flex size-11 items-center justify-center text-text-muted transition-colors hover:text-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-em"
        >
          <X className="size-4" aria-hidden="true" />
        </Link>
      ) : null}
      <button
        type="submit"
        aria-label={labels.submit}
        className="inline-flex size-11 shrink-0 items-center justify-center text-text-muted transition-colors hover:text-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-em"
      >
        <Search className="size-4" aria-hidden="true" />
      </button>
    </form>
  );
}
