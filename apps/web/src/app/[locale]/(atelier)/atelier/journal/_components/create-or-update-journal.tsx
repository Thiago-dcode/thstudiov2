"use client";

import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useTranslations } from "next-intl";
import { MenuBar } from "./tiptap/menu-bar";

export const CreateOrUpdateJournal = () => {
  const t = useTranslations("atelier.journal.editor");
  const editor = useEditor({
    extensions: [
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
      // Same as the stock colour attribute, minus the inline `color: inherit`,
      // so tiptap.css can set the text colour on highlights.
      Highlight.extend({
        addAttributes() {
          return {
            color: {
              default: null,
              parseHTML: (element) =>
                element.getAttribute("data-color") ||
                element.style.backgroundColor,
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
      }).configure({ multicolor: true }),
      // Registered after Highlight so the colour span nests inside <mark>
      // and its inline colour wins over the mark's dark text rule.
      TextStyle,
      Color,
      TextAlign.configure({
        types: ["heading", "paragraph"],
      }),
      Placeholder.configure({
        placeholder: t("placeholder"),
      }),
    ],
    editorProps: {
      attributes: {
        class: "min-h-64 px-3.5 py-3 text-base text-text outline-none",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": t("entryAria"),
      },
    },
    content: "",
    // Don't render immediately on the server to avoid SSR issues
    immediatelyRender: false,
  });

  return (
    // Same glass surface as Input/Textarea; it picks up the focus ring when
    // the editor inside it is focused.
    <div className="input-surface w-full">
      {editor ? (
        <MenuBar editor={editor} />
      ) : (
        // Toolbar-height placeholder so the editor doesn't jump on mount.
        <div className="h-12 border-b border-border" />
      )}

      <EditorContent editor={editor} />
    </div>
  );
};
