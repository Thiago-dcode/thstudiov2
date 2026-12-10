"use client";

import type { ReactNode } from "react";
import { clientEnv } from "@/env/client";
import { Link } from "@/i18n/navigation";

/** Same host-first format as SlugPreview, so the address reads the same before and after creation. */
const HOST = clientEnv.NEXT_PUBLIC_APP_URL.replace(/^https?:\/\//, "").replace(
  /\/+$/,
  "",
);

/**
 * Tooltip content for the title field of an existing item: the field's own hint, why the public
 * address doesn't follow title changes, and the address itself (opens the public page in a new tab).
 */
export function PermalinkInfo({
  info,
  label,
  href,
  note,
  hiddenNote,
}: {
  info: ReactNode;
  label: string;
  href: string;
  note: string;
  /** Set when the public page is a 404 (no visible media): the address stays plain text. */
  hiddenNote?: string;
}) {
  return (
    <div className="space-y-2 text-sm">
      <p>{info}</p>
      <p>{note}</p>
      <p className="text-xs">
        {label}{" "}
        {hiddenNote ? (
          <span className="break-all font-mono">
            {HOST}
            {href}
          </span>
        ) : (
          <Link
            href={href}
            target="_blank"
            rel="noopener"
            className="break-all font-mono underline underline-offset-2"
          >
            {HOST}
            {href}
          </Link>
        )}
      </p>
      {hiddenNote ? <p className="text-xs">{hiddenNote}</p> : null}
    </div>
  );
}
