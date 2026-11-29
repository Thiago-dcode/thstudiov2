import { editorialHeadlineClass } from "@repo/ui/components/custom/editorial";
import type { CtaDesignProps } from "./cta.shared";

/**
 * Design 2: split. A section opening like the others (hairline, label), then the statement large
 * on the left and the reason + button on the right, bottom-aligned to the statement's last line.
 * On the page's 12-column grid from laptop up (7 / 5); stacked below that.
 */
export function CtaSplit({ content }: CtaDesignProps) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 border-t border-border pt-6 laptop:pt-8">
      {content.label}
      <div className="grid gap-12 laptop:grid-cols-12 laptop:items-end laptop:gap-x-10">
        <h2
          className={`laptop:col-span-7 ${editorialHeadlineClass("page")} laptop:text-7xl!`}
        >
          {content.title}
        </h2>
        <div className="flex flex-col items-start gap-8 laptop:col-span-5">
          <div className="flex flex-col gap-4">
            <p className="max-w-md font-serif! text-lg! italic leading-relaxed text-text-muted tablet:text-xl!">
              {content.description}
            </p>
            {content.earlyAccessNote ? (
              <p className="max-w-md text-sm! leading-relaxed text-text-muted">
                {content.earlyAccessNote}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col items-start gap-4">
            {content.action}
          </div>
        </div>
      </div>
    </div>
  );
}
