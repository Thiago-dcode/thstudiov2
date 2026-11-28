import type { ReactNode } from "react";

/**
 * Everything a CTA design renders, resolved once by `CtaSection` so the designs only differ in
 * layout: same copy, same button, same microcopy in all of them.
 */
export type CtaContent = {
  /** `SECTION / 00N` label. */
  label: ReactNode;
  /** The statement, "Be an ~~influencer~~ artist.", with the struck word already marked up. */
  title: ReactNode;
  description: string;
  /** The waitlist benefit, only while registration is closed. */
  earlyAccessNote: string | null;
  /** Registration button + microcopy line. */
  action: ReactNode;
};

export type CtaDesignProps = { content: CtaContent };
