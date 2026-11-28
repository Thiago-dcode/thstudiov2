import {
  SECTION_WIDTH_CLASS,
  STEP_BODY_CLASS,
  STEP_FADE_CLASS,
  StepDescription,
  StepNumber,
  StepScreenshot,
  type StepsProps,
  TIME_CLASS,
} from "./first-minutes.shared";

/**
 * Design 1: zigzag. Phones get an accordion (time + title opens the step, only the first open);
 * from tablet up the steps alternate text-left / image-right and mirrored, joined by a pointer line.
 */
export function FirstMinutesZigzag({ steps }: StepsProps) {
  return (
    <>
      {/* Native <details>, so it works without JavaScript. Only one of the two lists is ever
          displayed, and the hidden one's lazy images are never fetched. */}
      <ol className="flex flex-col border-t border-border tablet:hidden">
        {steps.map((step, stepIndex) => (
          <li key={step.time} className="border-b border-border">
            <details open={stepIndex === 0} className="group">
              <summary className="flex cursor-pointer list-none items-center gap-4 py-5 [&::-webkit-details-marker]:hidden">
                <span aria-hidden="true" className={`w-12 ${TIME_CLASS}`}>
                  {step.time}
                </span>
                <h3 className="flex-1 font-serif! text-xl! font-normal! leading-tight!">
                  <StepNumber index={stepIndex} />
                  {step.title}
                </h3>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 12 12"
                  className="h-3 w-3 shrink-0 text-text-muted transition-transform duration-200 group-open:rotate-45 motion-reduce:transition-none"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.25}
                >
                  <path d="M6 0v12M0 6h12" />
                </svg>
              </summary>
              <div className="flex flex-col gap-5 pb-6">
                {/* Indented to line up with the title (w-12 time + gap-4). */}
                <p className={`pl-16 ${STEP_BODY_CLASS}`}>
                  <StepDescription text={step.description} />
                </p>
                <StepScreenshot step={step} />
              </div>
            </details>
          </li>
        ))}
      </ol>

      <ol className="hidden flex-col gap-16 tablet:flex tablet:gap-20 laptop:gap-28">
        {steps.map((step, stepIndex) => {
          // Steps zigzag: text left / image right, then mirrored.
          const flip = stepIndex % 2 === 1;
          return (
            // A fixed-width pair, centred, top-aligned: the text block and a small screenshot sit
            // right next to each other (no gap between them; the text keeps its own padding on the
            // image side). The pointer line fills the text block's time row, so it runs from where
            // the text starts to exactly where the image starts. Mirrored steps right-align the
            // text so the line still starts at the text and ends at the image.
            <li
              key={step.time}
              // Text-left steps nudge right and mirrored ones left, so the pairs zigzag. Uses
              // `left` (not translate) because the fade-in animation owns transform.
              className={`${STEP_FADE_CLASS} relative ${SECTION_WIDTH_CLASS} flex flex-row items-start ${flip ? "flex-row-reverse tablet:-left-4 laptop:-left-10 desktop:-left-16" : "tablet:left-4 laptop:left-10 desktop:left-16"}`}
            >
              <div
                className={`flex w-[45%] flex-none flex-col gap-3 ${flip ? "text-right" : ""}`}
              >
                <div
                  className={`flex items-center gap-4 ${flip ? "flex-row-reverse" : ""}`}
                >
                  <span aria-hidden="true" className={TIME_CLASS}>
                    {step.time}
                  </span>
                  <PointerLine direction={flip ? "left" : "right"} />
                </div>
                <h3
                  // Stays at 2xl through iPad portrait, where the text column is ~45% of 768px.
                  className={`font-serif! text-2xl! font-normal! leading-tight! tracking-[-0.01em] laptop:text-3xl! ${flip ? "pl-8" : "pr-8"}`}
                >
                  <StepNumber index={stepIndex} />
                  {step.title}
                </h3>
                <p
                  className={`max-w-md ${STEP_BODY_CLASS} ${flip ? "ml-auto pl-8" : "pr-8"}`}
                >
                  <StepDescription text={step.description} />
                </p>
              </div>

              <div className="w-[55%] flex-none">
                <StepScreenshot step={step} />
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}

/**
 * A hairline arrow on the time marker's row, filling the rest of the text block, so it runs from
 * the start of the step's text to the screenshot's edge (text and image touch). Decorative.
 */
function PointerLine({ direction }: { direction: "left" | "right" }) {
  return (
    <div
      aria-hidden="true"
      className={`flex flex-1 items-center text-border-em ${direction === "left" ? "flex-row-reverse" : ""}`}
    >
      <span className="h-px flex-1 bg-current" />
      <svg
        viewBox="0 0 8 12"
        className={`h-3 w-2 shrink-0 ${direction === "left" ? "ml-2 -mr-px -scale-x-100" : "mr-2 -ml-px"}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={1}
      >
        <path d="M1 1l5 5-5 5" />
      </svg>
    </div>
  );
}
