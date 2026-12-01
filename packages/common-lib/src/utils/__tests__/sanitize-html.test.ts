import { PORTFOLIO_DESCRIPTION_ALLOWED_TAGS } from "../../constants/rich-text";
import { sanitizeHtml, sanitizeRichText } from "../sanitize-html";

const TAGS = PORTFOLIO_DESCRIPTION_ALLOWED_TAGS;
const FORBIDDEN = [/<script/i, /on\w+=/i, /javascript:/i, /style=/i, /href=/i, /src=/i, /<img/i, /<a[\s>]/i, /<iframe/i, /<svg/i];

const expectInert = (output: string) => {
  for (const pattern of FORBIDDEN) expect(output).not.toMatch(pattern);
};

describe("sanitizeHtml", () => {
  it("keeps every allowlisted tag with its text (AC-1)", () => {
    const html =
      "<p><strong>a</strong> <em>b</em> <s>c</s> <mark>h</mark></p><ul><li><p>d</p></li></ul><ol><li>e</li></ol><p>f<br>g</p>";
    // `br` is serialized self-closing by sanitize-html; same element.
    expect(sanitizeHtml(html, TAGS)).toBe(
      "<p><strong>a</strong> <em>b</em> <s>c</s> <mark>h</mark></p><ul><li><p>d</p></li></ul><ol><li>e</li></ol><p>f<br />g</p>",
    );
  });

  it("keeps mark as a bare single-colour highlight (AC-26)", () => {
    const output = sanitizeHtml(
      '<p><mark data-color="#f00" style="background:red" class="x" onclick="y()">h</mark></p>',
      TAGS,
    );
    expect(output).toBe("<p><mark>h</mark></p>");
    expectInert(output);
    expect(output).not.toMatch(/data-|class=/i);
  });

  it("keeps blockquote without attributes (AC-31)", () => {
    const output = sanitizeHtml('<blockquote cite="x" style="y" class="z"><p>q</p></blockquote>', TAGS);
    expect(output).toBe("<blockquote><p>q</p></blockquote>");
    expectInert(output);
    expect(output).not.toMatch(/cite=|class=/i);
  });

  it("lets the allowedTags argument decide (AC-2)", () => {
    expect(sanitizeHtml("<p><strong>x</strong><em>y</em></p>", ["p", "strong"])).toBe("<p><strong>x</strong>y</p>");
    expect(sanitizeHtml("<p>x</p>", [])).toBe("x");
    expect(sanitizeHtml("<ul><li>a</li></ul>", ["li"])).toBe("<li>a</li>");
  });

  it("returns '' for empty or non-string input", () => {
    expect(sanitizeHtml("", TAGS)).toBe("");
    expect(sanitizeHtml(undefined as unknown as string, TAGS)).toBe("");
    expect(sanitizeHtml(42 as unknown as string, TAGS)).toBe("");
  });

  describe("XSS payloads come out inert (AC-3)", () => {
    const cases: Array<[string, string]> = [
      ["<script>alert(1)</script>", ""],
      ["<img src=x onerror=alert(1)>", ""],
      ['<a href="javascript:alert(1)">x</a>', "x"],
      ['<p style="color:red" class="c" onclick="x()">t</p>', "<p>t</p>"],
      ["<svg><script>alert(1)</script></svg>", ""],
      ['<iframe src="//evil"></iframe>', ""],
      ["<style>p{}</style>t", "t"],
      ["&lt;script&gt;alert(1)&lt;/script&gt;", "&lt;script&gt;alert(1)&lt;/script&gt;"],
      ["<!-- <script> -->", ""],
      ["<ScRiPt>alert(1)</sCrIpT>", ""],
      [
        '<h1>T</h1><blockquote>q</blockquote><a href="https://x">l</a><mark>m</mark><span style="color:red">c</span>',
        // `blockquote` and `mark` are allowlisted (Addenda 1 and 2) so they stay, bare; every other tag is unwrapped.
        "T<blockquote>q</blockquote>l<mark>m</mark>c",
      ],
    ];

    it.each(cases)("%s", (input, expected) => {
      const output = sanitizeHtml(input, TAGS);
      expect(output).toBe(expected);
      expectInert(output);
    });

    // The decoded text legitimately reads "javascript:x"; what matters is that it is text, not a URL.
    it("keeps encoded javascript: as text, never as a link", () => {
      const output = sanitizeHtml("<p>&#106;avascript:x</p>", TAGS);
      expect(output).toBe("<p>javascript:x</p>");
      expect(output).not.toMatch(/<a[\s>]|href=|src=|on\w+=/i);
    });

    it("splits script tags apart", () => {
      expectInert(sanitizeHtml("<scr<script>ipt>alert(1)</script>", TAGS));
    });

    it.each(["<p><strong><em>x</p>", "<ul><li>a<li>b"])("closes unbalanced markup: %s", (input) => {
      const output = sanitizeHtml(input, TAGS);
      expectInert(output);
      const tags = [...output.matchAll(/<\/?([a-z0-9]+)/gi)].map((m) => m[1].toLowerCase());
      for (const tag of tags) expect(TAGS).toContain(tag);
      const opens = tags.length - [...output.matchAll(/<\//g)].length;
      // Every opened tag has its closing tag.
      expect(opens * 2).toBe(tags.length);
    });
  });
});

describe("sanitizeRichText (AC-4)", () => {
  it.each(["", null, undefined, "<p></p>", "<p> </p>", "<p><br></p>", "<p><script>x</script></p>"])(
    "returns '' for %p",
    (value) => {
      expect(sanitizeRichText(value, TAGS)).toBe("");
    },
  );

  it("escapes legacy plain text exactly once", () => {
    expect(sanitizeRichText("Tom & Jerry\n\nline <3", TAGS)).toBe("<p>Tom &amp; Jerry</p><p>line &lt;3</p>");
  });

  it("is stable when its own output is sanitized again", () => {
    const once = sanitizeRichText("<p>Tom &amp; <strong>Jerry</strong></p>", TAGS);
    expect(sanitizeRichText(once, TAGS)).toBe(once);
  });

  // Review round 4: the only allowlisted tag hid in an attribute, comment or dropped element, so the
  // output had no tag left and read back as legacy text (escaped twice on the next pass).
  it.each([
    ['<span title="<p>">Tom & Jerry</span>', "<p>Tom &amp; Jerry</p>"],
    // `<p"` is not an opening tag, so this one is legacy text: escaped once, still one paragraph.
    ['<span title="<p">Tom & Jerry</span>', "<p>&lt;span title=\"&lt;p\"&gt;Tom &amp; Jerry&lt;/span&gt;</p>"],
    ["<!-- <p> -->Tom & Jerry", "<p>Tom &amp; Jerry</p>"],
    ["<script><p></script>a < b", "<p>a &lt; b</p>"],
    ['<a href="x"><p></a>', ""],
  ])("wraps tag-less output so it reads back as HTML: %p", (input, expected) => {
    expect(sanitizeRichText(input, TAGS)).toBe(expected);
  });

  const FIXTURES: Array<string | null | undefined> = [
    "", null, undefined, "<p></p>", "<p><br></p>", "<p><script>x</script></p>",
    "Tom & Jerry\n\nline <3", "I <3 this", "a < b & c", "Line one\nLine two",
    "<p><strong>a</strong> <em>b</em> <s>c</s> <mark>h</mark></p><ul><li><p>d</p></li></ul><ol><li>e</li></ol><p>f<br>g</p>",
    "<blockquote cite=\"x\"><p>q &amp; a</p></blockquote><p>after</p>",
    '<p onclick="x()">Hi <script>alert(1)</script><a href="javascript:x">there</a></p>',
    '<span title="<p">Tom & Jerry</span>',
    "<!-- <p> -->Tom & Jerry",
    "<h1>T</h1><blockquote>q</blockquote><a href=\"https://x\">l</a><mark>m</mark><span style=\"color:red\">c</span>",
    "<p><strong><em>x</p>",
    "<ul><li>a<li>b",
    "<scr<script>ipt>alert(1)</script>",
    "&lt;script&gt;alert(1)&lt;/script&gt;",
    "<p>&#106;avascript:x</p>",
    "<h3>T</h3><p>x</p>",
  ];

  it.each(FIXTURES)("is idempotent: %p", (value) => {
    const once = sanitizeRichText(value, TAGS);
    expect(sanitizeRichText(once, TAGS)).toBe(once);
  });
});
