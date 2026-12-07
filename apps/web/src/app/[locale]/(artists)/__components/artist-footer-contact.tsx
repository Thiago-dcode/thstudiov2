"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ComponentProps } from "react";
import { useArtist } from "@/modules/users/providers/artist.provider";
import { ArtistContactDialog } from "./artist-contact.dialog";

/**
 * The footer's call to action: a small "Like this work?" kicker over a larger "Contact {name}" with
 * an underline that draws in and an arrow that nudges forward on hover/focus. Typographic, no box,
 * per the editorial kit. Rest props reach the `<button>` so `DialogTrigger asChild` can merge
 * `onClick` and `ref`.
 */
const FooterContactTrigger = ({
  kicker,
  label,
  className,
  ...props
}: ComponentProps<"button"> & { kicker: string; label: string }) => (
  <button
    type="button"
    {...props}
    className={cn(
      "group inline-flex min-h-11 cursor-pointer flex-col items-start gap-1 text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-border-em",
      className,
    )}
  >
    <span className="text-[10px] uppercase tracking-[0.24em] text-text-muted">
      {kicker}
    </span>
    <span className="inline-flex items-center gap-2 text-lg font-light leading-tight text-text md:text-xl">
      <span className="bg-[linear-gradient(currentColor,currentColor)] bg-size-[0%_1px] bg-left-bottom bg-no-repeat pb-0.5 transition-[background-size] duration-300 group-hover:bg-size-[100%_1px] group-focus-visible:bg-size-[100%_1px] motion-reduce:transition-none">
        {label}
      </span>
      <ArrowRight
        aria-hidden="true"
        className="size-4 shrink-0 transition-transform duration-300 group-hover:translate-x-1 group-focus-visible:translate-x-1 motion-reduce:transition-none"
      />
    </span>
  </button>
);

/**
 * "Contact {name}" in the artist page footer, opening the contact dialog with a subject and a
 * friendly message already written (both still editable). A client file because the artist comes
 * from `useArtist()` (the `[username]` layout provides it).
 */
export const ArtistFooterContact = ({
  defaultSubject,
}: {
  defaultSubject?: string;
}) => {
  const t = useTranslations("artists.contactDialog");
  const { artist } = useArtist();
  if (!artist) return null;

  const name = artist.name
    ? `${artist.name} ${artist.surname ?? ""}`.trim()
    : artist.username;

  return (
    <ArtistContactDialog
      surface="artist_footer"
      defaultSubject={defaultSubject}
      defaultMessage={t("defaultMessage", { name })}
    >
      <FooterContactTrigger
        kicker={t("footerKicker")}
        label={t("contactTitle", { name })}
      />
    </ArtistContactDialog>
  );
};
