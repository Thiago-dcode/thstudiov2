import type { TiptapContent, TiptapNode } from '../types/journal';

/** Deepest node level walked. Deeper nodes are not collected, and {@link mapTiptapImageNodes} drops them. */
export const TIPTAP_ASSET_MAX_DEPTH = 64;

export const TIPTAP_IMAGE_NODE_TYPE = 'image';

function isNode(value: unknown): value is TiptapNode {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isImageNode(node: TiptapNode): boolean {
  return node.type === TIPTAP_IMAGE_NODE_TYPE;
}

function collect(node: TiptapNode | TiptapContent, depth: number, out: TiptapNode[]): void {
  if (depth > TIPTAP_ASSET_MAX_DEPTH || !Array.isArray(node.content)) return;
  for (const child of node.content) {
    if (!isNode(child)) continue;
    if (isImageNode(child)) {
      out.push(child);
      continue;
    }
    collect(child, depth + 1, out);
  }
}

/**
 * Every `image` node of a Tiptap document, in document order. Pure and never throws: anything that
 * is not a node is skipped, and nothing below {@link TIPTAP_ASSET_MAX_DEPTH} is read.
 */
export function collectTiptapImageNodes(
  content: TiptapContent | TiptapNode | null | undefined,
): TiptapNode[] {
  if (!isNode(content)) return [];
  const out: TiptapNode[] = [];
  collect(content, 1, out);
  return out;
}

function mapChildren(
  children: unknown[],
  depth: number,
  fn: (node: TiptapNode) => TiptapNode | null,
): TiptapNode[] {
  const next: TiptapNode[] = [];
  // Too deep to inspect: dropped rather than passed through, so no image node can skip `fn`.
  if (depth > TIPTAP_ASSET_MAX_DEPTH) return next;
  for (const child of children) {
    if (!isNode(child)) continue;
    if (isImageNode(child)) {
      const mapped = fn(child);
      if (mapped) next.push(mapped);
      continue;
    }
    next.push(
      Array.isArray(child.content)
        ? { ...child, content: mapChildren(child.content, depth + 1, fn) }
        : child,
    );
  }
  return next;
}

/**
 * A copy of the document with every `image` node replaced by `fn(node)`; `null` drops the node.
 * The input is never mutated. Non-node entries and anything below {@link TIPTAP_ASSET_MAX_DEPTH}
 * are removed.
 */
export function mapTiptapImageNodes<T extends TiptapContent | TiptapNode>(
  content: T,
  fn: (node: TiptapNode) => TiptapNode | null,
): T {
  if (!isNode(content) || !Array.isArray(content.content)) return content;
  return { ...content, content: mapChildren(content.content, 1, fn) };
}
