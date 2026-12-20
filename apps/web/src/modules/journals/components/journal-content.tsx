import type {
  TiptapContent,
  TiptapMark,
  TiptapNode,
} from "@repo/common-lib/types/journal";
import { EDITORIAL_PROSE_LINK_CLASS } from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import Image from "next/image";
import type { CSSProperties, ReactNode } from "react";
import { cdnHost, STORAGE_IMAGE_HOSTS } from "@/lib/image-hosts";
import "./journal-content.css";

const MAX_DEPTH = 64;
const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const ALLOWED_TEXT_ALIGN = new Set(["left", "center", "right", "justify"]);
const SAFE_HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const SAFE_RGB_COLOR =
  /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/;
const SAFE_COLOR_VAR = /^var\(--color-[a-z0-9-]+\)$/;

/** Allowlist URL protocols for user-authored links (`http:`, `https:`, `mailto:`). */
export function sanitizeJournalHref(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(trimmed);
    if (!ALLOWED_PROTOCOLS.has(url.protocol)) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

/** Allowlist safe CSS color values for `textStyle` and `highlight` marks. */
export function sanitizeJournalColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (
    SAFE_HEX_COLOR.test(trimmed) ||
    SAFE_RGB_COLOR.test(trimmed) ||
    SAFE_COLOR_VAR.test(trimmed)
  ) {
    return trimmed;
  }
  return undefined;
}

/**
 * Allowlist for body images: https on one of our own storage or CDN hosts (the same list
 * `next.config` gives `next/image`). Anything else renders nothing, so a tampered `src` never
 * loads a third-party image.
 */
export function sanitizeJournalImageSrc(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:") return undefined;
    const hosts = new Set<string>(STORAGE_IMAGE_HOSTS);
    const cdn = cdnHost();
    if (cdn) hosts.add(cdn.hostname);
    return hosts.has(url.hostname) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const IMAGE_MAX_PX = 4096;
const IMAGE_FALLBACK_SIZE = { width: 1200, height: 800 };

function toImageDimension(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 1 &&
    value <= IMAGE_MAX_PX
    ? Math.round(value)
    : undefined;
}

function getAlignStyle(
  attrs?: Record<string, unknown>,
): CSSProperties | undefined {
  const align = attrs?.textAlign;
  if (typeof align === "string" && ALLOWED_TEXT_ALIGN.has(align)) {
    return { textAlign: align as CSSProperties["textAlign"] };
  }
  return undefined;
}

function renderMarks(
  text: string,
  marks: TiptapMark[] | undefined,
  keyPrefix: string,
): ReactNode {
  if (!marks || marks.length === 0) return text;

  return marks.reduceRight<ReactNode>((acc, mark, index) => {
    const key = `${keyPrefix}-m${index}`;
    switch (mark.type) {
      case "bold":
        return <strong key={key}>{acc}</strong>;
      case "italic":
        return <em key={key}>{acc}</em>;
      case "underline":
        return <u key={key}>{acc}</u>;
      case "strike":
        return <s key={key}>{acc}</s>;
      case "code":
        return <code key={key}>{acc}</code>;
      case "link": {
        const href = sanitizeJournalHref(mark.attrs?.href);
        if (!href) return acc;
        return (
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer nofollow ugc"
            className={EDITORIAL_PROSE_LINK_CLASS}
          >
            {acc}
          </a>
        );
      }
      case "highlight": {
        const color = sanitizeJournalColor(mark.attrs?.color);
        return (
          <mark
            key={key}
            data-color={color}
            style={color ? { backgroundColor: color } : undefined}
          >
            {acc}
          </mark>
        );
      }
      case "textStyle": {
        const color = sanitizeJournalColor(mark.attrs?.color);
        if (!color) return acc;
        return (
          <span key={key} style={{ color }}>
            {acc}
          </span>
        );
      }
      default:
        return acc;
    }
  }, text);
}

function renderChildren(
  nodes: TiptapNode[] | undefined,
  depth: number,
  keyPrefix: string,
): ReactNode {
  if (!Array.isArray(nodes) || nodes.length === 0 || depth > MAX_DEPTH) {
    return null;
  }
  return nodes.map((node, index) =>
    renderNode(node, depth + 1, `${keyPrefix}-${index}`),
  );
}

function renderNode(node: TiptapNode, depth: number, key: string): ReactNode {
  if (!node || typeof node !== "object" || depth > MAX_DEPTH) return null;

  switch (node.type) {
    case "text":
      return renderMarks(node.text ?? "", node.marks, key);

    case "hardBreak":
      return <br key={key} />;

    case "paragraph": {
      const children = renderChildren(node.content, depth, key);
      return (
        <p key={key} style={getAlignStyle(node.attrs)}>
          {children ?? <br />}
        </p>
      );
    }

    case "heading": {
      // Shift headings down by one level (h1→h2, h2→h3, h3→h4) so the article page keeps one <h1>.
      const rawLevel =
        typeof node.attrs?.level === "number" ? node.attrs.level : 1;
      const children = renderChildren(node.content, depth, key);
      const style = getAlignStyle(node.attrs);
      if (rawLevel <= 1) {
        return (
          <h2 key={key} style={style}>
            {children}
          </h2>
        );
      }
      if (rawLevel === 2) {
        return (
          <h3 key={key} style={style}>
            {children}
          </h3>
        );
      }
      return (
        <h4 key={key} style={style}>
          {children}
        </h4>
      );
    }

    case "bulletList":
      return <ul key={key}>{renderChildren(node.content, depth, key)}</ul>;

    case "orderedList": {
      const start =
        typeof node.attrs?.start === "number" &&
        Number.isInteger(node.attrs.start) &&
        node.attrs.start > 0
          ? node.attrs.start
          : undefined;
      return (
        <ol key={key} start={start}>
          {renderChildren(node.content, depth, key)}
        </ol>
      );
    }

    case "listItem":
      return <li key={key}>{renderChildren(node.content, depth, key)}</li>;

    case "blockquote":
      return (
        <blockquote key={key}>
          {renderChildren(node.content, depth, key)}
        </blockquote>
      );

    case "codeBlock":
      return (
        <pre key={key}>
          <code>{renderChildren(node.content, depth, key)}</code>
        </pre>
      );

    case "horizontalRule":
      return <hr key={key} />;

    case "image": {
      const src = sanitizeJournalImageSrc(node.attrs?.src);
      if (!src) return null;
      const width = toImageDimension(node.attrs?.width);
      const height = toImageDimension(node.attrs?.height);
      const sized = width && height;
      const alt =
        typeof node.attrs?.alt === "string" ? node.attrs.alt.trim() : "";
      const align =
        node.attrs?.align === "center" || node.attrs?.align === "right"
          ? node.attrs.align
          : undefined;
      return (
        <figure
          key={key}
          data-align={align}
          style={width ? { maxWidth: width } : undefined}
        >
          <Image
            src={src}
            alt={alt}
            width={sized ? width : IMAGE_FALLBACK_SIZE.width}
            height={sized ? height : IMAGE_FALLBACK_SIZE.height}
            sizes="(min-width: 768px) 720px, 100vw"
            loading="lazy"
          />
        </figure>
      );
    }

    default:
      return renderChildren(node.content, depth, key);
  }
}

export type JournalContentProps = {
  content: TiptapContent | null | undefined;
  className?: string;
};

/**
 * Pure Server Component that renders Tiptap JSON safely into semantic editorial prose.
 * Zero client JS, no `dangerouslySetInnerHTML`, strict URL protocol and CSS color allowlists.
 */
export function JournalContent({ content, className }: JournalContentProps) {
  if (
    !content ||
    !Array.isArray(content.content) ||
    content.content.length === 0
  ) {
    return null;
  }

  return (
    <div className={cn("journal-prose", className)}>
      {renderChildren(content.content, 0, "jc")}
    </div>
  );
}
