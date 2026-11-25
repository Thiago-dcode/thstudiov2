import { type Editor, useEditorState } from "@tiptap/react";
import type { ReactNode } from "react";
import "./tiptap.css";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/shadcn/dropdown-menu";
import { Separator } from "@repo/ui/components/shadcn/separator";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  ChevronDown,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  List,
  ListOrdered,
  Pilcrow,
  Strikethrough,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { LinkButton } from "./link-button";
import type { Level, TextFormatting } from "./types";

// Labels are keys under `atelier.journal.editor` in the i18n messages.

const HEADING_LEVELS: Level[] = [1, 2, 3];

type BlockType = "paragraph" | `${Level}`;

const BLOCK_OPTIONS: { value: BlockType; icon: ReactNode }[] = [
  { value: "paragraph", icon: <Pilcrow /> },
  { value: "1", icon: <Heading1 /> },
  { value: "2", icon: <Heading2 /> },
  { value: "3", icon: <Heading3 /> },
];

const setBlockType = (editor: Editor, value: BlockType) => {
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

const TEXT_FORMATTING: TextFormatting[] = ["bold", "italic", "strike"];

const TEXT_FORMATTING_CONFIG: Record<
  TextFormatting,
  {
    icon: ReactNode;
    run: (editor: Editor) => boolean;
  }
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

// `labelKey` is a key under `colors` in the messages.
type ColorKey = "blackWhite" | "red" | "orange" | "green" | "blue" | "purple";
type ColorOption = { value: string; labelKey: ColorKey };

// TODO: placeholder palette — replace with the real colours (and their
// `colors.*` labels in en/es/pt).
// One palette shared by text colour and highlight.
const COLORS: ColorOption[] = [
  { value: "#ef4444", labelKey: "red" },
  { value: "#f97316", labelKey: "orange" },
  { value: "#22c55e", labelKey: "green" },
  { value: "#3b82f6", labelKey: "blue" },
  { value: "#a855f7", labelKey: "purple" },
];

// Highlight-only: --color-text is black, and white under the `.dark` class.
// Pointless for text colour, where "Default" already follows the theme.
const HIGHLIGHT_COLORS: ColorOption[] = [
  { value: "var(--color-text)", labelKey: "blackWhite" },
  ...COLORS,
];

const NO_HIGHLIGHT = "none";

const setHighlightColor = (editor: Editor, value: string) =>
  value === NO_HIGHLIGHT
    ? editor.chain().focus().unsetHighlight().run()
    : editor.chain().focus().setHighlight({ color: value }).run();

const DEFAULT_TEXT_COLOR = "default";

const setTextColor = (editor: Editor, value: string) =>
  value === DEFAULT_TEXT_COLOR
    ? editor.chain().focus().unsetColor().run()
    : editor.chain().focus().setColor(value).run();

type ListType = "none" | "bulletList" | "orderedList";

const LIST_OPTIONS: {
  value: ListType;
  labelKey: "noList" | "bulletList" | "numberedList";
  icon: ReactNode;
}[] = [
  { value: "none", labelKey: "noList", icon: <Pilcrow /> },
  { value: "bulletList", labelKey: "bulletList", icon: <List /> },
  { value: "orderedList", labelKey: "numberedList", icon: <ListOrdered /> },
];

// Toggling a list type converts the current list, or lifts it out when it
// matches, so "none" toggles off whichever list is active.
const setListType = (editor: Editor, value: ListType, current: ListType) => {
  const target = value === "none" ? current : value;
  if (target === "bulletList") {
    editor.chain().focus().toggleBulletList().run();
  } else if (target === "orderedList") {
    editor.chain().focus().toggleOrderedList().run();
  }
};

type Alignment = "left" | "center" | "right" | "justify";

const ALIGNMENTS: {
  value: Alignment;
  labelKey: "alignLeft" | "alignCenter" | "alignRight" | "justify";
  icon: ReactNode;
}[] = [
  { value: "left", labelKey: "alignLeft", icon: <AlignLeft /> },
  { value: "center", labelKey: "alignCenter", icon: <AlignCenter /> },
  { value: "right", labelKey: "alignRight", icon: <AlignRight /> },
  { value: "justify", labelKey: "justify", icon: <AlignJustify /> },
];

const ToolbarDivider = () => (
  <Separator orientation="vertical" className="mx-1 h-5" />
);

export const MenuBar = ({ editor }: { editor: Editor }) => {
  const t = useTranslations("atelier.journal.editor");

  // Re-render only when the active marks/headings change, not on every transaction.
  const active = useEditorState({
    editor,
    selector: ({ editor }) => ({
      block: (HEADING_LEVELS.find((level) =>
        editor.isActive("heading", { level }),
      )?.toString() ?? "paragraph") as BlockType,
      marks: Object.fromEntries(
        TEXT_FORMATTING.map((mark) => [mark, editor.isActive(mark)]),
      ) as Record<TextFormatting, boolean>,
      highlight: editor.isActive("highlight")
        ? ((editor.getAttributes("highlight").color as string | undefined) ??
          NO_HIGHLIGHT)
        : NO_HIGHLIGHT,
      textColor:
        (editor.getAttributes("textStyle").color as string | undefined) ??
        DEFAULT_TEXT_COLOR,
      list: (editor.isActive("bulletList")
        ? "bulletList"
        : editor.isActive("orderedList")
          ? "orderedList"
          : "none") as ListType,
      // Blocks without an explicit alignment render left-aligned.
      alignment:
        ALIGNMENTS.find(({ value }) => editor.isActive({ textAlign: value }))
          ?.value ?? "left",
      link: editor.isActive("link"),
      linkHref: editor.getAttributes("link").href as string | undefined,
    }),
  });

  const blockLabel = (value: BlockType) =>
    value === "paragraph" ? t("paragraph") : t("heading", { level: value });
  const colorLabel = (option: ColorOption) => t(`colors.${option.labelKey}`);

  const currentHighlight = HIGHLIGHT_COLORS.find(
    ({ value }) => value === active.highlight,
  );

  const currentTextColor = COLORS.find(
    ({ value }) => value === active.textColor,
  );

  const currentAlignment =
    ALIGNMENTS.find(({ value }) => value === active.alignment) ?? ALIGNMENTS[0];

  const currentList =
    LIST_OPTIONS.find(({ value }) => value === active.list) ?? LIST_OPTIONS[0];
  // With no list active, show the bullet icon so the button reads as "lists".
  const listTriggerIcon = active.list === "none" ? <List /> : currentList.icon;

  const currentBlock =
    BLOCK_OPTIONS.find((option) => option.value === active.block) ??
    BLOCK_OPTIONS[0];

  return (
    <div className="border-b border-border">
      <div
        className="flex flex-wrap items-center gap-1 p-1.5"
        role="toolbar"
        aria-label={t("toolbarAria")}
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              aria-label={t("textStyleAria", {
                style: blockLabel(currentBlock.value),
              })}
            >
              {currentBlock.icon}
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          {/* Keep focus in the editor instead of returning it to the trigger. */}
          <DropdownMenuContent
            align="start"
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <DropdownMenuRadioGroup
              value={active.block}
              onValueChange={(value) =>
                setBlockType(editor, value as BlockType)
              }
            >
              {BLOCK_OPTIONS.map(({ value, icon }) => (
                <DropdownMenuRadioItem
                  key={value}
                  value={value}
                  className="gap-2 [&_svg]:size-4"
                >
                  {icon}
                  {blockLabel(value)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <ToolbarDivider />

        {TEXT_FORMATTING.map((mark) => {
          const { icon, run } = TEXT_FORMATTING_CONFIG[mark];
          return (
            <Button
              key={mark}
              type="button"
              size="icon"
              variant={active.marks[mark] ? "base" : "ghost"}
              aria-label={t(mark)}
              aria-pressed={active.marks[mark]}
              onClick={() => run(editor)}
            >
              {icon}
            </Button>
          );
        })}

        <LinkButton
          editor={editor}
          active={active.link}
          href={active.linkHref}
        />

        <ToolbarDivider />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant={currentHighlight ? "base" : "ghost"}
              aria-label={t("highlightAria", {
                color: currentHighlight
                  ? colorLabel(currentHighlight)
                  : t("none"),
              })}
            >
              {/* Colour bar under the icon shows the active highlight. */}
              <span className="flex flex-col items-center gap-0.5">
                <Highlighter />
                <span
                  aria-hidden
                  className="h-1 w-4 border border-border"
                  style={{
                    backgroundColor: currentHighlight?.value ?? "transparent",
                  }}
                />
              </span>
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <DropdownMenuRadioGroup
              value={active.highlight}
              onValueChange={(value) => setHighlightColor(editor, value)}
            >
              <DropdownMenuRadioItem value={NO_HIGHLIGHT} className="gap-2">
                <span
                  aria-hidden
                  className="size-4 border border-border bg-transparent"
                />
                {t("noHighlight")}
              </DropdownMenuRadioItem>
              {HIGHLIGHT_COLORS.map((option) => (
                <DropdownMenuRadioItem
                  key={option.value}
                  value={option.value}
                  className="gap-2"
                >
                  <span
                    aria-hidden
                    className="size-4 border border-border"
                    style={{ backgroundColor: option.value }}
                  />
                  {colorLabel(option)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant={currentTextColor ? "base" : "ghost"}
              aria-label={t("textColorAria", {
                color: currentTextColor
                  ? colorLabel(currentTextColor)
                  : t("defaultColor"),
              })}
            >
              {/* Colour bar under the icon shows the active text colour. */}
              <span className="flex flex-col items-center gap-0.5">
                <Baseline />
                <span
                  aria-hidden
                  className="h-1 w-4 border border-border bg-text"
                  style={
                    currentTextColor
                      ? { backgroundColor: currentTextColor.value }
                      : undefined
                  }
                />
              </span>
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <DropdownMenuRadioGroup
              value={active.textColor}
              onValueChange={(value) => setTextColor(editor, value)}
            >
              <DropdownMenuRadioItem
                value={DEFAULT_TEXT_COLOR}
                className="gap-2"
              >
                <span
                  aria-hidden
                  className="size-4 border border-border bg-text"
                />
                {t("defaultColor")}
              </DropdownMenuRadioItem>
              {COLORS.map((option) => (
                <DropdownMenuRadioItem
                  key={option.value}
                  value={option.value}
                  className="gap-2"
                >
                  <span
                    aria-hidden
                    className="size-4 border border-border"
                    style={{ backgroundColor: option.value }}
                  />
                  {colorLabel(option)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <ToolbarDivider />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant={active.list === "none" ? "ghost" : "base"}
              aria-label={t("listAria", { list: t(currentList.labelKey) })}
            >
              {listTriggerIcon}
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <DropdownMenuRadioGroup
              value={active.list}
              onValueChange={(value) =>
                setListType(editor, value as ListType, active.list)
              }
            >
              {LIST_OPTIONS.map(({ value, labelKey, icon }) => (
                <DropdownMenuRadioItem
                  key={value}
                  value={value}
                  className="gap-2 [&_svg]:size-4"
                >
                  {icon}
                  {t(labelKey)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              aria-label={t("alignmentAria", {
                alignment: t(currentAlignment.labelKey),
              })}
            >
              {currentAlignment.icon}
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <DropdownMenuRadioGroup
              value={active.alignment}
              onValueChange={(value) =>
                editor.chain().focus().setTextAlign(value).run()
              }
            >
              {ALIGNMENTS.map(({ value, labelKey, icon }) => (
                <DropdownMenuRadioItem
                  key={value}
                  value={value}
                  className="gap-2 [&_svg]:size-4"
                >
                  {icon}
                  {t(labelKey)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
};
