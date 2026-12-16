import type { TiptapContent, TiptapNode } from '../types/journal';

const MAX_DEPTH = 64;
const INLINE_NODE_TYPES = new Set(['text', 'hardBreak']);

function extractNodeText(node: TiptapNode | TiptapContent, depth: number): string {
  if (depth > MAX_DEPTH || !node || typeof node !== 'object') {
    return '';
  }

  if ('text' in node && typeof node.text === 'string') {
    return node.text;
  }

  if (node.type === 'hardBreak') {
    return ' ';
  }

  if (!Array.isArray(node.content) || node.content.length === 0) {
    return '';
  }

  const allInline = node.content.every(
    (child) => child && typeof child === 'object' && INLINE_NODE_TYPES.has(child.type),
  );
  const separator = allInline ? '' : ' ';

  const parts: string[] = [];
  for (const child of node.content) {
    const text = extractNodeText(child, depth + 1);
    if (text) {
      parts.push(text);
    }
  }

  return parts.join(separator);
}

/**
 * Extracts normalized plain text from a Tiptap ProseMirror document (or node),
 * separating block elements with spaces and collapsing repeated whitespace.
 */
export function tiptapToPlainText(content: TiptapContent | TiptapNode | null | undefined): string {
  if (!content || typeof content !== 'object') {
    return '';
  }
  return extractNodeText(content, 0).replace(/\s+/g, ' ').trim();
}

/** Counts whitespace-delimited words in plain text (for JSON-LD `wordCount`). */
export function countWords(text: string | null | undefined): number {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}
