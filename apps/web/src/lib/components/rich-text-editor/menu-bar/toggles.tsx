// Single-state toggles for the `simple` preset: a one-colour highlight (bare
// <mark>, unlike the journal's colour picker `MenuBar.Highlight`) and a quote.
import { Button } from "@repo/ui/components/shadcn/button";
import { type Editor, useEditorState } from "@tiptap/react";
import { Highlighter, Minus, TextQuote } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useMenuBarEditor } from "./context";

type ToggleKey = "highlight" | "quote";

const TOGGLES: Record<
  ToggleKey,
  {
    icon: ReactNode;
    isActive: (editor: Editor) => boolean;
    run: (editor: Editor) => boolean;
  }
> = {
  highlight: {
    icon: <Highlighter />,
    isActive: (editor) => editor.isActive("highlight"),
    run: (editor) => editor.chain().focus().toggleHighlight().run(),
  },
  quote: {
    icon: <TextQuote />,
    isActive: (editor) => editor.isActive("blockquote"),
    run: (editor) => editor.chain().focus().toggleBlockquote().run(),
  },
};

const ToggleButton = ({ toggle }: { toggle: ToggleKey }) => {
  const editor = useMenuBarEditor();
  const t = useTranslations("richTextEditor");
  const { icon, isActive, run } = TOGGLES[toggle];
  const active = useEditorState({
    editor,
    selector: ({ editor }) => isActive(editor),
  });

  return (
    <Button
      type="button"
      size="icon"
      variant={active ? "base" : "ghost"}
      aria-label={t(toggle)}
      aria-pressed={active}
      onClick={() => run(editor)}
    >
      {icon}
    </Button>
  );
};

/** Toggles a single-colour highlight (needs Highlight with `multicolor: false`). */
export const HighlightToggle = () => <ToggleButton toggle="highlight" />;
/** Toggles a blockquote around the current block. */
export const QuoteButton = () => <ToggleButton toggle="quote" />;

/** Inserts a horizontal rule (`<hr />`) at the current selection. */
export const HorizontalRuleButton = () => {
  const editor = useMenuBarEditor();
  const t = useTranslations("richTextEditor");
  const canInsert = useEditorState({
    editor,
    selector: ({ editor: instance }) => instance.can().setHorizontalRule(),
  });

  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      aria-label={t("horizontalRule")}
      disabled={!canInsert}
      onClick={() => editor.chain().focus().setHorizontalRule().run()}
    >
      <Minus />
    </Button>
  );
};
