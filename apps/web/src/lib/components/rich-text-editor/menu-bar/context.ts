import type { Editor } from "@tiptap/react";
import { createContext, useContext } from "react";

export const MenuBarContext = createContext<Editor | null>(null);

export const useMenuBarEditor = () => {
  const editor = useContext(MenuBarContext);
  if (!editor) {
    throw new Error("MenuBar.* controls must be rendered inside <MenuBar>.");
  }
  return editor;
};

// Each control subscribes to its own slice of editor state with
// `useEditorState`, so it re-renders only when that slice changes.
