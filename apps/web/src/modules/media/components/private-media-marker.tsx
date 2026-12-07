import { cn } from "@repo/ui/lib/utils";
import { EyeOff } from "lucide-react";

/** `is_active` is only known when the record carries it; absent reads as public. */
export function isPrivateMedia(media: object): boolean {
  return "is_active" in media && media.is_active === false;
}

/**
 * A quiet "Private" marker for a media that is not public (`is_active = false`): a short visible
 * label, with the full hint as a tooltip and for screen readers.
 */
export function PrivateMediaMarker({
  label,
  hint,
  className,
}: {
  label: string;
  hint: string;
  className?: string;
}) {
  return (
    <span
      title={hint}
      className={cn(
        "inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium leading-none tracking-wide",
        className,
      )}
    >
      <EyeOff aria-hidden="true" className="size-3 shrink-0" />
      <span aria-hidden="true">{label}</span>
      <span className="sr-only">{hint}</span>
    </span>
  );
}
