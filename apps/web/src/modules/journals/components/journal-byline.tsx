import { Link } from "@/i18n/navigation";
import { JournalAvatar } from "./journal-avatar";

type JournalBylineProps = {
  name: string;
  profession?: string | null;
  avatar?: string | null;
  /** Profile link; the byline is plain text when omitted. */
  href?: string;
};

export function JournalByline({
  name,
  profession,
  avatar,
  href,
}: JournalBylineProps) {
  const professionLine = profession ? (
    <span className="truncate text-xs text-text-muted">{profession}</span>
  ) : null;

  return (
    <div className="flex min-w-0 items-center gap-3 text-left">
      {href ? (
        <Link
          href={href}
          className="group flex min-h-11 min-w-0 items-center gap-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em"
        >
          <JournalAvatar src={avatar} name={name} size="lg" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-sm font-medium text-text underline decoration-transparent decoration-1 underline-offset-4 transition-colors group-hover:decoration-border-em">
              {name}
            </span>
            {professionLine}
          </span>
        </Link>
      ) : (
        <div className="flex min-w-0 items-center gap-3">
          <JournalAvatar src={avatar} name={name} size="lg" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-sm font-medium text-text">
              {name}
            </span>
            {professionLine}
          </span>
        </div>
      )}
    </div>
  );
}
