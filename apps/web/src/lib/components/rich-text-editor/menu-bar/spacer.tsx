import type { CSSProperties, HTMLAttributes } from "react";

export type SpacerOrientation = "horizontal" | "vertical";

export interface SpacerProps extends HTMLAttributes<HTMLDivElement> {
  orientation?: SpacerOrientation;
  size?: string | number;
}

/**
 * Flexible layout spacer for the rich-text editor toolbar.
 *
 * A horizontal spacer without `size` fills the available space in a flex row.
 * Pass `size` (CSS length or number) for a fixed width, or combine it with
 * `orientation="vertical"` for a fixed height.
 */
export const Spacer = ({
  orientation = "horizontal",
  size,
  style,
  ...props
}: SpacerProps) => {
  const computedStyle: CSSProperties = {
    ...style,
    ...(orientation === "horizontal" && size === undefined && { flex: 1 }),
    ...(size !== undefined && {
      width: orientation === "vertical" ? "1px" : size,
      height: orientation === "horizontal" ? "1px" : size,
    }),
  };

  return <div aria-hidden="true" {...props} style={computedStyle} />;
};
