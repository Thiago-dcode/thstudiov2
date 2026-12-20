"use client";

import { useEffect, useState } from "react";

/**
 * Text announced by screen readers when it appears. A `role="status"` region that is inserted
 * already filled is often skipped, so the live region mounts empty and receives the text on the
 * next frame; the visible copy is hidden from assistive tech to avoid a double read.
 */
export function LiveStatusText({ text }: { text: string }) {
  const [announced, setAnnounced] = useState("");
  useEffect(() => {
    const frame = requestAnimationFrame(() => setAnnounced(text));
    return () => cancelAnimationFrame(frame);
  }, [text]);
  return (
    <>
      <span aria-hidden="true">{text}</span>
      <span role="status" className="sr-only">
        {announced}
      </span>
    </>
  );
}
