import { Divider } from "./divider";
import { Lists } from "./lists";
import { BoldButton, ItalicButton, StrikeButton } from "./marks";
import { HighlightToggle, QuoteButton } from "./toggles";

/**
 * The toolbar for the `simple` editor preset (portfolio descriptions).
 *
 * Keep in sync with `simpleExtensions` in `../use-app-editor.ts` and with
 * `PORTFOLIO_DESCRIPTION_ALLOWED_TAGS`: every control here needs its
 * extension there, and every formatting the preset allows has a control here.
 */
export const SimpleStarter = () => (
  <>
    <BoldButton />
    <ItalicButton />
    <StrikeButton />
    <HighlightToggle />
    <Divider />
    <Lists />
    <QuoteButton />
  </>
);
