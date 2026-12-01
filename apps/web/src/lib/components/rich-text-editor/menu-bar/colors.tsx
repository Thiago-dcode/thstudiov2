import { type Editor, useEditorState } from "@tiptap/react";
import { Baseline, Highlighter } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useMenuBarEditor } from "./context";
import { type ToolbarOption, ToolbarSelect } from "./toolbar-select";

// Each key is also a label under `colors` in the messages.
export type ColorKey =
  | "blackWhite"
  | "red"
  | "orange"
  | "green"
  | "blue"
  | "purple";

// TODO: placeholder palette — replace with the real colours (and their
// `colors.*` labels in en/es/pt).
// --color-text is black, and white under the `.dark` class.
const PALETTE: Record<ColorKey, string> = {
  blackWhite: "var(--color-text)",
  red: "#ef4444",
  orange: "#f97316",
  green: "#22c55e",
  blue: "#3b82f6",
  purple: "#a855f7",
};

const Swatch = ({
  color,
  className,
}: {
  color?: string;
  className?: string;
}) => (
  <span
    aria-hidden
    className={`size-4 border border-border ${className ?? ""}`}
    style={color ? { backgroundColor: color } : undefined}
  />
);

// Icon with a colour bar under it showing the active (or offered) colour.
const ColorBarIcon = ({
  icon,
  color,
  fallbackClassName = "bg-transparent",
}: {
  icon: ReactNode;
  color?: string;
  fallbackClassName?: string;
}) => (
  <span className="flex flex-col items-center gap-0.5">
    {icon}
    <span
      aria-hidden
      className={`h-1 w-4 border border-border ${color ? "" : fallbackClassName}`}
      style={color ? { backgroundColor: color } : undefined}
    />
  </span>
);

const useColorOptions = (keys: ColorKey[]): ToolbarOption<string>[] => {
  const t = useTranslations("richTextEditor");
  return keys.map((key) => ({
    value: PALETTE[key],
    label: t(`colors.${key}`),
    icon: <Swatch color={PALETTE[key]} />,
  }));
};

/* Highlight ---------------------------------------------------------------- */

const NO_HIGHLIGHT = "none";

const setHighlightColor = (editor: Editor, value: string) =>
  value === NO_HIGHLIGHT
    ? editor.chain().focus().unsetHighlight().run()
    : editor.chain().focus().setHighlight({ color: value }).run();

/** Highlight picker. A single colour renders a toggle for that colour. */
export const HighlightControl = ({
  colors = ["blackWhite", "red", "orange", "green", "blue", "purple"],
}: {
  colors?: ColorKey[];
}) => {
  const editor = useMenuBarEditor();
  const t = useTranslations("richTextEditor");
  const options = useColorOptions(colors);

  const highlight = useEditorState({
    editor,
    selector: ({ editor }) =>
      editor.isActive("highlight")
        ? ((editor.getAttributes("highlight").color as string | undefined) ??
          NO_HIGHLIGHT)
        : NO_HIGHLIGHT,
  });
  const current = options.find(({ value }) => value === highlight);

  return (
    <ToolbarSelect
      options={options}
      value={highlight}
      offValue={NO_HIGHLIGHT}
      offOption={{
        value: NO_HIGHLIGHT,
        label: t("noHighlight"),
        icon: <Swatch className="bg-transparent" />,
      }}
      onValueChange={(value) => setHighlightColor(editor, value)}
      triggerLabel={t("highlightAria", {
        color: current ? current.label : t("none"),
      })}
      triggerIcon={
        <ColorBarIcon icon={<Highlighter />} color={current?.value} />
      }
      triggerActive={!!current}
      toggleLabel={(option) => t("highlightAria", { color: option.label })}
      toggleIcon={(option) => (
        <ColorBarIcon icon={<Highlighter />} color={option.value} />
      )}
    />
  );
};

/* Text colour -------------------------------------------------------------- */

const DEFAULT_TEXT_COLOR = "default";

const setTextColor = (editor: Editor, value: string) =>
  value === DEFAULT_TEXT_COLOR
    ? editor.chain().focus().unsetColor().run()
    : editor.chain().focus().setColor(value).run();

/**
 * Text colour picker. A single colour renders a toggle for that colour.
 * "blackWhite" is left out by default: "Default" already follows the theme.
 */
export const TextColorControl = ({
  colors = ["red", "orange", "green", "blue", "purple"],
}: {
  colors?: ColorKey[];
}) => {
  const editor = useMenuBarEditor();
  const t = useTranslations("richTextEditor");
  const options = useColorOptions(colors);

  const textColor = useEditorState({
    editor,
    selector: ({ editor }) =>
      (editor.getAttributes("textStyle").color as string | undefined) ??
      DEFAULT_TEXT_COLOR,
  });
  const current = options.find(({ value }) => value === textColor);

  return (
    <ToolbarSelect
      options={options}
      value={textColor}
      offValue={DEFAULT_TEXT_COLOR}
      offOption={{
        value: DEFAULT_TEXT_COLOR,
        label: t("defaultColor"),
        icon: <Swatch className="bg-text" />,
      }}
      onValueChange={(value) => setTextColor(editor, value)}
      triggerLabel={t("textColorAria", {
        color: current ? current.label : t("defaultColor"),
      })}
      triggerIcon={
        <ColorBarIcon
          icon={<Baseline />}
          color={current?.value}
          fallbackClassName="bg-text"
        />
      }
      triggerActive={!!current}
      toggleLabel={(option) => t("textColorAria", { color: option.label })}
      toggleIcon={(option) => (
        <ColorBarIcon icon={<Baseline />} color={option.value} />
      )}
    />
  );
};
