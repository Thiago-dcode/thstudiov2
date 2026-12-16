import type { PublicFullJournal } from "@repo/common-lib/types/journal";
import type { ApiResponse } from "@repo/common-lib/types/response";
import { cache } from "react";
import userJournalService from "./user-journal.service";

/**
 * Request-memoized read of a public artist journal (with its previous/next public neighbours).
 * Keeps `generateMetadata` and the page component down to a single API call per render.
 */
export const getPublicUserJournal = cache(
  (
    username: string,
    slug: string,
  ): Promise<ApiResponse<PublicFullJournal | null>> =>
    userJournalService.getByUsernameWithNeighbours(username, slug),
);
