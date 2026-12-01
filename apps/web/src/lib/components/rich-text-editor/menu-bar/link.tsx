import { useEditorState } from "@tiptap/react";
import { useMenuBarEditor } from "./context";
import { LinkButton } from "./link-button";

export const LinkControl = () => {
  const editor = useMenuBarEditor();
  const link = useEditorState({
    editor,
    selector: ({ editor }) => ({
      active: editor.isActive("link"),
      href: editor.getAttributes("link").href as string | undefined,
    }),
  });

  return <LinkButton editor={editor} active={link.active} href={link.href} />;
};
