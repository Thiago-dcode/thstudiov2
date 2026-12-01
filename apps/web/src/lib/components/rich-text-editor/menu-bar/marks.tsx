import { Button } from "@repo/ui/components/shadcn/button";
import { type Editor, useEditorState } from "@tiptap/react";
import { Bold, Italic, Strikethrough } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { TextFormatting } from "../types";
import { useMenuBarEditor } from "./context";

const MARKS: Record<
  TextFormatting,
  { icon: ReactNode; run: (editor: Editor) => boolean }
> = {
  bold: {
    icon: <Bold />,
    run: (editor) => editor.chain().focus().toggleBold().run(),
  },
  italic: {
    icon: <Italic />,
    run: (editor) => editor.chain().focus().toggleItalic().run(),
  },
  strike: {
    icon: <Strikethrough />,
    run: (editor) => editor.chain().focus().toggleStrike().run(),
  },
};

const MarkButton = ({ mark }: { mark: TextFormatting }) => {
  const editor = useMenuBarEditor();
  const t = useTranslations("richTextEditor");
  const active = useEditorState({
    editor,
    selector: ({ editor }) => editor.isActive(mark),
  });
  const { icon, run } = MARKS[mark];

  return (
    <Button
      type="button"
      size="icon"
      variant={active ? "base" : "ghost"}
      aria-label={t(mark)}
      aria-pressed={active}
      onClick={() => run(editor)}
    >
      {icon}
    </Button>
  );
};

export const BoldButton = () => <MarkButton mark="bold" />;
export const ItalicButton = () => <MarkButton mark="italic" />;
export const StrikeButton = () => <MarkButton mark="strike" />;
