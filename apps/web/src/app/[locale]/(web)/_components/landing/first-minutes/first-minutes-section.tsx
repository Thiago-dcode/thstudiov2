import { getTranslations } from "next-intl/server";
import { NextSectionArrow } from "../next-section-arrow";
import {
  editorialNumber,
  type LandingSectionProps,
  WebSection,
} from "../web-section";
import {
  SECTION_WIDTH_CLASS,
  type Step,
  type StepsProps,
} from "./first-minutes.shared";
import { FirstMinutesIndex } from "./first-minutes-index";
import { FirstMinutesScrubber } from "./first-minutes-scrubber";
import { FirstMinutesTimeline } from "./first-minutes-timeline";
import { FirstMinutesZigzag } from "./first-minutes-zigzag";

/**
 * The section's step-list designs, picked with `FIRST_MINUTES_DESIGN` in the homepage's `page.tsx`.
 * 1 zigzag (text and screenshot alternate sides), 2 timeline (one line through every time marker),
 * 3 index (ruled rows with large time numerals), 4 scrubber (drag a handle along a dotted line, one
 * dot per timestamp). Same header, copy and screenshots in all of them.
 */
const DESIGNS = {
  1: FirstMinutesZigzag,
  2: FirstMinutesTimeline,
  3: FirstMinutesIndex,
  4: FirstMinutesScrubber,
} satisfies Record<number, (props: StepsProps) => unknown>;

export type FirstMinutesDesign = keyof typeof DESIGNS;

export async function FirstMinutesSection({
  id,
  nextSectionId,
  index,
  design = 1,
}: LandingSectionProps & { design?: FirstMinutesDesign }) {
  const t = await getTranslations("landing.firstMinutes");
  const steps = t.raw("steps") as Step[];
  const Steps = DESIGNS[design];

  return (
    <WebSection id={id} className="overflow-hidden">
      <WebSection.Container className="flex flex-col gap-16 px-5 py-20 tablet:px-10 tablet:py-28 laptop:gap-24 laptop:px-12">
        <WebSection.EditorialHeader
          className={SECTION_WIDTH_CLASS}
          label={t("badge")}
          qualifier={index ? editorialNumber(index) : undefined}
          title={`${t("title")}`}
          standfirst={t("lead")}
        />
        <Steps steps={steps} />
      </WebSection.Container>
      <NextSectionArrow nextSectionId={nextSectionId} />

      {/* Scroll-linked fade where the browser supports it; static everywhere else and for anyone
          who asked for reduced motion. No JavaScript. Every design marks its steps with
          `STEP_FADE_CLASS`. */}
      <style>{`
@media (prefers-reduced-motion: no-preference) {
  @supports (animation-timeline: view()) {
    .first-minutes-step {
      animation: first-minutes-in linear both;
      animation-timeline: view();
      /* Done once the step's top quarter is on screen, so no step (the last one sits right above
         the next section) can be left half-faded where the visitor stops scrolling. */
      animation-range: entry 0% entry 25%;
    }
    @keyframes first-minutes-in {
      from { opacity: 0; transform: translateY(8px); }
      to { opacity: 1; transform: none; }
    }
  }
}
`}</style>
    </WebSection>
  );
}
