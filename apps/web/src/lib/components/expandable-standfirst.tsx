"use client";

import { EDITORIAL_LINK_CLASS } from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

/**
 * A long standfirst (portfolio / collection / media description) clamped to a few lines on
 * phones, where it pushed the gallery a full screen down, with a "Show more" toggle. The full
 * text is always in the HTML (the clamp is CSS), so crawlers and screen readers get all of it.
 * From md up it is never clamped and the toggle is hidden. The toggle only renders when the
 * clamped text actually overflows.
 *
 * `as="div"` wraps block content (a server-rendered `RichText` with paragraphs and lists); the
 * line clamp sits on the same root, so it counts lines across those blocks.
 */
export function ExpandableStandfirst({
  children,
  className,
  as: Tag = "p",
}: {
  children: ReactNode;
  className?: string;
  as?: "p" | "div";
}) {
  const t = useTranslations("artists");
  const ref = useRef<HTMLParagraphElement & HTMLDivElement>(null);
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      // Only meaningful while clamped; once expanded the toggle must stay to collapse again.
      if (!expanded) setOverflows(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded]);

  return (
    <div className="flex flex-col items-start gap-3">
      <Tag
        ref={ref}
        id={id}
        className={cn(
          className,
          !expanded && "line-clamp-5 md:line-clamp-none",
        )}
      >
        {children}
      </Tag>
      {overflows || expanded ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((v) => !v)}
          className={cn(EDITORIAL_LINK_CLASS, "cursor-pointer md:hidden")}
        >
          {expanded ? t("showLess") : t("showMore")}
        </button>
      ) : null}
    </div>
  );
}
