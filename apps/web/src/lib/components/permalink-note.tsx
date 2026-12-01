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
}: {
  info: ReactNode;
  label: string;
  href: string;
  note: string;
}) {
  return (
    <div className="space-y-2 text-sm">
      <p>{info}</p>
      <p>{note}</p>
      <p className="text-xs">
        {label}{" "}
        <Link
          href={href}
          target="_blank"
          rel="noopener"
          className="break-all font-mono underline underline-offset-2"
        >
          {HOST}
          {href}
        </Link>
      </p>
    </div>
  );
}
