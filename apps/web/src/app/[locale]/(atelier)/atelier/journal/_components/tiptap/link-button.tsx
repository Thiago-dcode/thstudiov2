import { Button } from "@repo/ui/components/shadcn/button";
import { Input } from "@repo/ui/components/shadcn/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/shadcn/popover";
import type { Editor } from "@tiptap/react";
import { Link2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useId, useState } from "react";

// "example.com" → "https://example.com"; leaves mailto:, tel:, http(s): etc. alone.
const withProtocol = (url: string) =>
  /^[a-z][a-z\d+.-]*:/i.test(url) ? url : `https://${url}`;

// Only web, email and phone links; blocks javascript:, data: and friends.
const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);

const isAllowedUrl = (url: string) => {
  try {
    return ALLOWED_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false;
  }
};

export const LinkButton = ({
  editor,
  active,
  href,
}: {
  editor: Editor;
  active: boolean;
  href: string | undefined;
}) => {
  const t = useTranslations("atelier.journal.editor.link");
  const inputId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);

  const onOpenChange = (next: boolean) => {
    if (next) {
      // Prefill with the link under the cursor, if any.
      setUrl(href ?? "");
      setError(false);
    }
    setOpen(next);
  };

  const close = () => {
    setOpen(false);
    editor.commands.focus();
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const value = url.trim();
    if (!value) {
      removeLink();
      return;
    }
    const target = withProtocol(value);
    if (!isAllowedUrl(target)) {
      setError(true);
      return;
    }
    const { empty } = editor.state.selection;

    // Nothing selected and not inside a link: insert the URL itself as the text.
    if (empty && !active) {
      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text: value,
          marks: [{ type: "link", attrs: { href: target } }],
        })
        .run();
    } else {
      editor
        .chain()
        .focus()
        .extendMarkRange("link")
        .setLink({ href: target })
        .run();
    }
    close();
  };

  const removeLink = () => {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    close();
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant={active ? "base" : "ghost"}
          aria-label={active ? t("editAria") : t("addAria")}
          aria-pressed={active}
        >
          <Link2 />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80"
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <label htmlFor={inputId} className="text-sm text-text">
            {t("urlLabel")}
          </label>
          <Input
            id={inputId}
            type="text"
            inputMode="url"
            autoComplete="url"
            placeholder="https://example.com"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(false);
            }}
            aria-invalid={error}
            aria-describedby={error ? errorId : undefined}
          />
          {error && (
            <p id={errorId} className="text-error text-sm!">
              {t("invalid")}
            </p>
          )}
          <div className="flex justify-end gap-2">
            {active && (
              <Button type="button" variant="ghost" onClick={removeLink}>
                {t("remove")}
              </Button>
            )}
            <Button type="submit" variant="primary">
              {active ? t("update") : t("add")}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
};
