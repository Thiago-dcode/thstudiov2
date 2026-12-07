import { getTranslations } from "next-intl/server";
import {
  type MetadataDemoCopy,
  MetadataDemoPanel,
  type MetadataVariation,
} from "./metadata-demo-panel";

/** Real categories from the categories seed; their names are translated in the messages. */
type CategoryKey =
  | "pet"
  | "dog"
  | "joyful"
  | "outdoor"
  | "naturalLight"
  | "closeUp"
  | "lowAngle"
  | "shallowDepth"
  | "animal"
  | "plant";

/**
 * The language-neutral half of each fake result: the SEO file name (one physical file, so one
 * name in every locale, ≤ 100 chars, lowercase and hyphenated, like the real one) and the
 * categories picked. Same order as `landing.firstMinutes.metadataDemo.variations` in the messages,
 * which hold the title (≤ 50), description (≤ 145, whole sentences) and alt text (≤ 125) written
 * to the AI service's SEO rules.
 */
const VARIATIONS: { filename: string; categories: CategoryKey[] }[] = [
  {
    filename: "happy-brindle-dog-pricked-ears-pet-portrait",
    categories: ["pet", "dog", "joyful", "outdoor", "shallowDepth"],
  },
  {
    filename: "low-angle-dog-portrait-green-garden",
    categories: ["pet", "dog", "lowAngle", "outdoor", "plant"],
  },
  {
    filename: "joyful-dog-portrait-natural-light",
    categories: ["pet", "dog", "joyful", "naturalLight", "closeUp"],
  },
  {
    filename: "brindle-dog-pink-tongue-pet-portrait",
    categories: ["pet", "dog", "closeUp", "plant", "shallowDepth"],
  },
  {
    filename: "three-dogs-sunny-outdoor-pet-photography",
    categories: ["pet", "dog", "animal", "outdoor", "naturalLight"],
  },
  {
    filename: "shallow-depth-of-field-dog-portrait",
    categories: ["pet", "dog", "shallowDepth", "closeUp", "plant"],
  },
  {
    filename: "happy-brindle-dog-close-up-portrait",
    categories: ["pet", "dog", "lowAngle", "closeUp", "joyful"],
  },
  {
    filename: "dog-portrait-sunlit-ears",
    categories: ["pet", "dog", "naturalLight", "joyful", "outdoor"],
  },
  {
    filename: "curious-smiling-dog-garden-pet-photography",
    categories: ["pet", "dog", "animal", "plant", "joyful"],
  },
  {
    filename: "playful-dog-portrait-green-trees",
    categories: ["pet", "dog", "outdoor", "naturalLight", "shallowDepth"],
  },
];

/**
 * Step 2's interactive stand-in for a screenshot: one photo and a button that "generates" its
 * metadata. Nothing is sent anywhere: each press waits a moment and shows the next of the fixed
 * results above.
 */
export async function MetadataDemo({ label }: { label: string }) {
  const t = await getTranslations("landing.firstMinutes");
  const text = t.raw("metadataDemo.variations") as Omit<
    MetadataVariation,
    "filename" | "categories"
  >[];
  const names = t.raw("metadataDemo.categories") as Record<CategoryKey, string>;

  const variations: MetadataVariation[] = VARIATIONS.map(
    (variation, index) => ({
      ...text[index],
      filename: `${variation.filename}.webp`,
      categories: variation.categories.map((key) => names[key]),
    }),
  );

  const copy: MetadataDemoCopy = {
    label,
    imageAlt: t("metadataDemo.imageAlt"),
    generate: t("metadataDemo.generate"),
    again: t("metadataDemo.again"),
    generating: t("metadataDemo.generating"),
    empty: t("metadataDemo.empty"),
    fields: t.raw("metadataDemo.fields") as MetadataDemoCopy["fields"],
  };

  return <MetadataDemoPanel copy={copy} variations={variations} />;
}
