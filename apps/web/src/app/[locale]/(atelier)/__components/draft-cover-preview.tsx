"use client";

import { cn } from "@repo/ui/lib/utils";
import NextImage from "next/image";
import { type ReactNode, useEffect, useState } from "react";

/** An object URL for a picked file, revoked when the file changes or the card unmounts. */
export function useDraftObjectUrl(file: File | null | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return url;
}

type Props = {
  /** A newly picked cover file. */
  file: File | null | undefined;
  /** The author removed the saved cover: show the placeholder. */
  removed?: boolean;
  alt: string;
  /** Shown when the cover was removed. Position it to fill the frame (`absolute inset-0`). */
  placeholder: ReactNode;
  frameClassName?: string;
  sizes: string;
  /** Rendered when the draft has no cover change of its own (the saved cover). */
  fallback?: ReactNode;
};

/** The draft's cover for the card being edited. */
export function DraftCoverPreview({
  file,
  removed = false,
  alt,
  placeholder,
  frameClassName,
  sizes,
  fallback = null,
}: Props) {
  const url = useDraftObjectUrl(file);
  if (!url && !removed) return fallback;
  return (
    <div className={cn("relative overflow-hidden", frameClassName)}>
      {url ? (
        <NextImage
          src={url}
          alt={alt}
          fill
          unoptimized
          sizes={sizes}
          className="object-cover"
        />
      ) : (
        placeholder
      )}
    </div>
  );
}
