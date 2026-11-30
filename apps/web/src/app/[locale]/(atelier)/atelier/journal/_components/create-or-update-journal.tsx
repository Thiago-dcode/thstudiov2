"use client";

import { EditorContent } from "@tiptap/react";
import { useTranslations } from "next-intl";
import { MenuBar } from "@/lib/components/rich-text-editor/menu-bar/menu-bar";
import { useAppEditor } from "@/lib/components/rich-text-editor/use-app-editor";

export const CreateOrUpdateJournal = () => {
  const t = useTranslations("atelier.journal");
  const editor = useAppEditor({ ariaLabel: t("entryAria") });

  return (
    // Same glass surface as Input/Textarea; it picks up the focus ring when
    // the editor inside it is focused.
    <div className="input-surface w-full">
      {editor ? (
        <MenuBar editor={editor}>
          <MenuBar.Blocks blocks={["paragraph", 1, 2, 3]} />
          <MenuBar.Divider />
          <MenuBar.Bold />
          <MenuBar.Italic />
          <MenuBar.Strike />
          <MenuBar.Link />
          <MenuBar.Divider />
          <MenuBar.Highlight />
          <MenuBar.TextColor />
          <MenuBar.Divider />
          <MenuBar.Lists />
          <MenuBar.Alignment />
        </MenuBar>
      ) : (
        // Toolbar-height placeholder so the editor doesn't jump on mount.
        <div className="h-12 border-b border-border" />
      )}

      <EditorContent editor={editor} />
    </div>
  );
};
