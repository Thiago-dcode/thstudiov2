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
import { CtaPoster } from "./cta-poster";

/**
 * The closing invitation: one statement, one line, one button. While registration is closed
 * it names the real waitlist benefit once; nothing here counts down or invents scarcity.
 */
export async function CtaSection({
  id,
  nextSectionId,
  index,
}: LandingSectionProps) {
  const t = await getTranslations("landing.cta");
  const registrationIsClosed = serverEnv.REGISTRATION_IS_CLOSED === 1;

  return (
    <WebSection
      id={id}
      className={`relative flex ${FULL_SCREEN_MIN_H} items-center justify-center overflow-hidden`}
    >
      <WebSection.Container className={`${LANDING_COLUMN_CLASS} py-24`}>
        <CtaPoster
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
