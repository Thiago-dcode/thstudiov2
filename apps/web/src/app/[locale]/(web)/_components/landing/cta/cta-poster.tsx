import { editorialHeadlineClass } from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import type { CtaDesignProps } from "./cta.shared";

/**
 * Design 3: poster. The statement set as large as the screen allows, flush left like a cover line,
 * with everything else in one quiet row under a hairline: the reason on the left, the button on
 * the right (stacked on phones). The type is the image.
 */
export function CtaPoster({ content }: CtaDesignProps) {
  return (
    <div className="mx-auto flex w-full max-w-(--breakpoint-desktop-lg) flex-col gap-12 tablet:gap-16">
      {content.label}
      <h2
        className={cn(
          editorialHeadlineClass("page"),
          // Cover-line scale: a step past the page headline, tight leading so the lines lock.
          "max-w-none text-4xl! leading-[1.02]! tablet:text-6xl! laptop:text-7xl! desktop:text-8xl!",
        )}
      >
        {content.title}
      </h2>
      <div className="flex flex-col gap-10 border-t border-border pt-8 tablet:flex-row tablet:items-start tablet:justify-between tablet:gap-16">
        <div className="flex max-w-lg flex-col gap-4">
          <p className="font-serif! text-lg! italic leading-relaxed text-text-muted tablet:text-xl!">
            {content.description}
          </p>
          {content.earlyAccessNote ? (
            <p className="text-sm! leading-relaxed text-text-muted">
              {content.earlyAccessNote}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-col items-start gap-4 tablet:items-end">
          {content.action}
        </div>
      </div>
    </div>
  );
}
