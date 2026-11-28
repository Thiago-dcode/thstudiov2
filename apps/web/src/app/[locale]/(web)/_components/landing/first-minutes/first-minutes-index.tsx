import { editorialHeadlineClass } from "@repo/ui/components/custom/editorial";
import {
  SECTION_WIDTH_CLASS,
  STEP_BODY_CLASS,
  STEP_FADE_CLASS,
  StepDescription,
  StepNumber,
  StepScreenshot,
  type StepsProps,
} from "./first-minutes.shared";

/**
 * Design 3: index. Each step is one row under a hairline, like a contents page: the time set large
 * and light as the row's marker, then the title and copy, then a small screenshot. On the header's
 * 12-column grid from laptop up (3 / 4 / 5), so the time lines up with the header's label column.
 * Tablet: the time on its own line, then text and screenshot side by side. Phones: stacked.
 */
export function FirstMinutesIndex({ steps }: StepsProps) {
  return (
    <ol
      className={`${SECTION_WIDTH_CLASS} flex flex-col border-b border-border`}
    >
      {steps.map((step, stepIndex) => (
        <li
          key={step.time}
          className={`${STEP_FADE_CLASS} grid gap-6 border-t border-border py-10 tablet:grid-cols-2 tablet:gap-x-10 tablet:py-14 laptop:grid-cols-12`}
        >
          <span
            aria-hidden="true"
            className="font-serif! text-5xl! font-light! leading-none! tracking-[-0.02em] tabular-nums text-text-muted tablet:col-span-2 laptop:col-span-3 laptop:text-6xl!"
          >
            {step.time}
          </span>
          <div className="flex flex-col gap-4 laptop:col-span-4">
            <h3 className={editorialHeadlineClass("sub")}>
              <StepNumber index={stepIndex} />
              {step.title}
            </h3>
            <p className={`max-w-md ${STEP_BODY_CLASS}`}>
              <StepDescription text={step.description} />
            </p>
          </div>
          <StepScreenshot step={step} className="laptop:col-span-5" />
        </li>
      ))}
    </ol>
  );
}
