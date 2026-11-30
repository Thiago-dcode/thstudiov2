import { useEditorState } from "@tiptap/react";
import { AlignCenter, AlignJustify, AlignLeft, AlignRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useMenuBarEditor } from "./context";
import { type ToolbarOption, ToolbarSelect } from "./toolbar-select";

type Alignment = "left" | "center" | "right" | "justify";

const ALIGNMENT_CONFIG: Record<
  Alignment,
  {
    labelKey: "alignLeft" | "alignCenter" | "alignRight" | "justify";
    icon: ReactNode;
  }
> = {
  left: { labelKey: "alignLeft", icon: <AlignLeft /> },
  center: { labelKey: "alignCenter", icon: <AlignCenter /> },
  right: { labelKey: "alignRight", icon: <AlignRight /> },
  justify: { labelKey: "justify", icon: <AlignJustify /> },
};

const ALL_ALIGNMENTS = Object.keys(ALIGNMENT_CONFIG) as Alignment[];

/** Alignment picker. A single alignment renders a toggle back to left; only "left" renders nothing. */
export const AlignmentControl = ({
  alignments = ALL_ALIGNMENTS,
}: {
  alignments?: Alignment[];
}) => {
  const editor = useMenuBarEditor();
  const t = useTranslations("richTextEditor");

  // Blocks without an explicit alignment render left-aligned.
  const alignment = useEditorState({
    editor,
    selector: ({ editor }) =>
      ALL_ALIGNMENTS.find((value) => editor.isActive({ textAlign: value })) ??
      "left",
  });

  const toOption = (value: Alignment): ToolbarOption<Alignment> => ({
    value,
    label: t(ALIGNMENT_CONFIG[value].labelKey),
    icon: ALIGNMENT_CONFIG[value].icon,
  });
  const current = toOption(alignment);

  return (
    <ToolbarSelect
      options={alignments.map(toOption)}
      value={alignment}
      offValue="left"
      onValueChange={(value) =>
        editor.chain().focus().setTextAlign(value).run()
      }
      triggerLabel={t("alignmentAria", { alignment: current.label })}
      triggerIcon={current.icon}
    />
  );
};
