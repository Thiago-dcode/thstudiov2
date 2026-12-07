import type { PortfolioLayout } from "@repo/common-lib/types/layout";
import { readUniformLayoutConfig } from "@repo/common-lib/utils/layout";

/** Collections have no layout choice; the published page and the editor board both draw this. */
export const COLLECTION_GALLERY_LAYOUT: PortfolioLayout = {
  name: "UNIFORM",
  config: readUniformLayoutConfig(null),
};
