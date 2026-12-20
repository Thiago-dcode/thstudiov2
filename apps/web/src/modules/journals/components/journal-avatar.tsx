import NextImage from "next/image";

const SIZES = {
  // Journal card byline.
  sm: {
    wrapper:
      "relative flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-fg-1 text-[10px] font-medium text-text-muted",
    sizes: "24px",
  },
  // Official journal entry byline.
  md: {
    wrapper:
      "relative flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-fg-1 text-xs font-medium text-text-muted",
    sizes: "28px",
  },
  // Journal detail byline.
  lg: {
    wrapper: "relative size-10 shrink-0 overflow-hidden rounded-full bg-fg",
    sizes: "40px",
  },
} as const;

type JournalAvatarProps = {
  src?: string | null;
  name: string;
  size: keyof typeof SIZES;
};

/** Round author avatar with an uppercased-initial fallback. Hook-free: also used by client components. */
export function JournalAvatar({ src, name, size }: JournalAvatarProps) {
  const { wrapper, sizes } = SIZES[size];
  const initial = (size === "sm" ? name || "?" : name).charAt(0).toUpperCase();

  return (
    <span className={wrapper}>
      {src ? (
        <NextImage
          src={src}
          alt=""
          fill
          sizes={sizes}
          className="object-cover"
        />
      ) : (
        <span
          aria-hidden="true"
          className={
            size === "lg"
              ? "flex size-full items-center justify-center text-xs text-text-muted"
              : undefined
          }
        >
          {initial}
        </span>
      )}
    </span>
  );
}
