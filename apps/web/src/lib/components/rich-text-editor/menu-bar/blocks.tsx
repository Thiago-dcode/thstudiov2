import { type Editor, useEditorState } from "@tiptap/react";
import {
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Pilcrow,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { Level } from "../types";
import { useMenuBarEditor } from "./context";
import { type ToolbarOption, ToolbarSelect } from "./toolbar-select";

type Block = "paragraph" | Level;
type BlockValue = "paragraph" | `${Level}`;

const ALL_LEVELS: Level[] = [1, 2, 3, 4, 5, 6];

const BLOCK_ICONS: Record<BlockValue, ReactNode> = {
  paragraph: <Pilcrow />,
  "1": <Heading1 />,
  "2": <Heading2 />,
  "3": <Heading3 />,
  "4": <Heading4 />,
  "5": <Heading5 />,
  "6": <Heading6 />,
};

const setBlockType = (editor: Editor, value: BlockValue) => {
  if (value === "paragraph") {
    editor.chain().focus().setParagraph().run();
    return;
  }
  editor
    .chain()
    .focus()
    .setHeading({ level: Number(value) as Level })
    .run();
};

/**
 * Paragraph / heading picker. Pass only the blocks you want, in order; a
 * single block renders a toggle that switches back to a paragraph; only
 * "paragraph" renders nothing.
 * Only levels enabled in the editor's Heading extension will apply.
 */
export const Blocks = ({
  blocks = ["paragraph", 1, 2, 3],
}: {
  blocks?: Block[];
}) => {
  const editor = useMenuBarEditor();
  const t = useTranslations("richTextEditor");

  const block = useEditorState({
    editor,
    selector: ({ editor }) =>
      (ALL_LEVELS.find((level) =>
        editor.isActive("heading", { level }),
      )?.toString() ?? "paragraph") as BlockValue,
  });

  const toOption = (value: BlockValue): ToolbarOption<BlockValue> => ({
    value,
    label:
      value === "paragraph" ? t("paragraph") : t("heading", { level: value }),
    icon: BLOCK_ICONS[value],
  });

  const current = toOption(block);

  return (
    <ToolbarSelect
      options={blocks.map((b) => toOption(String(b) as BlockValue))}
      value={block}
      offValue="paragraph"
      onValueChange={(value) => setBlockType(editor, value)}
      triggerLabel={t("textStyleAria", { style: current.label })}
      triggerIcon={current.icon}
    />
  );
};
