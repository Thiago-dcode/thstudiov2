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
  type StepDemo,
} from "./first-minutes.shared";
import { FirstMinutesProvider } from "./first-minutes-context";
import { FirstMinutesSteps } from "./first-minutes-steps";
import { LibraryDemo } from "./library-demo";
import { MetadataDemo } from "./metadata-demo";
import { PortfolioDemo } from "./portfolio-demo";
import { PORTFOLIO_DEMO_PHOTOS } from "./portfolio-demo.data";
import { ShowcaseDemo } from "./showcase-demo";
import { UploadDemo } from "./upload-demo";

export async function FirstMinutesSection({
  id,
  nextSectionId,
  index,
}: LandingSectionProps) {
  const t = await getTranslations("landing.firstMinutes");
  const steps = t.raw("steps") as Step[];
  /** A demo's accessible name: its step's `imageAlt`. */
  const demoLabel = (demo: StepDemo) =>
    steps.find((step) => step.demo === demo)?.imageAlt ?? "";

  return (
    // The steps share state (step 3's portfolio feeds step 4) through this provider, which wraps
    // the whole section so any part of it can read or add shared data.
    <FirstMinutesProvider
      initialPortfolioOrder={PORTFOLIO_DEMO_PHOTOS.map((photo) => photo.id)}
    >
      <WebSection id={id} className="overflow-hidden">
        <WebSection.Container className="flex flex-col gap-16 px-5 py-20 tablet:px-10 tablet:py-28 laptop:gap-24 laptop:px-12">
          <WebSection.EditorialHeader
            className={SECTION_WIDTH_CLASS}
            label={t("badge")}
            qualifier={index ? editorialNumber(index) : undefined}
            title={`${t("title")}`}
            standfirst={t("lead")}
          />
          {/* Accordion on phones, scrubber from tablet up: one or the other is rendered. */}
          <FirstMinutesSteps
            steps={steps}
            nextStepLabel={t("nextStep")}
            seeResultLabel={t("seeResult")}
            demoNote={{
              label: t("demoNote.label"),
              title: t("demoNote.title"),
            }}
            demos={{
              upload: <UploadDemo label={demoLabel("upload")} />,
              library: <LibraryDemo label={demoLabel("library")} />,
              metadata: <MetadataDemo label={demoLabel("metadata")} />,
              portfolio: <PortfolioDemo label={demoLabel("portfolio")} />,
              showcase: <ShowcaseDemo label={demoLabel("showcase")} />,
            }}
          />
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
    </FirstMinutesProvider>
  );
}
