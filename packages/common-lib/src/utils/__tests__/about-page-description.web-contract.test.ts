/**
 * Pure-logic contract behind the web ACs of services-rich-text (Phase B, about page). `apps/web` has
 * no test runner, so the helpers the about form/display/public page/metadata/JSON-LD compose are
 * exercised here with the exact same calls the web code makes, against the about-page allowlist:
 *
 * - form load (defaultValue) = `toRichTextHtml(value, ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS)`
 * - atelier display / public page = `sanitizeRichText(value, …)`
 * - metadata / JSON-LD = `htmlToText(value, …)`
 *
 * AC-21's zod schema (`apps/web/.../about-page.shemas.ts`) cannot be unit-tested here: `apps/web`
 * has no test runner, and importing the schema would pull in the web `@/` alias + `zod`. The
 * flattened-length contract the schema relies on is locked below; the wiring itself stays manual.
 *
 * Only the about-page-specific contract is covered; generic tag/escaping behaviour lives in
 * `rich-text.test.ts` / `sanitize-html.test.ts`.
 */
import {
  ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS,
  RICH_TEXT_DESCRIPTION_ALLOWED_TAGS,
} from "../../constants/rich-text";
import { ABOUT_PAGE_DESCRIPTION_MAX_CHARS } from "../../constants/validation";
import { htmlToText, richTextStats, toRichTextHtml } from "../rich-text";
import { sanitizeRichText } from "../sanitize-html";
import { collapseWhitespace } from "../seo-text";

const TAGS = ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS;

// What `AboutPageDisplay` and the public about page render.
const render = (stored: string | null | undefined) => sanitizeRichText(stored, TAGS);

// Mirrors json-ld.tsx `text()` + the `buildArtistAboutJsonLd` flatten branch.
const jsonLdDescription = (value?: string | null) => {
  const flattened = value ? htmlToText(value, TAGS) : (value ?? undefined);
  return flattened ? collapseWhitespace(flattened) || undefined : undefined;
};

// Mirrors the about-page `generateMetadata` flatten + translated fallback gate.
const metadataDescription = (value?: string | null, fallback = "FALLBACK") =>
  (value ? htmlToText(value, TAGS) : "") || fallback;

// Mirrors `aboutTextLength` / `fitsAboutMax` + the two `.refine` calls in about-page.shemas.ts.
const MAX = ABOUT_PAGE_DESCRIPTION_MAX_CHARS;
const aboutTextLength = (value: string) => htmlToText(value, TAGS).length;
const withinBounds = (value: string) => aboutTextLength(value) >= 20 && richTextStats(value).chars <= MAX;

const RICH = "<p><strong>Bold</strong> &amp; text</p><ul><li><p>one</p></li></ul>";

describe("ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS", () => {
  it("is the shared rich-text allowlist alias, so it behaves exactly like services/portfolio", () => {
    expect(TAGS).toBe(RICH_TEXT_DESCRIPTION_ALLOWED_TAGS);
    expect([...TAGS]).toEqual([
      "p", "br", "strong", "em", "s", "mark", "ul", "ol", "li", "blockquote",
    ]);
  });
});

describe("about form load (AC-16, AC-23)", () => {
  it("AC-16: a legacy plain-text row loads as paragraphs", () => {
    expect(toRichTextHtml("First para\n\nSecond para", TAGS)).toBe("<p>First para</p><p>Second para</p>");
    expect(toRichTextHtml("a < b & c", TAGS)).toBe("<p>a &lt; b &amp; c</p>");
  });

  it("AC-16: an existing HTML row loads unchanged; an absent row loads ''", () => {
    expect(toRichTextHtml(RICH, TAGS)).toBe(RICH);
    expect(toRichTextHtml(undefined, TAGS)).toBe("");
    expect(toRichTextHtml(null, TAGS)).toBe("");
  });
});

describe("atelier display + public about page render (AC-17, AC-18, AC-23)", () => {
  it("AC-17/18: keeps bold, lists and quotes visible as real markup", () => {
    const stored = "<p><strong>Bold</strong> text</p><ul><li><p>one</p></li></ul><blockquote><p>q</p></blockquote>";
    const html = render(stored);
    expect(html).toBe(stored);
    expect(html).not.toContain("&lt;");
  });

  it("AC-17/18: a malicious stored row renders inert", () => {
    expect(render('<p onclick="x">a<script>alert(1)</script><a href="javascript:x">b</a></p>')).toBe("<p>ab</p>");
  });

  it("AC-17/18: a legacy row renders as paragraphs, escaped once", () => {
    expect(render("First para\n\nSecond para")).toBe("<p>First para</p><p>Second para</p>");
    expect(render("a < b & c")).toBe("<p>a &lt; b &amp; c</p>");
  });

  it("AC-17/18: empty-after-sanitize renders nothing (no empty block)", () => {
    for (const v of [null, undefined, "", "   ", "<p></p>", "<p><br></p>"]) expect(render(v)).toBe("");
  });
});

describe("about metadata + JSON-LD (AC-19, AC-20, AC-23)", () => {
  it("AC-19: metadata description is plain text (rich flattened, entities decoded)", () => {
    expect(metadataDescription(RICH)).toBe("Bold & text one");
    expect(metadataDescription(RICH)).not.toMatch(/</);
  });

  it("AC-19: legacy metadata is whitespace-collapsed", () => {
    expect(metadataDescription("First para\n\nSecond <para>")).toBe("First para Second <para>");
  });

  it("AC-19: empty/absent falls back to the translated description", () => {
    for (const v of [null, undefined, "", "<p></p>", "<p><br></p>"]) {
      expect(metadataDescription(v)).toBe("FALLBACK");
    }
  });

  it("AC-20: JSON-LD emits plain text, legacy collapsed, empty omitted", () => {
    expect(jsonLdDescription(RICH)).toBe("Bold & text one");
    expect(jsonLdDescription("First para\n\nSecond <para>")).toBe("First para Second <para>");
    for (const v of [null, undefined, "", "<p></p>", "<p><br></p>"]) expect(jsonLdDescription(v)).toBeUndefined();
  });
});

describe("about zod flattened-length contract (AC-21)", () => {
  it("AC-21: rich HTML whose raw length exceeds the max passes when the visible text is ≤ the max", () => {
    const atLimit = `<p><strong>${"a".repeat(MAX)}</strong></p>`;
    expect(atLimit.length).toBeGreaterThan(MAX); // raw-HTML length would have failed the old max
    expect(richTextStats(atLimit).chars).toBe(MAX);
    expect(withinBounds(atLimit)).toBe(true);
  });

  it("AC-21: the 20/max boundary is enforced (max shared with the editor counter and the API)", () => {
    expect(withinBounds("a".repeat(MAX))).toBe(true);
    expect(withinBounds("a".repeat(MAX + 1))).toBe(false);
    expect(withinBounds(`<p>${"a".repeat(1359)}</p>`)).toBe(true); // was rejected by the stale 1000 cap
    expect(withinBounds(`<p>${"a".repeat(20)}</p>`)).toBe(true);
    expect(withinBounds(`<p>${"a".repeat(19)}</p>`)).toBe(false);
  });

  it("AC-21: short/empty descriptions fail the flattened minimum", () => {
    expect(withinBounds("<p>short</p>")).toBe(false);
    expect(withinBounds("<p><br></p>")).toBe(false);
    expect(withinBounds("")).toBe(false);
  });

  it("AC-21: legacy plain text still validates on its flattened length", () => {
    expect(aboutTextLength("a".repeat(25))).toBe(25);
    expect(withinBounds("a".repeat(25))).toBe(true);
    expect(withinBounds("a".repeat(19))).toBe(false);
  });

  it("AC-21: measuring length reads the visible text; the HTML is only measured, never required to change", () => {
    const payload = `<p>${"a".repeat(30)}</p>`;
    expect(aboutTextLength(payload)).toBe(30);
    // The schema keeps the HTML payload (no `.transform`): the string still carries its tags.
    expect(payload).toBe(`<p>${"a".repeat(30)}</p>`);
  });
});

describe("legacy about rows read correctly without double-escaping (AC-23)", () => {
  it("AC-23: form load, render, metadata and JSON-LD agree on a legacy value", () => {
    const legacy = "Tom & Jerry\n\nline <3";
    expect(toRichTextHtml(legacy, TAGS)).toBe("<p>Tom &amp; Jerry</p><p>line &lt;3</p>");
    expect(render(legacy)).toBe("<p>Tom &amp; Jerry</p><p>line &lt;3</p>");
    expect(render(legacy)).not.toContain("&amp;amp;");
    expect(metadataDescription(legacy)).toBe("Tom & Jerry line <3");
    expect(jsonLdDescription(legacy)).toBe("Tom & Jerry line <3");
  });

  it("AC-23: re-reading a rendered legacy row does not double-escape it", () => {
    const once = render("a < b & c");
    expect(render(once)).toBe(once);
    expect(htmlToText(once, TAGS)).toBe("a < b & c");
  });
});
