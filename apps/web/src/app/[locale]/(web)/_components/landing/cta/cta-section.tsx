import { getTranslations } from "next-intl/server";
import { serverEnv } from "@/env/server";
import { RegistrationCtaButton } from "@/lib/components/registration-cta-button";
import { CtaMicrocopy } from "../cta-microcopy";
import { NextSectionArrow } from "../next-section-arrow";
import {
  editorialNumber,
  FULL_SCREEN_MIN_H,
  LANDING_COLUMN_CLASS,
  type LandingSectionProps,
  WebSection,
} from "../web-section";
import type { CtaDesignProps } from "./cta.shared";
import { CtaCentered } from "./cta-centered";
import { CtaPoster } from "./cta-poster";
import { CtaSplit } from "./cta-split";

/**
 * The closing invitation's layouts, picked with `CTA_DESIGN` in the homepage's `page.tsx`:
 * 1 centred (statement, line and button on one axis), 2 split (statement left, reason and button
 * right), 3 poster (cover-size statement, one quiet row under it). Same copy in all three.
 */
const DESIGNS = {
  1: CtaCentered,
  2: CtaSplit,
  3: CtaPoster,
} satisfies Record<number, (props: CtaDesignProps) => unknown>;

export type CtaDesign = keyof typeof DESIGNS;

/**
 * The closing invitation: one statement, one line, one button. While registration is closed
 * it names the real waitlist benefit once; nothing here counts down or invents scarcity.
 */
export async function CtaSection({
  id,
  nextSectionId,
  index,
  design = 1,
}: LandingSectionProps & { design?: CtaDesign }) {
  const t = await getTranslations("landing.cta");
  const registrationIsClosed = serverEnv.REGISTRATION_IS_CLOSED === 1;
  const Design = DESIGNS[design];

  return (
    <WebSection
      id={id}
      className={`relative flex ${FULL_SCREEN_MIN_H} items-center justify-center overflow-hidden`}
    >
      <WebSection.Container className={`${LANDING_COLUMN_CLASS} py-24`}>
        <Design
          content={{
            label: (
              <WebSection.Label
                qualifier={index ? editorialNumber(index) : undefined}
              >
                {t("badge")}
              </WebSection.Label>
            ),
            // "Be an ~~influencer~~ artist.": the struck word is real text in an <s>, so crawlers
            // and screen readers get the whole line, not a gap.
            title: t.rich("title", {
              strike: (chunks) => (
                <s className="font-normal italic text-text-muted decoration-accent decoration-[0.06em]">
                  {chunks}
                </s>
              ),
            }),
            description: t("description"),
            earlyAccessNote: registrationIsClosed ? t("earlyAccessNote") : null,
            action: (
              <>
                <RegistrationCtaButton intent="createPortfolio" size="lg" />
                <CtaMicrocopy />
              </>
            ),
          }}
        />
      </WebSection.Container>
      <NextSectionArrow nextSectionId={nextSectionId} />
    </WebSection>
  );
}
