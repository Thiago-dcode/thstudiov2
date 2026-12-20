import { PORTFOLIO_DESCRIPTION_ALLOWED_TAGS } from "../../constants/rich-text";
import { htmlToText, isRichTextHtml, plainTextToHtml, toRichTextHtml } from "../rich-text";
import { sanitizeRichText } from "../sanitize-html";

const TAGS = PORTFOLIO_DESCRIPTION_ALLOWED_TAGS;

describe("isRichTextHtml (derived from the allowlist)", () => {
  it.each([
    "<p>x</p>",
    "  <ul><li>a</li></ul>",
    "<OL>\n<li>a</li></OL>",
    '<p class="x">y</p>',
    "<blockquote><p>q</p></blockquote>",
    "<BLOCKQUOTE>q</BLOCKQUOTE>",
    "text then <strong>bold</strong>",
    "a<br/>b",
    "a<br />b",
    "<mark>h</mark>",
  ])("true for %p", (value) => {
    expect(isRichTextHtml(value, TAGS)).toBe(true);
  });

  it.each(["plain text", "I <3 this", "a < b & c", "Tom & Jerry", "<pre>x</pre>", "<b>x</b>", "<pa>", "<strongest>", ""])(
    "false for %p",
    (value) => {
      expect(isRichTextHtml(value, TAGS)).toBe(false);
    },
  );

  it("follows whatever allowlist is passed: adding a tag needs no other change", () => {
    expect(isRichTextHtml("<h2>T</h2>", TAGS)).toBe(false);
    expect(isRichTextHtml("<h2>T</h2>", [...TAGS, "h2"])).toBe(true);
    expect(isRichTextHtml("<p>x</p>", [])).toBe(false);
  });

  it("escapes tag names, so a name is never read as a regex", () => {
    expect(isRichTextHtml("<p>x</p>", ["p.*"])).toBe(false);
    expect(isRichTextHtml("<a+b>x", ["a+b"])).toBe(true);
  });
});

describe("plainTextToHtml (AC-5)", () => {
  it("splits paragraphs on blank lines and breaks on single newlines", () => {
    expect(plainTextToHtml("a\nb\n\nc")).toBe("<p>a<br>b</p><p>c</p>");
  });

  it("handles \\r\\n", () => {
    expect(plainTextToHtml("a\r\nb\r\n\r\nc")).toBe("<p>a<br>b</p><p>c</p>");
  });

  it("escapes markup and quotes", () => {
    expect(plainTextToHtml("<b>x</b>")).toBe("<p>&lt;b&gt;x&lt;/b&gt;</p>");
    expect(plainTextToHtml(`Tom & "Jerry's"`)).toBe("<p>Tom &amp; &quot;Jerry&#39;s&quot;</p>");
  });

  it("drops empty blocks and returns '' for whitespace-only input", () => {
    expect(plainTextToHtml("   \n \n\t")).toBe("");
    expect(plainTextToHtml("a\n\n\n\n  \n\nb")).toBe("<p>a</p><p>b</p>");
  });
});

describe("toRichTextHtml", () => {
  it("returns '' for empty input", () => {
    expect(toRichTextHtml("", TAGS)).toBe("");
    expect(toRichTextHtml("  ", TAGS)).toBe("");
    expect(toRichTextHtml(null, TAGS)).toBe("");
    expect(toRichTextHtml(undefined, TAGS)).toBe("");
  });

  it("keeps HTML as is and converts legacy text", () => {
    expect(toRichTextHtml("<p><strong>a</strong></p>", TAGS)).toBe("<p><strong>a</strong></p>");
    expect(toRichTextHtml("First para\n\nSecond para", TAGS)).toBe("<p>First para</p><p>Second para</p>");
  });

  // Regression (Addendum 4): a description opening with a quote was escaped into `<p>&lt;blockquote&gt;…`.
  it.each([
    "<blockquote><p>quote</p></blockquote><p>after</p>",
    "<ul><li><p>one</p></li></ul>",
    "<ol><li>one</li></ol><p>x</p>",
    "<p>plain <mark>mark</mark></p>",
  ])("keeps an editor payload as HTML whatever block it starts with: %p", (html) => {
    expect(toRichTextHtml(html, TAGS)).toBe(html);
    expect(sanitizeRichText(html, TAGS)).toBe(html);
    expect(sanitizeRichText(html, TAGS)).not.toContain("&lt;");
  });

  it.each([
    ["I <3 this", "<p>I &lt;3 this</p>"],
    ["a < b", "<p>a &lt; b</p>"],
    ["Tom & Jerry", "<p>Tom &amp; Jerry</p>"],
  ])("still converts and escapes legacy text once: %p", (legacy, expected) => {
    expect(toRichTextHtml(legacy, TAGS)).toBe(expected);
    expect(sanitizeRichText(legacy, TAGS)).toBe(expected);
  });

  it("a newly allowlisted block tag is detected without other changes", () => {
    const tags = [...TAGS, "h3"];
    expect(toRichTextHtml("<h3>T</h3><p>x</p>", tags)).toBe("<h3>T</h3><p>x</p>");
    expect(sanitizeRichText("<h3>T</h3>", tags)).toBe("<h3>T</h3>");
    // With the real allowlist the same text is HTML too (it contains `<p>`), and `h3` is unwrapped.
    expect(sanitizeRichText("<h3>T</h3><p>x</p>", TAGS)).toBe("T<p>x</p>");
  });
});

describe("htmlToText (AC-6)", () => {
  it("strips tags, decodes entities and separates blocks", () => {
    expect(htmlToText("<p>Tom &amp; <strong>Jerry</strong></p><ul><li>a</li><li>b</li></ul>", TAGS)).toBe("Tom & Jerry a b");
    expect(htmlToText("<p>a<br>b</p><p>c</p>", TAGS)).toBe("a b c");
    expect(htmlToText("<p><strong>Bold</strong> text</p><ul><li><p>one</p></li></ul>", TAGS)).toBe("Bold text one");
  });

  it("strips mark highlights inline (AC-26)", () => {
    expect(htmlToText("<p>a <mark>high</mark>light</p>", TAGS)).toBe("a highlight");
  });

  it("separates blockquote text from its neighbours (AC-33)", () => {
    expect(htmlToText("<p>before</p><blockquote><p>quote</p></blockquote><p>after</p>", TAGS)).toBe("before quote after");
    expect(htmlToText("<p>a</p><blockquote>q</blockquote>b", TAGS)).toBe("a q b");
    expect(htmlToText("<blockquote><p>Opens &amp; quotes</p></blockquote>", TAGS)).toBe("Opens & quotes");
  });

  it("drops script and style content and comments", () => {
    expect(htmlToText("<p>x</p><script>bad()</script>", TAGS)).toBe("x");
    expect(htmlToText("<p>x</p><style>p{}</style><!-- hidden -->", TAGS)).toBe("x");
  });

  it("decodes named and numeric entities in a single pass", () => {
    expect(htmlToText("<p>it&#39;s &quot;a&quot; &#x26; b&nbsp;c</p>", TAGS)).toBe(`it's "a" & b c`);
    expect(htmlToText("<p>&amp;lt;tag&amp;gt;</p>", TAGS)).toBe("&lt;tag&gt;");
    expect(htmlToText("<p>&unknown; &#0;</p>", TAGS)).toBe("&unknown; &#0;");
  });

  it("only collapses whitespace on legacy plain text", () => {
    expect(htmlToText("Tom &amp;  Jerry\nnext", TAGS)).toBe("Tom &amp; Jerry next");
    expect(htmlToText("I <3 this", TAGS)).toBe("I <3 this");
  });

  it("returns '' for empty input", () => {
    expect(htmlToText("", TAGS)).toBe("");
    expect(htmlToText(null, TAGS)).toBe("");
    expect(htmlToText(undefined, TAGS)).toBe("");
    expect(htmlToText("<p></p>", TAGS)).toBe("");
  });

  it.each(["Tom &amp;  Jerry\nnext", "a < b & c", "  spaced   out  ", "line one\n\nline two"])(
    "is idempotent on plain text: %p",
    (value) => {
      expect(htmlToText(htmlToText(value, TAGS), TAGS)).toBe(htmlToText(value, TAGS));
    },
  );
});

describe("adversarial input stays linear (review round 4)", () => {
  const MB = 1024 * 1024;
  // Linear helpers take ~40 ms on 1 MB; the quadratic bugs this guards against take seconds.
  // The budget leaves room for a heavily loaded machine (the whole monorepo's tests running in parallel,
  // CI) without letting a quadratic helper through: on 1 MB it would take minutes, not seconds.
  // A saturated `turbo run test` was measured at ~100x slower than idle, so 2 s was too tight.
  const BUDGET_MS = 10_000;
  const inputs: Array<[string, string]> = [
    ["unclosed <a after a real tag", "<p>" + "<a".repeat(MB / 2)],
    ["unclosed block tags", "<p>" + "<p ".repeat(MB / 3)],
    ["bare < characters", "<p>x" + "<".repeat(MB)],
    ["unclosed script openers", "<p>" + "<script".repeat(MB / 7)],
    ["unclosed comment", "<p>" + "<!--".repeat(MB / 4)],
    ["entity-like runs", "<p>" + "&a".repeat(MB / 2)],
    ["plain text with many <", "a < b ".repeat(MB / 6)],
    ["whitespace runs", "\n" + " ".repeat(MB) + "x"],
  ];

  /** Best of 3 runs: a GC pause or a busy core inflates one run, never a quadratic algorithm's best. */
  const timed = (fn: () => unknown) => {
    let best = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 3; run++) {
      const start = performance.now();
      fn();
      best = Math.min(best, performance.now() - start);
    }
    return best;
  };

  it.each(inputs)("%s: every helper finishes within budget", (_label, input) => {
    expect(timed(() => htmlToText(input, TAGS))).toBeLessThan(BUDGET_MS);
    expect(timed(() => isRichTextHtml(input, TAGS))).toBeLessThan(BUDGET_MS);
    expect(timed(() => toRichTextHtml(input, TAGS))).toBeLessThan(BUDGET_MS);
    expect(timed(() => plainTextToHtml(input))).toBeLessThan(BUDGET_MS);
    // 4 helpers x 3 runs: well past Jest's default 5 s when the machine is saturated.
  }, 180_000);
});
