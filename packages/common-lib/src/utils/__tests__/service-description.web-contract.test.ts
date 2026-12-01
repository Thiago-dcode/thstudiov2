/**
 * Pure-logic contract behind the web ACs of services-rich-text (Phase A). `apps/web` has no test
 * runner, so the helpers its service page/cards/JSON-LD/provider compose are exercised here with the
 * exact same calls the web code makes, against the service allowlist:
 *
 * - RichText / public page = `sanitizeRichText(value, SERVICE_DESCRIPTION_ALLOWED_TAGS)`
 * - cards / JSON-LD       = `htmlToText(value, SERVICE_DESCRIPTION_ALLOWED_TAGS)`
 * - dirty check           = `isSameRichText(input, current, …)` (toRichTextHtml + <br /> ≡ <br>)
 *
 * Only the service-specific contract is covered here; the generic tag/escaping behaviour lives in
 * `rich-text.test.ts` / `sanitize-html.test.ts`.
 */
import {
  RICH_TEXT_DESCRIPTION_ALLOWED_TAGS,
  SERVICE_DESCRIPTION_ALLOWED_TAGS,
} from "../../constants/rich-text";
import { htmlToText, isSameRichText, toRichTextHtml } from "../rich-text";
import { sanitizeRichText } from "../sanitize-html";
import { collapseWhitespace } from "../seo-text";

const TAGS = SERVICE_DESCRIPTION_ALLOWED_TAGS;

// What the server-only `RichText` renders (`services/[slug]/page.tsx`).
const render = (stored: string | null | undefined) => sanitizeRichText(stored, TAGS);

// Mirrors json-ld.tsx `text()` + the `buildServiceJsonLd` flatten branch.
const jsonLdDescription = (value?: string | null) => {
  const flattened = value ? htmlToText(value, TAGS) : (value ?? undefined);
  return flattened ? collapseWhitespace(flattened) || undefined : undefined;
};

// Mirrors create-update-service.provider.tsx `hasFormChanged`.
const changed = (input: string | null | undefined, current: string | null | undefined) =>
  !isSameRichText(input, current, TAGS);

const RICH = "<p><strong>Bold</strong> &amp; text</p><ul><li><p>one</p></li></ul>";

describe("SERVICE_DESCRIPTION_ALLOWED_TAGS (AC-11)", () => {
  it("is the shared rich-text allowlist alias, so every field behaves identically", () => {
    expect(TAGS).toBe(RICH_TEXT_DESCRIPTION_ALLOWED_TAGS);
    expect([...TAGS]).toEqual([
      "p", "br", "strong", "em", "s", "mark", "ul", "ol", "li", "blockquote",
    ]);
  });
});

describe("public service page render (AC-7, AC-12)", () => {
  it("AC-7: keeps bold, lists and quotes visible as real markup (no raw tags)", () => {
    const stored = "<p><strong>Bold</strong> text</p><ul><li><p>one</p></li></ul><blockquote><p>q</p></blockquote>";
    const html = render(stored);
    expect(html).toBe(stored);
    expect(html).toContain("<strong>");
    expect(html).toContain("<ul>");
    expect(html).toContain("<blockquote>");
    expect(html).not.toContain("&lt;p&gt;");
  });

  it("AC-7: a malicious stored row is inert (scripts, events, links, images gone)", () => {
    const html = render('<p onclick="x">a<script>alert(1)</script><a href="javascript:x">b</a></p><img src=x onerror=alert(1)>');
    expect(html).toBe("<p>ab</p>");
    expect(html).not.toMatch(/<script|on\w+=|<a[\s>]|href=|<img/i);
  });

  it("AC-7: sanitized-empty rows render nothing, so the block and its spacing disappear", () => {
    for (const v of [null, undefined, "", "   ", "<p></p>", "<p><br></p>"]) expect(render(v)).toBe("");
  });

  it("AC-12: a legacy plain-text row renders as paragraphs, escaped exactly once", () => {
    expect(render("First para\n\nSecond para")).toBe("<p>First para</p><p>Second para</p>");
    expect(render("a < b & c")).toBe("<p>a &lt; b &amp; c</p>");
  });
});

describe("service cards + user-services section (AC-8, AC-12)", () => {
  it("AC-8: flattens rich HTML to text with no tags or entities", () => {
    expect(htmlToText(RICH, TAGS)).toBe("Bold & text one");
    const text = htmlToText("<p>Tom &amp; Jerry's <em>show</em></p><p>line<br />two</p>", TAGS);
    expect(text).toBe("Tom & Jerry's show line two");
    expect(text).not.toMatch(/<|&amp;|&#39;/);
  });

  it("AC-8: legacy plain text collapses to one line", () => {
    expect(htmlToText("First para\n\nSecond para", TAGS)).toBe("First para Second para");
  });

  it("AC-8: empty-after-flatten is '' so the card hides the description line", () => {
    for (const v of [null, undefined, "", "<p></p>", "<p><br></p>"]) {
      expect(htmlToText(v, TAGS)).toBe("");
      expect(Boolean(htmlToText(v, TAGS))).toBe(false);
    }
  });
});

describe("buildServiceJsonLd description (AC-9, AC-12)", () => {
  it("AC-9: emits the rich description as plain text, never markup", () => {
    expect(jsonLdDescription(RICH)).toBe("Bold & text one");
    expect(jsonLdDescription(RICH)).not.toMatch(/</);
  });

  it("AC-9: legacy rows are whitespace-collapsed", () => {
    expect(jsonLdDescription("First para\n\nSecond <para>")).toBe("First para Second <para>");
  });

  it("AC-9: an empty/empty-after-sanitize description is omitted (undefined)", () => {
    for (const v of [null, undefined, "", "<p></p>", "<p><br></p>"]) expect(jsonLdDescription(v)).toBeUndefined();
  });
});

describe("service provider dirty checks (AC-10, AC-12)", () => {
  it("AC-10: an untouched legacy row is not a change", () => {
    expect(changed("Line one\nLine two", "Line one\nLine two")).toBe(false);
  });

  it("AC-10: the editor-normalised legacy HTML equals the untouched legacy value", () => {
    expect(changed("Line one\nLine two\n\nNext", "<p>Line one<br>Line two</p><p>Next</p>")).toBe(false);
  });

  it("AC-10: an untouched HTML row is not a change; an edit is", () => {
    const stored = "<p><strong>Bold</strong></p>";
    expect(changed(stored, stored)).toBe(false);
    expect(changed("<p><strong>Bolder</strong></p>", stored)).toBe(true);
  });

  it("AC-10: stored <br /> vs editor <br> with identical text is not a change", () => {
    expect(changed("<p>a<br>b</p>", "<p>a<br />b</p>")).toBe(false);
    expect(changed("<p>a<br>b</p>", "<p>a<br/>b</p>")).toBe(false);
  });

  it("AC-10: ''/null/undefined stored vs an empty field is not a change", () => {
    expect(changed("", null)).toBe(false);
    expect(changed("", undefined)).toBe(false);
    expect(changed("   ", "")).toBe(false);
  });

  it("AC-10: hasUnsavedWork treats flattened text as content, an empty editor as none", () => {
    expect(Boolean(htmlToText("", TAGS))).toBe(false);
    expect(Boolean(htmlToText("<p></p>", TAGS))).toBe(false);
    expect(Boolean(htmlToText("<p><br></p>", TAGS))).toBe(false);
    expect(Boolean(htmlToText("<p>x</p>", TAGS))).toBe(true);
  });
});

describe("legacy rows read correctly without double-escaping (AC-12)", () => {
  it("AC-12: form load, render and flatten all agree on a legacy value", () => {
    const legacy = "Tom & Jerry\n\nline <3";
    // Form load (toRichTextHtml) turns legacy into escaped paragraphs.
    expect(toRichTextHtml(legacy, TAGS)).toBe("<p>Tom &amp; Jerry</p><p>line &lt;3</p>");
    // Public render keeps the same escaped paragraphs (never a second `&amp;amp;`).
    expect(render(legacy)).toBe("<p>Tom &amp; Jerry</p><p>line &lt;3</p>");
    expect(render(legacy)).not.toContain("&amp;amp;");
    // Cards / JSON-LD flatten straight to plain text.
    expect(htmlToText(legacy, TAGS)).toBe("Tom & Jerry line <3");
  });

  it("AC-12: re-reading a rendered legacy row does not double-escape it", () => {
    const once = render("a < b & c");
    expect(render(once)).toBe(once);
    expect(htmlToText(once, TAGS)).toBe("a < b & c");
  });
});
