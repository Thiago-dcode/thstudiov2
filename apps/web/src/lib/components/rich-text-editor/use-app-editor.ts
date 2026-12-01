"use client";

import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { Placeholder } from "@tiptap/extensions";
import {
  type AnyExtension,
  type Content,
  type UseEditorOptions,
  useEditor,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useTranslations } from "next-intl";
import "../rich-text/rich-text.css";

// Same as the stock colour attribute, minus the inline `color: inherit`,
// so tiptap.css can set the text colour on highlights.
const AppHighlight = Highlight.extend({
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute("data-color") || element.style.backgroundColor,
        renderHTML: (attributes) =>
          attributes.color
            ? {
                "data-color": attributes.color,
                style: `background-color: ${attributes.color}`,
              }
            : {},
      },
    };
  },
}).configure({ multicolor: true });

/**
 * `full`: every formatting tool (headings, links, highlight, colour, alignment), for the journal.
 * `simple`: paragraphs, hard breaks, bold, italic, strike, a single-colour highlight, lists and
 * quotes only, for short descriptions whose HTML must match `PORTFOLIO_DESCRIPTION_ALLOWED_TAGS`.
 */
export type AppEditorPreset = "full" | "simple";

const DEFAULT_CONTENT_CLASS =
  "min-h-64 px-3.5 py-3 text-base text-text outline-none";

const fullExtensions = (): AnyExtension[] => [
  StarterKit.configure({
    heading: {
      levels: [1, 2, 3],
    },
    link: {
      // Clicking a link while writing places the cursor instead of navigating.
      openOnClick: false,
      // Typed/pasted URLs become links; "example.com" gets https://.
      autolink: true,
      defaultProtocol: "https",
      HTMLAttributes: {
        target: "_blank",
        rel: "noopener noreferrer nofollow",
      },
    },
  }),
  AppHighlight,
  // Registered after Highlight so the colour span nests inside <mark>
  // and its inline colour wins over the mark's dark text rule.
  TextStyle,
  Color,
  TextAlign.configure({
    types: ["heading", "paragraph"],
  }),
];

// Without these nodes and marks the schema drops them on paste, and their
// shortcuts (Ctrl+U, Ctrl+K, "# ") do nothing. Blockquote comes from
// StarterKit (registered once, "> " works). Keep in sync with
// `MenuBar.SimpleStarter` (menu-bar/simple-starter.tsx): every extension here
// that formats text has a control there, and vice versa.
const simpleExtensions = (): AnyExtension[] => [
  StarterKit.configure({
    heading: false,
    code: false,
    codeBlock: false,
    horizontalRule: false,
    link: false,
    underline: false,
    // The trailing empty paragraph after a list would be stored as `<p></p>`,
    // and adding it to a loaded list-ending value would count as an edit.
    trailingNode: false,
  }),
  // One colour only: a bare <mark>, styled by tokens in rich-text.css. With
  // `multicolor: false` the mark has no attributes, so pasted colours drop.
  Highlight.configure({ multicolor: false }),
];

export type UseAppEditorOptions = Omit<UseEditorOptions, "extensions"> & {
  /** Which formatting the schema allows. Defaults to `full`. */
  preset?: AppEditorPreset;
  /** Replaces the default classes of the writing area (padding, min height, type size). */
  contentClassName?: string;
  /**
   * Extra attributes for the writing area (e.g. `aria-labelledby`). Passed on every render, so
   * they survive `useEditor` re-applying its options.
   */
  attributes?: Record<string, string>;
  /** Added after the default extensions, which are always registered. */
  extensions?: AnyExtension[];
  /** Accessible name of the writing area, e.g. "Journal entry". Defaults to "Text editor". */
  ariaLabel?: string;
  /** Shown while the editor is empty. Defaults to "Start writing…". */
  placeholder?: string;
  content?: Content;
};

/**
 * `useEditor` with the app's default extensions (the `preset`'s set, plus a placeholder) and
 * editor props, shared by every rich-text field in the app. Pass `extensions` to add more; any
 * other option overrides the default of the same name.
 */
export const useAppEditor = (
  {
    extensions = [],
    preset = "full",
    contentClassName,
    attributes,
    ariaLabel,
    placeholder,
    content = "",
    ...options
  }: UseAppEditorOptions = {},
  deps?: Parameters<typeof useEditor>[1],
) => {
  const t = useTranslations("richTextEditor");

  return useEditor(
    {
      extensions: [
        ...(preset === "simple" ? simpleExtensions() : fullExtensions()),
        Placeholder.configure({
          placeholder: placeholder ?? t("placeholder"),
        }),
        ...extensions,
      ],
      editorProps: {
        attributes: {
          // `rich-text-editable` picks up the same mark/quote styles as the
          // rendered description (rich-text.css), so the field matches the page.
          class:
            preset === "simple"
              ? `${contentClassName ?? DEFAULT_CONTENT_CLASS} rich-text-editable`
              : (contentClassName ?? DEFAULT_CONTENT_CLASS),
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": ariaLabel ?? t("editorAria"),
          ...attributes,
        },
      },
      content,
      // Don't render immediately on the server to avoid SSR issues
      immediatelyRender: false,
      ...options,
    },
    deps,
  );
};
