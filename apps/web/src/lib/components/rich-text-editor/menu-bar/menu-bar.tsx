import type { Editor } from "@tiptap/react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import "../tiptap.css";
import { AlignmentControl } from "./alignment";
import { Blocks } from "./blocks";
import { HighlightControl, TextColorControl } from "./colors";
import { MenuBarContext } from "./context";
import { Divider } from "./divider";
import { ImageButton } from "./image";
import { LinkControl } from "./link";
import { Lists } from "./lists";
import { BoldButton, ItalicButton, StrikeButton } from "./marks";
import { SimpleStarter } from "./simple-starter";
import { Spacer } from "./spacer";
import { HighlightToggle, HorizontalRuleButton, QuoteButton } from "./toggles";

// Labels are keys under `richTextEditor` in the i18n messages.

const MenuBarRoot = ({
  editor,
  children,
}: {
  editor: Editor;
  children: ReactNode;
}) => {
  const t = useTranslations("richTextEditor");

  return (
    <MenuBarContext value={editor}>
      <div className="border-b border-border">
        <div
          className="flex flex-wrap items-center gap-1 p-1.5"
          role="toolbar"
          aria-label={t("toolbarAria")}
        >
          {children}
        </div>
      </div>
    </MenuBarContext>
  );
};

/**
 * Compound toolbar for the Tiptap editor. Compose only the controls you need:
 *
 * <MenuBar editor={editor}>
 *   <MenuBar.Blocks blocks={["paragraph", 1, 2]} />
 *   <MenuBar.Divider />
 *   <MenuBar.Bold />
 * </MenuBar>
 */
export const MenuBar = Object.assign(MenuBarRoot, {
  Blocks,
  Divider,
  Spacer,
  Bold: BoldButton,
  Italic: ItalicButton,
  Strike: StrikeButton,
  Link: LinkControl,
  Highlight: HighlightControl,
  TextColor: TextColorControl,
  Lists,
  Alignment: AlignmentControl,
  /** Image picker; journal body only (needs `useEditorImageUpload`). */
  Image: ImageButton,
  HighlightToggle,
  Quote: QuoteButton,
  HorizontalRule: HorizontalRuleButton,
  /** Every control the `simple` preset supports, in toolbar order. */
  SimpleStarter,
});
