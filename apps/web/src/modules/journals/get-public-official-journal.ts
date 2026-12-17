import type { PublicFullJournal } from "@repo/common-lib/types/journal";
import type { ApiResponse } from "@repo/common-lib/types/response";
import { cache } from "react";
import journalService from "./journal.service";

/**
 * Request-memoized read of a public official platform journal (with its previous/next
 * published neighbours). Keeps `generateMetadata` and the page component down to a
 * single API call per render.
 */
export const getPublicOfficialJournal = cache(
  (slug: string): Promise<ApiResponse<PublicFullJournal | null>> =>
    journalService.findPublicBySlug(slug, { withNeighbours: true }),
);
