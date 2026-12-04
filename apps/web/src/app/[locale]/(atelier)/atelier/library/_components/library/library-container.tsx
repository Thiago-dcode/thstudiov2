import type { ReactNode } from "react";

/** Stacks the library sections: folders on top, media below. */
export function LibraryContainer({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-10">{children}</div>;
}
