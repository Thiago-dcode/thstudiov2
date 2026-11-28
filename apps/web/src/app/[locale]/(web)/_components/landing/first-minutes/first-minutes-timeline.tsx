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
 * Design 2: timeline. The four steps read as one clock: a single hairline runs through every time
 * marker, each step hanging off its own tick. Laptop: four columns on one horizontal line. Tablet:
 * two by two. Phones: the line turns vertical and runs down the left edge.
 */
export function FirstMinutesTimeline({ steps }: StepsProps) {
  return (
    <ol
      className={`${SECTION_WIDTH_CLASS} grid grid-cols-1 tablet:grid-cols-2 tablet:gap-x-10 tablet:gap-y-16 laptop:grid-cols-4 laptop:gap-x-8`}
    >
      {steps.map((step, stepIndex) => (
        <li
          key={step.time}
          // Phones: the rail is this item's left border, so consecutive steps join into one line.
          // Tablet+: the rail is the top border, shared across the row.
          className={`${STEP_FADE_CLASS} relative flex flex-col gap-5 border-l border-border pb-12 pl-6 last:pb-0 tablet:border-l-0 tablet:border-t tablet:pb-0 tablet:pl-0 tablet:pt-6`}
        >
          {/* The tick: where this step sits on the line. Square, like every mark on the site. */}
          <span
            aria-hidden="true"
            // Centred on the 1px rail: phones on the left border, tablet+ on the top border.
            className="absolute top-1 -left-px size-1.5 -translate-x-1/2 bg-text tablet:-top-px tablet:left-0 tablet:translate-x-0 tablet:-translate-y-1/2"
          />
          <span aria-hidden="true" className={TIME_CLASS}>
            {step.time}
          </span>
          <StepScreenshot step={step} />
          <div className="flex flex-col gap-3">
            <h3 className="font-serif! text-xl! font-normal! leading-tight! tracking-[-0.01em] tablet:text-2xl! laptop:text-xl!">
              <StepNumber index={stepIndex} />
              {step.title}
            </h3>
            <p className={STEP_BODY_CLASS}>
              <StepDescription text={step.description} />
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}
