/**
 * "A milestone may have just been recorded, claim now." Call sites that saw the API confirm an
 * action (a portfolio saved, a media COMPLETED, a socket notification) call
 * {@link requestMilestoneClaim}; the root-level `MilestoneReporter` listens and claims (coalesced).
 * A window event, so callers need no React context and work from any tree.
 *
 * Browser-only.
 */
const CLAIM_EVENT = "a11:milestones-claim";

export const requestMilestoneClaim = () => {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(CLAIM_EVENT));
};

/** Returns the unsubscribe. */
export const onMilestoneClaimRequest = (listener: () => void): (() => void) => {
  window.addEventListener(CLAIM_EVENT, listener);
  return () => window.removeEventListener(CLAIM_EVENT, listener);
};
