import {
  EditorialRule,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import type { CtaDesignProps } from "./cta.shared";

/** Design 1: centred. One statement, one line, one button, stacked on the page's axis. */
export function CtaCentered({ content }: CtaDesignProps) {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col items-center gap-12 text-center">
      <div className="flex flex-col items-center gap-6">
        <EditorialRule />
        {content.label}
      </div>
      <div className="flex flex-col items-center gap-6">
        {/* `!` like the other landing headings: the global h2 styles otherwise win and the
            statement rendered at body size on every screen. */}
        <h2 className={`max-w-3xl ${editorialHeadlineClass("section")}`}>
          {content.title}
        </h2>
        <p className="max-w-lg font-serif! text-lg! italic leading-relaxed text-text-muted tablet:text-xl!">
          {content.description}
        </p>
        {content.earlyAccessNote ? (
          <p className="max-w-lg text-sm! leading-relaxed text-text-muted">
            {content.earlyAccessNote}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col items-center gap-4">{content.action}</div>
    </div>
  );
}
