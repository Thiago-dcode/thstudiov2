/**
 * Pure-logic contract behind the web ACs of portfolio-rich-description. `apps/web` has no test
 * runner, so the helpers it composes (RichText = sanitizeRichText, cards/meta/JSON-LD/alert =
 * htmlToText, dirty check = toRichTextHtml equality) are exercised here with the exact same calls
 * the web code makes.
 */
import { PORTFOLIO_DESCRIPTION_ALLOWED_TAGS } from "../../constants/rich-text";
import { htmlToText, toRichTextHtml } from "../rich-text";
import { sanitizeRichText } from "../sanitize-html";

const TAGS = PORTFOLIO_DESCRIPTION_ALLOWED_TAGS;
// What RichText renders into the page.
const render = (stored: string | null | undefined) => sanitizeRichText(stored, TAGS);

describe("RichText render pipeline (AC-12, AC-13)", () => {
  it("AC-12: keeps bold and lists from the stored HTML", () => {
    const stored = "<p><strong>Bold</strong> text</p><ul><li><p>one</p></li></ul>";
    expect(render(stored)).toBe(stored);
  });

  it("AC-12: a malicious row written straight to the DB renders inert", () => {
    const html = render('<p onclick="x">a<script>alert(1)</script></p><img src=x onerror=alert(1)>');
    expect(html).toBe("<p>a</p>");
    expect(html).not.toMatch(/<script|on\w+=|style=|<img/i);
  });

  it("AC-12: style/class/href never survive on allowed tags", () => {
    const html = render('<p style="color:red" class="c"><strong style="x:y">b</strong> <a href="javascript:x">l</a></p>');
    expect(html).toBe("<p><strong>b</strong> l</p>");
  });

  it("AC-13: legacy plain text becomes two paragraphs", () => {
    expect(render("First para\n\nSecond para")).toBe("<p>First para</p><p>Second para</p>");
  });

  it("AC-13: HTML-like characters in legacy text show literally (escaped once)", () => {
    expect(render("a < b & c")).toBe("<p>a &lt; b &amp; c</p>");
    // The browser decodes this to the literal text `a < b & c`.
    expect(render("<b>x</b> & more")).toBe("<p>&lt;b&gt;x&lt;/b&gt; &amp; more</p>");
  });

  it("renders nothing for empty values (RichText returns null)", () => {
    for (const v of [null, undefined, "", "   ", "<p></p>", "<p><script>x</script></p>"]) expect(render(v)).toBe("");
  });
});

describe("plain-text consumers (AC-15)", () => {
  const AC12 = "<p><strong>Bold</strong> text</p><ul><li><p>one</p></li></ul>";

  it("card / atelier preview / meta / JSON-LD read `Bold text one`", () => {
    expect(htmlToText(AC12, TAGS)).toBe("Bold text one");
  });

  it("contains no tags or leftover entities for stored HTML", () => {
    const text = htmlToText("<p>Tom &amp; Jerry&#39;s <em>show</em></p><p>line<br />two</p>", TAGS);
    expect(text).toBe("Tom & Jerry's show line two");
    expect(text).not.toMatch(/<|&amp;|&#39;/);
  });

  it("legacy rows keep their text (no tags added)", () => {
    expect(htmlToText("First para\n\nSecond para", TAGS)).toBe("First para Second para");
  });

  it("empty-ish values yield '' so cards and the alert's unsaved-work check ignore them", () => {
    for (const v of [null, undefined, "", "<p></p>", "<p><br /></p>"]) expect(htmlToText(v, TAGS)).toBe("");
  });

  it("alert-portfolio hasUnsavedWork: an empty editor does not count as work, text does", () => {
    expect(Boolean(htmlToText("", TAGS))).toBe(false);
    expect(Boolean(htmlToText("<p></p>", TAGS))).toBe(false);
    expect(Boolean(htmlToText("<p>x</p>", TAGS))).toBe(true);
  });

  it("a malicious stored row never yields markup in meta/JSON-LD text of tag-based payloads", () => {
    const text = htmlToText('<p onclick="x">a<script>alert(1)</script></p><img src=x onerror=alert(1)>', TAGS);
    expect(text).toBe("a");
  });
});

describe("dirty-check normalisation (AC-21)", () => {
  // Mirrors create-update-portfolio.provider.tsx hasFormChanged.
  const changed = (input: string | null | undefined, current: string | null | undefined) =>
    toRichTextHtml(input, TAGS) !== toRichTextHtml(current, TAGS);

  it("untouched legacy plain text is not a change (input vs stored are the same raw value)", () => {
    expect(changed("Line one\nLine two", "Line one\nLine two")).toBe(false);
  });

  it("legacy text vs its editor-normalised HTML is not a change", () => {
    expect(changed("Line one\nLine two\n\nNext", "<p>Line one<br>Line two</p><p>Next</p>")).toBe(false);
  });

  it("null/undefined/'' stored vs '' in the field is not a change", () => {
    expect(changed("", null)).toBe(false);
    expect(changed("", undefined)).toBe(false);
    expect(changed("   ", "")).toBe(false);
  });

  it("untouched HTML is not a change; edited HTML is", () => {
    const stored = "<p><strong>Bold</strong></p>";
    expect(changed(stored, stored)).toBe(false);
    expect(changed("<p><strong>Bolder</strong></p>", stored)).toBe(true);
  });

  it("editing a legacy row is a change", () => {
    expect(changed("<p>Line one!</p>", "Line one")).toBe(true);
  });

  it("known limitation: tiptap's `<br>` vs stored `<br />` differ textually (only after a user edit)", () => {
    // The editor only emits on user edits, so this cannot flag an untouched form; it can flag
    // type-then-revert as dirty, which the plan accepts.
    expect(changed("<p>a<br>b</p>", "<p>a<br />b</p>")).toBe(true);
  });
});
