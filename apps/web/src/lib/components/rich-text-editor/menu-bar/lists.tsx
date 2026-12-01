import { type Editor, useEditorState } from "@tiptap/react";
import { List, ListOrdered, Pilcrow } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useMenuBarEditor } from "./context";
import { type ToolbarOption, ToolbarSelect } from "./toolbar-select";

type ListType = "bulletList" | "orderedList";
type ListValue = "none" | ListType;

const LIST_CONFIG: Record<
  ListValue,
  { labelKey: "noList" | "bulletList" | "numberedList"; icon: ReactNode }
> = {
  none: { labelKey: "noList", icon: <Pilcrow /> },
  bulletList: { labelKey: "bulletList", icon: <List /> },
  orderedList: { labelKey: "numberedList", icon: <ListOrdered /> },
};

// Toggling a list type converts the current list, or lifts it out when it
// matches, so "none" toggles off whichever list is active.
const setListType = (editor: Editor, value: ListValue, current: ListValue) => {
  const target = value === "none" ? current : value;
  if (target === "bulletList") {
    editor.chain().focus().toggleBulletList().run();
  } else if (target === "orderedList") {
    editor.chain().focus().toggleOrderedList().run();
  }
};

/** List picker. A single list type renders a toggle for it. */
export const Lists = ({
  lists = ["bulletList", "orderedList"],
}: {
  lists?: ListType[];
}) => {
  const editor = useMenuBarEditor();
  const t = useTranslations("richTextEditor");

  const list = useEditorState({
    editor,
    selector: ({ editor }): ListValue =>
      editor.isActive("bulletList")
        ? "bulletList"
        : editor.isActive("orderedList")
          ? "orderedList"
          : "none",
  });

  const toOption = (value: ListValue): ToolbarOption<ListValue> => ({
    value,
    label: t(LIST_CONFIG[value].labelKey),
    icon: LIST_CONFIG[value].icon,
  });

  return (
    <ToolbarSelect
      options={lists.map(toOption)}
      value={list}
      offValue="none"
      offOption={toOption("none")}
      onValueChange={(value) => setListType(editor, value, list)}
      triggerLabel={t("listAria", { list: t(LIST_CONFIG[list].labelKey) })}
      // With no list active, show the bullet icon so the button reads as "lists".
      triggerIcon={list === "none" ? <List /> : LIST_CONFIG[list].icon}
      triggerActive={list !== "none"}
    />
  );
};
