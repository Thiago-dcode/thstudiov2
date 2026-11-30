import { cn } from "@repo/ui/lib/utils";
import { Mail } from "lucide-react";
import type { ComponentProps } from "react";

type Props = ComponentProps<"button"> & {
  /** Already translated by the caller. */
  label: string;
};

/**
 * The quiet "get in touch" button an artist page passes into `ArtistContactDialog`: a small
 * uppercase label with a mail icon. Presentational and hook-free, so a Server Component can render
 * it; the rest props reach the `<button>` so `DialogTrigger asChild` can merge `onClick` and `ref`.
 */
export function ArtistContactTrigger({ label, className, ...props }: Props) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "group inline-flex min-h-11 items-center gap-3 text-xs uppercase tracking-[0.24em] text-text-muted transition-colors duration-300 hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em",
        className,
      )}
    >
      <Mail
        aria-hidden="true"
        className="size-4 transition-transform duration-300 group-hover:-translate-y-px"
      />
      <span>{label}</span>
    </button>
  );
}
