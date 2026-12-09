"use client";

import { useSyncExternalStore } from "react";
import type { StepsProps } from "./first-minutes.shared";
import { FirstMinutesAccordion } from "./first-minutes-accordion";
import { FirstMinutesScrubber } from "./first-minutes-scrubber";

/** Same as the `tablet` breakpoint in `globals.css`: the scrubber from here up. */
const TABLET_QUERY = "(min-width: 768px)";

const subscribe = (onChange: () => void) => {
  const query = window.matchMedia(TABLET_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
const getSnapshot = () => window.matchMedia(TABLET_QUERY).matches;
/** The server can't know the viewport (and the HTML is edge-cached for everyone), so: unknown. */
const getServerSnapshot = () => null;

/**
 * Renders one layout of the steps: the accordion on phones, the scrubber from tablet up.
 *
 * The server HTML carries both, each hidden by CSS on the other's viewport, so the right one paints
 * first with no layout shift. Once hydrated, the one that doesn't match unmounts, so only one copy of
 * the demos stays alive and only it drives the section's step navigation. Resizing across the
 * breakpoint swaps them (the open step resets; what the demos share lives in the provider and
 * survives).
 */
export function FirstMinutesSteps(props: StepsProps) {
  const isTablet = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );

  return (
    <>
      {isTablet !== true && (
        <div className="tablet:hidden">
          <FirstMinutesAccordion {...props} />
        </div>
      )}
      {isTablet !== false && (
        <div className="hidden tablet:block">
          <FirstMinutesScrubber {...props} />
        </div>
      )}
    </>
  );
}
