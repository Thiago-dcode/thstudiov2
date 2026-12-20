import type { TiptapContent, TiptapNode } from '../types/journal';

export const JOURNAL_EXCERPT_MAX_CHARS = 160;

const MAX_DEPTH = 64;
/** Share of the limit within which a word boundary is preferred over a hard cut. */
const WORD_BOUNDARY_WINDOW = 0.4;
/** Nodes whose content is not prose (never part of an excerpt). */
const SKIPPED_NODE_TYPES = new Set([
  'image',
  'codeBlock',
  'horizontalRule',
  'iframe',
  'youtube',
  'video',
  'audio',
]);

/** Collects whitespace-collapsed text and stops once more than `limit` code points exist. */
class TextCollector {
  private text = '';
  private count = 0;
  private endsWithSpace = true; // suppresses a leading space

  constructor(private readonly limit: number) {}

  get done(): boolean {
    return this.count > this.limit;
  }

  add(raw: string): void {
    if (this.done) return;
    const piece = raw.replace(/\s+/g, ' ');
    for (const ch of piece) {
      if (ch === ' ') {
        if (this.endsWithSpace) continue;
        this.endsWithSpace = true;
      } else {
        this.endsWithSpace = false;
      }
      this.text += ch;
      this.count += 1;
      if (this.done) return;
    }
  }

  value(): string {
    return this.text.trim();
  }
}

function walk(node: unknown, depth: number, out: TextCollector): void {
  if (out.done || depth > MAX_DEPTH || !node || typeof node !== 'object') return;
  const n = node as TiptapNode;

  if (typeof n.type === 'string' && SKIPPED_NODE_TYPES.has(n.type)) return;

  if (typeof n.text === 'string') {
    out.add(n.text);
    return;
  }

  if (n.type === 'hardBreak') {
    out.add(' ');
    return;
  }

  if (!Array.isArray(n.content)) return;

  for (const child of n.content) {
    if (out.done) return;
    walk(child, depth + 1, out);
  }
  // Block boundary: keeps adjacent paragraphs, headings and list items apart.
  out.add(' ');
}

function cut(text: string, maxChars: number): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text.trim();

  // The next char being a space means the hard cut already lands on a word boundary.
  if (/\s/.test(chars[maxChars] ?? '')) {
    return chars.slice(0, maxChars).join('').trimEnd();
  }

  const head = chars.slice(0, maxChars);
  const lastSpace = head.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxChars * (1 - WORD_BOUNDARY_WINDOW)) && lastSpace > 0) {
    return head.slice(0, lastSpace).join('').trimEnd();
  }
  return head.join('').trimEnd();
}

/**
 * Plain-text excerpt (at most `maxChars` code points) of a Tiptap document, for list cards.
 * Reads paragraphs, headings, list items and blockquotes; skips images, code blocks, rules and
 * embeds. Cuts at a word boundary when one exists in the last 40% of the limit, never splits an
 * astral character, adds no ellipsis, stops walking once it has enough text, never throws.
 */
export function journalExcerpt(
  content: TiptapContent | null | undefined,
  maxChars: number = JOURNAL_EXCERPT_MAX_CHARS,
): string {
  if (!content || typeof content !== 'object' || maxChars <= 0) return '';
  try {
    const out = new TextCollector(maxChars);
    walk(content, 0, out);
    return cut(out.value(), maxChars);
  } catch {
    return '';
  }
}

/** The trimmed `seoDescription` when non-blank (never truncated), else the body excerpt. */
export function resolveJournalExcerpt(
  seoDescription: string | null | undefined,
  content: TiptapContent | null | undefined,
  maxChars: number = JOURNAL_EXCERPT_MAX_CHARS,
): string {
  const description = typeof seoDescription === 'string' ? seoDescription.trim() : '';
  return description || journalExcerpt(content, maxChars);
}
