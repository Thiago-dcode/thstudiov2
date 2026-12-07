import {
  Fragment,
  type Node as ProseMirrorNode,
  type Schema,
  Slice,
} from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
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

/** Plain text as paragraphs, open at both ends so the first and last lines join the caret's block. */
const plainTextSlice = (schema: Schema, text: string): Slice =>
  new Slice(
    Fragment.from(
      text
        .split(/\r\n?|\n/)
        .map((line) =>
          schema.nodes.paragraph.create(
            null,
            line ? schema.text(line) : undefined,
          ),
        ),
    ),
    1,
    1,
  );

/**
 * Blocks edits that would take the document past `maxChars` characters or
 * `maxLines` lines. An edit that doesn't grow a measure past its limit always
 * passes (so deleting from an over-limit legacy row works), and so do
 * programmatic loads (`setContent(…, { emitUpdate: false })`).
 *
 * A paste is one edit, so blocking it dropped the whole paste silently (paste
 * "didn't work" with 501 characters or 21 lines). A paste that doesn't fit is
 * cut instead: the longest start of its plain text that fits goes in, as
 * plain paragraphs, and the counter shows the field is full.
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
    const docFits = (next: ProseMirrorNode, prev: ProseMirrorNode) =>
      fits(countDocChars(next), countDocChars(prev), maxChars) &&
      fits(countDocLines(next), countDocLines(prev), maxLines);
    const pasteFits = (state: EditorState, slice: Slice) =>
      docFits(state.tr.replaceSelection(slice).doc, state.doc);

    return [
      new Plugin({
        key: new PluginKey("textLimit"),
        filterTransaction: (tr, state) => {
          if (!tr.docChanged || tr.getMeta("preventUpdate")) return true;
          return docFits(tr.doc, state.doc);
        },
        props: {
          handlePaste: (view, event, slice) => {
            const { state } = view;
            // Fits as pasted: let the editor paste it normally, formatting and all.
            if (pasteFits(state, slice)) return false;

            const text =
              event.clipboardData?.getData("text/plain") ||
              slice.content.textBetween(0, slice.content.size, "\n", "\n");
            // By code point, so a cut never splits an emoji.
            const chars = Array.from(text);
            const sliceOf = (n: number) =>
              plainTextSlice(state.schema, chars.slice(0, n).join(""));
            // Longest start of the text that still fits (fit only shrinks as it grows).
            let lo = 0;
            let hi = chars.length;
            while (lo < hi) {
              const mid = Math.ceil((lo + hi) / 2);
              if (pasteFits(state, sliceOf(mid))) lo = mid;
              else hi = mid - 1;
            }
            // Handled either way: a full field takes nothing, rather than the whole paste.
            if (lo > 0) {
              view.dispatch(
                state.tr
                  .replaceSelection(sliceOf(lo))
                  .setMeta("uiEvent", "paste")
                  .scrollIntoView(),
              );
            }
            return true;
          },
        },
      }),
    ];
  },
});
