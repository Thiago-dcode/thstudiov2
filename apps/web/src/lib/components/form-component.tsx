import { DESCRIPTION_MAX_LINES } from "@repo/common-lib/constants/validation";
import { toRichTextHtml } from "@repo/common-lib/utils/rich-text";
import { InfoTooltip } from "@repo/ui/components/custom/info-tooltip";
import { Button, type ButtonProps } from "@repo/ui/components/shadcn/button";
import { Checkbox } from "@repo/ui/components/shadcn/checkbox";
import { Input } from "@repo/ui/components/shadcn/input";
import { Label } from "@repo/ui/components/shadcn/label";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { Textarea } from "@repo/ui/components/shadcn/textarea";
import { cn } from "@repo/ui/lib/utils";
import { EditorContent } from "@tiptap/react";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  forwardRef,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { MenuBar } from "./rich-text-editor/menu-bar/menu-bar";
import { countDocChars, TextLimit } from "./rich-text-editor/text-limit";
import {
  type AppEditorPreset,
  type UseAppEditorOptions,
  useAppEditor,
} from "./rich-text-editor/use-app-editor";

/** Space-separated ids for aria-describedby, or undefined when none apply. */
const joinIds = (...ids: (string | number | false | undefined)[]) =>
  ids.filter(Boolean).join(" ") || undefined;

/**
 * Live character count for an Input/Textarea. Wraps the caller's `onChange`, and
 * follows a controlled `value` when it is replaced from outside (reset, save).
 */
const useCharCount = <E extends HTMLInputElement | HTMLTextAreaElement>(
  value: unknown,
  defaultValue: unknown,
  onChange?: React.ChangeEventHandler<E>,
) => {
  const [chars, setChars] = useState(
    () => String(value ?? defaultValue ?? "").length,
  );
  useEffect(() => {
    if (value !== undefined) setChars(String(value).length);
  }, [value]);
  const handleChange = (e: React.ChangeEvent<E>) => {
    setChars(e.target.value.length);
    onChange?.(e);
  };
  return { chars, handleChange };
};

/** "23/1000" under a field; turns red at the limit. Read with the field via aria-describedby. */
const CharCount = ({
  id,
  count,
  max,
}: {
  id: string;
  count: number;
  max: number;
}) => {
  const t = useTranslations("fields");
  return (
    <p
      id={id}
      className={cn(
        "mt-1 text-right text-xs tabular-nums",
        count >= max ? "text-red-500" : "text-text-muted",
      )}
    >
      <span aria-hidden="true">
        {count}/{max}
      </span>
      <span className="sr-only">{t("charCount", { count, max })}</span>
    </p>
  );
};

const Container = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => {
  return (
    <div className={cn("w-full flex items-center flex-col gap-3", className)}>
      {children}
    </div>
  );
};

const Form = forwardRef<
  HTMLFormElement,
  React.FormHTMLAttributes<HTMLFormElement>
>(({ children, className, ...props }, ref) => {
  return (
    <form
      ref={ref}
      {...props}
      className={cn("w-full h-full flex flex-col gap-3", className)}
    >
      {children}
    </form>
  );
});

Form.displayName = "Form";

const Field = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => {
  return <div className={cn("space-y-1 w-full", className)}>{children}</div>;
};

const FieldWithIcon = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => {
  return <div className={cn("relative", className)}>{children}</div>;
};

const Actions = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => {
  return (
    <div
      className={cn("w-full flex items-center flex-col gap-2 mt-3", className)}
    >
      {children}
    </div>
  );
};

const Errors = ({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) => {
  if (!children) return null;

  return <div className={cn("w-full", className)}>{children}</div>;
};

const CheckboxField = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => {
  return <div className={cn("flex items-center", className)}>{children}</div>;
};

const CheckBoxWithLabel = ({
  id,
  label,
  extraInfo,
  containerClassName,
  labelClassName,
  className,
  ...checkboxProps
}: Omit<React.ComponentProps<typeof Checkbox>, "id"> & {
  id?: string;
  label: ReactNode;
  extraInfo?: ReactNode;
  containerClassName?: string;
  labelClassName?: string;
}) => {
  const generatedId = useId();
  const checkboxId = id ?? generatedId;

  return (
    <div className={cn("flex items-center gap-2", containerClassName)}>
      <Checkbox {...checkboxProps} id={checkboxId} className={className} />
      <Label
        htmlFor={checkboxId}
        className={cn("text-sm font-normal cursor-pointer", labelClassName)}
      >
        {label}
      </Label>
      {extraInfo && <InfoTooltip content={extraInfo} />}
    </div>
  );
};

const LabelInput = forwardRef<
  HTMLInputElement,
  {
    label: string;
    htmlFor?: string;
    labelClassName?: string;
    inputClassName?: string;
    extraInfo?: ReactNode;
    containerClassName?: string;
    error?: string;
    /**
     * Shows a "23/100" counter and blocks typing past this many characters
     * (the native `maxLength`, which also trims pastes).
     */
    maxChars?: number;
    /** Size/layout overrides only — do not pass border, bg, or focus color classes. */
  } & React.InputHTMLAttributes<HTMLInputElement>
>(
  (
    {
      label,
      htmlFor,
      labelClassName,
      inputClassName,
      containerClassName,
      error,
      extraInfo,
      maxChars,
      id,
      onChange,
      ...inputProps
    },
    ref,
  ) => {
    const inputId = htmlFor || id;
    const errorId = useId();
    const countId = useId();
    const { chars, handleChange } = useCharCount(
      inputProps.value,
      inputProps.defaultValue,
      onChange,
    );
    const describedBy = joinIds(error && errorId, maxChars && countId);

    return (
      <Field className={cn(containerClassName)}>
        <div className="flex items-center gap-1.5">
          <Label
            htmlFor={inputId}
            className={cn(
              "block text-xs tracking-wide text-text-muted",
              labelClassName,
            )}
          >
            {label}{" "}
            {inputProps.required ? (
              <span className="span-label text-red-500">*</span>
            ) : (
              ""
            )}
          </Label>
          {extraInfo && <InfoTooltip content={extraInfo} />}
        </div>
        <Input
          ref={ref}
          id={inputId}
          aria-invalid={!!error}
          aria-describedby={describedBy}
          className={inputClassName}
          onChange={handleChange}
          maxLength={maxChars}
          {...inputProps}
        />
        {maxChars !== undefined && (
          <CharCount id={countId} count={chars} max={maxChars} />
        )}
        {error && (
          <p id={errorId} className="text-xs text-red-500 mt-1">
            {error}
          </p>
        )}
      </Field>
    );
  },
);

LabelInput.displayName = "LabelInput";

const LabelTextarea = forwardRef<
  HTMLTextAreaElement,
  {
    label: string;
    htmlFor?: string;
    labelClassName?: string;
    textareaClassName?: string;
    containerClassName?: string;
    error?: string;
    extraInfo?: ReactNode;
    /**
     * Shows a "23/1000" counter and blocks typing past this many characters
     * (the native `maxLength`, which also trims pastes).
     */
    maxChars?: number;
    /** Size/layout overrides only — do not pass border, bg, or focus color classes. */
  } & React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(
  (
    {
      label,
      htmlFor,
      labelClassName,
      textareaClassName,
      containerClassName,
      error,
      extraInfo,
      maxChars,
      id,
      onChange,
      ...textareaProps
    },
    ref,
  ) => {
    const textareaId = htmlFor || id;
    const errorId = useId();
    const countId = useId();
    const { chars, handleChange } = useCharCount(
      textareaProps.value,
      textareaProps.defaultValue,
      onChange,
    );
    const describedBy = joinIds(error && errorId, maxChars && countId);

    return (
      <Field
        className={cn(
          containerClassName,
          textareaProps.required && "input-required",
        )}
      >
        <div className="flex items-center gap-1.5">
          <Label
            htmlFor={textareaId}
            className={cn(
              "block text-xs tracking-wide text-text-muted",
              labelClassName,
            )}
          >
            {label}{" "}
            {textareaProps.required ? (
              <span className="span-label text-red-500">*</span>
            ) : (
              ""
            )}
          </Label>
          {extraInfo && <InfoTooltip content={extraInfo} />}
        </div>
        <Textarea
          ref={ref}
          id={textareaId}
          aria-invalid={!!error}
          aria-describedby={describedBy}
          className={textareaClassName}
          onChange={handleChange}
          maxLength={maxChars}
          {...textareaProps}
        />
        {maxChars !== undefined && (
          <CharCount id={countId} count={chars} max={maxChars} />
        )}
        {error && (
          <p id={errorId} className="text-xs text-red-500 mt-1">
            {error}
          </p>
        )}
      </Field>
    );
  },
);

LabelTextarea.displayName = "LabelTextarea";

/**
 * Labelled rich-text field. It creates its own editor (`useAppEditor`, the
 * app's default extensions); pass the toolbar controls as children:
 *
 * <FormComponent.RichTextEditor name="body" label="Body" defaultValue={html}>
 *   <MenuBar.Bold />
 *   <MenuBar.Italic />
 * </FormComponent.RichTextEditor>
 *
 * The HTML is mirrored into a hidden input called `name`, so it submits with
 * the surrounding form like any other field (empty editor → "").
 *
 * Controlled use: pass `value` (stored HTML or legacy plain text) and
 * `onChange`, which fires on user edits only. `collapsibleToolbar` hides the
 * toolbar behind an "Aa" toggle so the field reads as a plain textarea.
 */
const RichTextEditor = ({
  name,
  defaultValue,
  placeholder,
  editorOptions,
  label,
  labelClassName,
  containerClassName,
  error,
  extraInfo,
  required,
  preset,
  contentClassName,
  collapsibleToolbar = false,
  value,
  allowedTags,
  onChange,
  disabled = false,
  maxChars,
  maxLines = DESCRIPTION_MAX_LINES,
  children,
}: {
  name: string;
  /** Shows a "23/1000" counter and blocks edits past this many characters. */
  maxChars?: number;
  /**
   * Blocks edits past this many lines (paragraphs, list items and line breaks,
   * empty ones included), so a short text can't be stretched down the page.
   */
  maxLines?: number;
  /** Initial content (HTML or Tiptap JSON). Read once, on mount. */
  defaultValue?: UseAppEditorOptions["content"];
  placeholder?: string;
  /** Anything else for `useAppEditor`: extra extensions, `onUpdate`, etc. */
  editorOptions?: Omit<
    UseAppEditorOptions,
    "content" | "placeholder" | "ariaLabel"
  >;
  label: string;
  labelClassName?: string;
  containerClassName?: string;
  error?: string;
  extraInfo?: ReactNode;
  required?: boolean;
  /** Which formatting the editor allows. Defaults to `full`. */
  preset?: AppEditorPreset;
  /** Replaces the writing area's default classes (padding, min height, type size). */
  contentClassName?: string;
  /** Hide the toolbar behind an "Aa" toggle at the bottom of the field. */
  collapsibleToolbar?: boolean;
  /**
   * Controlled content (HTML, or legacy plain text shown as paragraphs). When
   * it is replaced from outside (a reset, a save), the editor follows silently.
   */
  value?: string;
  /**
   * The field's stored-HTML allowlist (e.g. `PORTFOLIO_DESCRIPTION_ALLOWED_TAGS`), used to tell
   * stored HTML in `value` from legacy plain text. Without it, `value` is read as HTML.
   */
  allowedTags?: readonly string[];
  /** Called on user edits with the editor's HTML (empty editor → ""). */
  onChange?: (html: string) => void;
  disabled?: boolean;
  /** `MenuBar.*` controls. No children, no toolbar. */
  children?: ReactNode;
}) => {
  const t = useTranslations("richTextEditor");
  // With an allowlist, a legacy plain-text `value` loads as paragraphs;
  // without one, `value` is taken as HTML as-is.
  const toEditorContent = (html: string) =>
    allowedTags ? toRichTextHtml(html, allowedTags) : html;
  const inputRef = useRef<HTMLInputElement>(null);
  const labelId = useId();
  const errorId = useId();
  const toolbarId = useId();
  const countId = useId();
  const [chars, setChars] = useState(0);
  // Stable across renders so useEditor doesn't see new extensions every time.
  const extensions = useMemo(
    () => [
      ...(editorOptions?.extensions ?? []),
      TextLimit.configure({
        maxChars: maxChars ?? Number.POSITIVE_INFINITY,
        maxLines,
      }),
    ],
    [editorOptions?.extensions, maxChars, maxLines],
  );
  const describedBy = [error && errorId, maxChars !== undefined && countId]
    .filter(Boolean)
    .join(" ");
  // A contenteditable can't be the target of <label htmlFor>, so wire the
  // label, error and required state onto it with ARIA instead. They go in the
  // editor options (not an effect) because useEditor re-applies its options
  // on re-render, which would drop attributes set afterwards. aria-label is a
  // fallback; aria-labelledby takes precedence.
  const editor = useAppEditor({
    ...editorOptions,
    extensions,
    preset,
    contentClassName,
    content: value !== undefined ? toEditorContent(value) : defaultValue,
    placeholder,
    ariaLabel: label,
    attributes: {
      ...editorOptions?.attributes,
      "aria-labelledby": labelId,
      "aria-invalid": String(!!error),
      ...(describedBy && { "aria-describedby": describedBy }),
      ...(required && { "aria-required": "true" }),
    },
  });
  const [toolbarOpen, setToolbarOpen] = useState(false);
  // The last value this field reported (or was given), so our own edit coming
  // back through `value` isn't written into the editor again.
  const lastValueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // Mirror the editor's HTML into the hidden input (and report it through
  // `onChange`) without re-rendering on every keystroke.
  useEffect(() => {
    if (!editor) return;
    const sync = () => {
      const html = editor.isEmpty ? "" : editor.getHTML();
      if (inputRef.current) inputRef.current.value = html;
      // Same value → React skips the re-render, so this costs nothing per keystroke.
      setChars(countDocChars(editor.state.doc));
      return html;
    };
    const handleUpdate = () => {
      const html = sync();
      lastValueRef.current = html;
      onChangeRef.current?.(html);
    };
    sync();
    editor.on("update", handleUpdate);
    return () => {
      editor.off("update", handleUpdate);
    };
  }, [editor]);

  // Follow `value` when it is replaced from outside, without emitting an
  // update (no `onChange` loop) and without moving the caret while typing.
  useEffect(() => {
    if (!editor || value === undefined || value === lastValueRef.current) {
      return;
    }
    lastValueRef.current = value;
    editor.commands.setContent(toEditorContent(value), { emitUpdate: false });
    if (inputRef.current) {
      inputRef.current.value = editor.isEmpty ? "" : editor.getHTML();
    }
    setChars(countDocChars(editor.state.doc));
  }, [editor, value]);

  useEffect(() => {
    // No update event: toggling editability isn't an edit.
    editor?.setEditable(!disabled, false);
  }, [editor, disabled]);

  return (
    <Field className={cn(containerClassName, required && "input-required")}>
      <div className="flex items-center gap-1.5">
        <Label
          id={labelId}
          // Clicking the label focuses the editor, like a native field.
          onClick={() => editor?.commands.focus()}
          className={cn(
            "block text-xs tracking-wide text-text-muted",
            labelClassName,
          )}
        >
          {label}{" "}
          {required ? <span className="span-label text-red-500">*</span> : ""}
        </Label>
        {extraInfo && <InfoTooltip content={extraInfo} />}
      </div>

      <input type="hidden" name={name} ref={inputRef} />

      {/* Same glass surface as Input/Textarea; it picks up the focus ring
          when the editor inside it is focused. */}
      <div className="input-surface w-full">
        {children &&
          (collapsibleToolbar ? (
            // A disabled fieldset disables every toolbar control at once.
            <fieldset
              id={toolbarId}
              hidden={!toolbarOpen}
              disabled={disabled}
              className="min-w-0"
            >
              {editor ? <MenuBar editor={editor}>{children}</MenuBar> : null}
            </fieldset>
          ) : editor ? (
            <fieldset disabled={disabled} className="min-w-0">
              <MenuBar editor={editor}>{children}</MenuBar>
            </fieldset>
          ) : (
            // Toolbar-height placeholder so the editor doesn't jump on mount.
            <div className="h-12 border-b border-border" />
          ))}
        {/* Grows with the text up to a cap, then scrolls inside the field. */}
        <div className="max-h-60 overflow-y-auto overscroll-contain">
          <EditorContent editor={editor} />
        </div>
        {children && collapsibleToolbar ? (
          <div className="flex items-center px-1.5 pb-1.5">
            <Button
              type="button"
              size="icon"
              variant={toolbarOpen ? "base" : "ghost"}
              aria-label={t("formattingToggle")}
              aria-expanded={toolbarOpen}
              aria-controls={toolbarId}
              disabled={disabled}
              onClick={() => setToolbarOpen((open) => !open)}
              className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
            >
              <span aria-hidden="true" className="text-sm">
                Aa
              </span>
            </Button>
          </div>
        ) : null}
      </div>

      {maxChars !== undefined && (
        <CharCount id={countId} count={chars} max={maxChars} />
      )}
      {error && (
        <p id={errorId} className="text-xs text-red-500 mt-1">
          {error}
        </p>
      )}
    </Field>
  );
};

const SubmitButton = ({
  isPending,
  success,
  children,
  className,
  spinnerClassName,
  variant,
  ...buttonProps
}: {
  isPending?: boolean;
  success?: boolean;
  children: React.ReactNode;
  spinnerClassName?: string;
} & Omit<ButtonProps, "type" | "children">) => {
  return (
    <Button
      disabled={isPending || success}
      variant={variant || "default"}
      size="default"
      type="submit"
      className={cn("w-full mt-1.5 tracking-wide", className)}
      {...buttonProps}
    >
      {isPending ? (
        <Spinner className={cn("size-5", spinnerClassName)} />
      ) : success ? (
        <Check className="size-5" />
      ) : (
        children
      )}
    </Button>
  );
};

export default {
  Container,
  Form,
  Field,
  FieldWithIcon,
  Actions,
  Errors,
  CheckboxField,
  CheckBoxWithLabel,
  LabelInput,
  LabelTextarea,
  RichTextEditor,
  SubmitButton,
};
