"use client";

import { type MouseEvent, type ReactNode, useState } from "react";
import { useRouter } from "@/i18n/navigation";
import type { SwitchBlocker } from "./card-editing-state";
import { EntrySwitchWarningDialog } from "./entry-switch-warning-dialog";

type Props = {
  blocker: SwitchBlocker | null;
  /** The editor path of the wrapped card's entry. */
  editHref: string;
  /** The editor path of another entry, for "go to" the one that is saving or unsaved. */
  editHrefFor: (slug: string) => string;
  children: ReactNode;
};

/**
 * Opening ANOTHER entry while one is saving or has unsaved changes warns first (opening replaces
 * the editor's draft). Capture phase, so it runs before the editor links (cover, title, Edit)
 * navigate, and the shared card stays hook-free.
 */
export function EntrySwitchGuard({
  blocker,
  editHref,
  editHrefFor,
  children,
}: Props) {
  const router = useRouter();
  const [warning, setWarning] = useState<SwitchBlocker | null>(null);

  const onClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (!blocker) return;
    const link = (event.target as HTMLElement).closest("a");
    if (!link?.getAttribute("href")?.endsWith(editHref)) return;
    event.preventDefault();
    event.stopPropagation();
    setWarning(blocker);
  };

  return (
    <div className="contents" onClickCapture={onClickCapture}>
      {children}
      <EntrySwitchWarningDialog
        blocker={warning}
        onClose={() => setWarning(null)}
        onGoToOther={() => {
          const target = warning;
          setWarning(null);
          if (target) router.push(editHrefFor(target.slug));
        }}
        onOpenThis={() => {
          setWarning(null);
          router.push(editHref);
        }}
      />
    </div>
  );
}
