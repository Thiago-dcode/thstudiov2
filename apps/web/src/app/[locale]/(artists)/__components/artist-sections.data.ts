import "server-only";
import { MAX_HIGHLIGHT_JOURNALS } from "@repo/common-lib/constants/highlights";
import userCollectionService from "@/modules/user-collections/user-collection.service";
import userJournalService from "@/modules/user-journals/user-journal.service";
import userPortfolioService from "@/modules/user-portfolios/user-portfolio.service";
import userServiceService from "@/modules/user-services/user-service.service";

/** The highlighted, public portfolios, collections, services and journals shown on an artist profile. */
export const getArtistHighlights = async (username: string) => {
  const [portfolios, collections, services, journals] = await Promise.all([
    userPortfolioService.getAllByUsername(username, {
      paginated: true,
      is_active: true,
      blocked: false,
      per_page: 15,
    }),
    userCollectionService.getAllByUsername(username, {
      is_active: true,
      paginated: true,
      blocked: false,
      per_page: 15,
    }),
    userServiceService.getAllByUsername(username, {
      paginated: true,
      is_active: true,
      blocked: false,
      per_page: 15,
    }),
    userJournalService.getAllByUsername(username, {
      paginated: true,
      is_active: true,
      page: 1,
      per_page: MAX_HIGHLIGHT_JOURNALS,
    }),
  ]);

  return { portfolios, collections, services, journals };
};

export type ArtistSections = Awaited<ReturnType<typeof getArtistHighlights>>;

/** What every section view receives: the raw highlight responses and whose profile it is. */
export type ArtistSectionsViewProps = {
  sections: ArtistSections;
  username: string;
};
