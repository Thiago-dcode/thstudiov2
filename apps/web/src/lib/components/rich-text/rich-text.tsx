import "server-only";
import { sanitizeRichText } from "@repo/common-lib/utils/sanitize-html";
import { cn } from "@repo/ui/lib/utils";
import type { ReactNode } from "react";
import "./rich-text.css";

/**
 * Renders stored rich text (HTML, or legacy plain text as paragraphs). The API sanitizes on
 * write and is the source of truth; sanitizing again here is defense in depth against rows that
 * reached the DB another way. Server-only so `sanitize-html` never lands in a client bundle.
 * Pass the shared allowlist constant for the field (e.g. `PORTFOLIO_DESCRIPTION_ALLOWED_TAGS`),
 * never an ad-hoc list.
 */
export function RichText({
  html,
  allowedTags,
  className,
  wrap,
}: {
  html: string | null | undefined;
  allowedTags: readonly string[];
  className?: string;
  /**
   * Wraps the rendered block (e.g. in an `ExpandableStandfirst`). It isn't called when the
   * sanitized result is empty, so a row that sanitizes to nothing leaves no empty wrapper.
   */
  wrap?: (content: ReactNode) => ReactNode;
}) {
  const safeHtml = sanitizeRichText(html, allowedTags);
  if (!safeHtml) return null;

  const content = (
    <div
      className={cn("rich-text", className)}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized above against an attribute-free tag allowlist.
      dangerouslySetInnerHTML={{ __html: safeHtml }}
    />
  );
  return wrap ? wrap(content) : content;
}
