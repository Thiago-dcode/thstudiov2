import { buildMediaItem } from "../hero/random-grid";

export type PortfolioDemoPhoto = {
  id: string;
  url: string;
  /** Width / height. */
  ratio: number;
  /** Nearest stored aspect ratio, for the real gallery grid in step 4. */
  aspectRatio: "2:3" | "3:2";
};

/**
 * The photos steps 3 and 4 share: step 3 arranges them, step 4 shows them published. 12 mixed
 * shapes (6 portrait, 6 landscape), enough for masonry to build a few rows and even rows of 3 or 4 elsewhere. The hero's CDN
 * photos; ratios are approximate.
 */
export const PORTFOLIO_DEMO_PHOTOS: PortfolioDemoPhoto[] = (
  [
    ["LANDSCAPE", 4],
    ["PORTRAIT", 2],
    ["LANDSCAPE", 7],
    ["PORTRAIT", 5],
    ["PORTRAIT", 9],
    ["LANDSCAPE", 11],
    ["PORTRAIT", 12],
    ["LANDSCAPE", 15],
    ["PORTRAIT", 1],
    ["LANDSCAPE", 2],
    ["LANDSCAPE", 6],
    ["PORTRAIT", 8],
  ] as const
).map(([shape, index]) => {
  const portrait = shape === "PORTRAIT";
  return {
    id: `${shape.toLowerCase()}-${index}`,
    url: buildMediaItem(shape, index).url,
    ratio: portrait ? 2 / 3 : 3 / 2,
    aspectRatio: portrait ? "2:3" : "3:2",
  };
});
