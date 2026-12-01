import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Extension } from "@tiptap/react";

/** Characters of visible text in an editor document (formatting and line breaks don't count). */
export const countDocChars = (doc: ProseMirrorNode): number =>
  doc.textContent.length;

/**
 * Lines the document takes on the page: every paragraph or list item (empty ones
 * included) plus every line break inside them. Stops one-letter bullet lists or
 * runs of blank lines from stretching a short text down the whole page.
 */
export const countDocLines = (doc: ProseMirrorNode): number => {
  let lines = 0;
  doc.descendants((node) => {
    if (node.isTextblock || node.type.name === "hardBreak") lines++;
  });
  return lines;
};

/**
 * Blocks edits that would take the document past `maxChars` characters or
 * `maxLines` lines. An edit that doesn't grow a measure past its limit always
 * passes (so deleting from an over-limit legacy row works), and so do
 * programmatic loads (`setContent(…, { emitUpdate: false })`).
 */
export const TextLimit = Extension.create<{
  maxChars: number;
  maxLines: number;
}>({
  name: "textLimit",
  addOptions: () => ({
    maxChars: Number.POSITIVE_INFINITY,
    maxLines: Number.POSITIVE_INFINITY,
  }),
  addProseMirrorPlugins() {
    const { maxChars, maxLines } = this.options;
    const fits = (next: number, prev: number, max: number) =>
      next <= max || next <= prev;
    return [
      new Plugin({
        key: new PluginKey("textLimit"),
        filterTransaction: (tr, state) => {
          if (!tr.docChanged || tr.getMeta("preventUpdate")) return true;
          return (
            fits(countDocChars(tr.doc), countDocChars(state.doc), maxChars) &&
            fits(countDocLines(tr.doc), countDocLines(state.doc), maxLines)
          );
        },
      }),
    ];
  },
});
