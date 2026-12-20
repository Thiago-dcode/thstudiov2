import type { Collection } from "@repo/common-lib/types/collection";
import { cn } from "@repo/ui/lib/utils";
import Image from "next/image";
import { CardTitle } from "@/lib/components/card-text";

export type CollectionCardProps = {
  collection: Collection;
  isAtelier?: boolean;
  blockedLabel?: string;
  className?: string;
};

/** The up-to-three thumbnails a stacked cover shows, in position order. */
export const collectionCoverImages = (
  media: { position: number; thumbnail?: string | null }[],
): string[] =>
  media
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((m) => m.thumbnail)
    .filter((t): t is string => Boolean(t))
    .slice(0, 3);

const BlockedBadge = ({ label }: { label?: string }) => (
  <div className="absolute left-2 top-2 z-30 bg-black/70 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-white">
    {label}
  </div>
);

const CoverStack = ({ images, title }: { images: string[]; title: string }) => (
  <div className="absolute inset-0 flex items-center justify-center">
    {images.length === 0 ? (
      <div className="absolute h-[78%] w-[78%] overflow-hidden bg-fg-2 shadow-md transition-transform duration-200 group-hover:scale-105">
        <div className="h-full w-full" />
      </div>
    ) : (
      images
        .slice()
        .reverse()
        .map((image, revIdx) => {
          const i = images.length - 1 - revIdx;

          if (i === 0) {
            return (
              <div
                key={i}
                className="absolute z-10 h-[78%] w-[78%] overflow-hidden bg-fg-2 shadow-md transition-transform duration-200 group-hover:scale-105"
              >
                <Image
                  src={image}
                  alt={title || "Collection cover"}
                  fill
                  className="object-cover"
                  sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
                />
              </div>
            );
          }

          const rotation = i % 2 === 0 ? i * 3 : -(i * 3);
          const tx = i % 2 === 0 ? i * 2 : -(i * 2);
          const ty = i % 2 === 0 ? -(i * 2) : i * 2;

          return (
            <div
              key={i}
              className="absolute h-[78%] w-[78%] overflow-hidden bg-fg-2 shadow-sm"
              style={{
                transform: `rotate(${rotation}deg) translate(${tx}px, ${ty}px)`,
              }}
            >
              <Image
                src={image}
                alt=""
                fill
                className="object-cover"
                sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
              />
            </div>
          );
        })
    )}
  </div>
);

export const CollectionCard = ({
  collection,
  isAtelier,
  blockedLabel,
  className,
}: CollectionCardProps) => {
  const images = collectionCoverImages(collection.media);

  const title = collection.title;
  const isBlocked = Boolean(collection.blocked_at && isAtelier);

  return (
    <article
      className={cn(
        `group relative aspect-square cursor-pointer ${isBlocked ? "opacity-60" : ""}`,
        className,
      )}
    >
      {isBlocked ? <BlockedBadge label={blockedLabel} /> : null}
      <CoverStack images={images} title={title} />
      {title ? (
        <div className="pointer-events-none absolute inset-x-[12%] bottom-[12%] z-20 min-w-0">
          {/* Near-opaque surface: the title sits on top of arbitrary photos, and at /30 black text on a
              dark cover (light theme) was unreadable. Keeps full-contrast text on hover too. */}
          <CardTitle className="pointer-events-auto w-full min-w-0 bg-fg/90 px-2 py-1 shadow-md backdrop-blur-sm group-hover:text-text">
            {title}
          </CardTitle>
        </div>
      ) : null}
    </article>
  );
};

type CollectionCoverStackProps = {
  images: string[];
  title: string;
  isBlocked?: boolean;
  blockedLabel?: string;
  className?: string;
};

/** The stacked cover from its images (no title overlay). */
export const CollectionCoverStack = ({
  images,
  title,
  isBlocked,
  blockedLabel,
  className,
}: CollectionCoverStackProps) => (
  <div
    className={cn(
      "group relative aspect-square",
      isBlocked && "opacity-60",
      className,
    )}
  >
    {isBlocked ? <BlockedBadge label={blockedLabel} /> : null}
    <CoverStack images={images} title={title} />
  </div>
);

export type CollectionCoverProps = {
  collection: Collection;
  isBlocked?: boolean;
  blockedLabel?: string;
  className?: string;
};

/** The stacked cover alone (no title overlay), for a card that shows the title itself. */
export const CollectionCover = ({
  collection,
  isBlocked,
  blockedLabel,
  className,
}: CollectionCoverProps) => (
  <CollectionCoverStack
    images={collectionCoverImages(collection.media)}
    title={collection.title}
    isBlocked={isBlocked}
    blockedLabel={blockedLabel}
    className={className}
  />
);
