import type { TiptapContent, TiptapNode } from '../../types/journal';
import { journalExcerpt, resolveJournalExcerpt } from '../journal-excerpt';

const text = (t: string): TiptapNode => ({ type: 'text', text: t });
const p = (...c: TiptapNode[]): TiptapNode => ({ type: 'paragraph', content: c });
const doc = (...c: TiptapNode[]): TiptapContent => ({ type: 'doc', content: c });
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const len = (s: string) => Array.from(s).length;

describe('journalExcerpt', () => {
  it('returns "" for empty, missing and malformed input', () => {
    expect(journalExcerpt(null)).toBe('');
    expect(journalExcerpt(undefined)).toBe('');
    expect(journalExcerpt({ type: 'doc' })).toBe('');
    expect(journalExcerpt(doc())).toBe('');
    expect(journalExcerpt({ type: 'doc', content: 'nope' } as unknown as TiptapContent)).toBe('');
    expect(journalExcerpt({ type: 'doc', content: [null, 3, {}] } as unknown as TiptapContent)).toBe('');
  });

  it('joins headings and paragraphs with one space', () => {
    const d = doc(
      { type: 'heading', attrs: { level: 1 }, content: [text('Title')] },
      p(text('First.')),
      p(text('Second.')),
    );
    expect(journalExcerpt(d)).toBe('Title First. Second.');
  });

  it('reads lists, nested lists and blockquotes', () => {
    const li = (...c: TiptapNode[]): TiptapNode => ({ type: 'listItem', content: c });
    const d = doc(
      {
        type: 'bulletList',
        content: [li(p(text('one'))), li(p(text('two')), { type: 'orderedList', content: [li(p(text('two-a')))] })],
      },
      { type: 'blockquote', content: [p(text('quoted'))] },
    );
    expect(journalExcerpt(d)).toBe('one two two-a quoted');
  });

  it('reads nested marks as plain text and turns hardBreak into a space', () => {
    const d = doc(
      p(
        { ...text('a'), marks: [{ type: 'bold' }, { type: 'italic' }, { type: 'link' }] },
        { type: 'hardBreak' },
        text('b'),
      ),
    );
    expect(journalExcerpt(d)).toBe('a b');
  });

  it('skips images, code blocks, rules and embeds', () => {
    const d = doc(
      { type: 'image', attrs: { src: 'x' } },
      p(text('before')),
      { type: 'codeBlock', content: [text('const x = 1')] },
      { type: 'horizontalRule' },
      { type: 'iframe', attrs: { src: 'y' } },
      { type: 'youtube', attrs: { src: 'y' } },
      p(text('after')),
    );
    expect(journalExcerpt(d)).toBe('before after');
    expect(journalExcerpt(doc({ type: 'image' }, { type: 'codeBlock', content: [text('x')] }))).toBe('');
  });

  it('collapses newlines, tabs and NBSP runs', () => {
    expect(journalExcerpt(doc(p(text('a\n\t \u00a0\u00a0b'))))).toBe('a b');
  });

  it('keeps text at 160 and trims at 161 code points', () => {
    const at = 'a'.repeat(160);
    expect(journalExcerpt(doc(p(text(at))))).toBe(at);
    const over = journalExcerpt(doc(p(text('a'.repeat(161)))));
    expect(len(over)).toBe(160);
  });

  it('cuts a long paragraph on a word boundary', () => {
    const words = Array.from({ length: 80 }, () => 'word').join(' ');
    const out = journalExcerpt(doc(p(text(words))));
    expect(len(out)).toBeLessThanOrEqual(160);
    expect(out.endsWith('word')).toBe(true);
    expect(out.endsWith(' ')).toBe(false);
  });

  it('hard cuts a single very long word', () => {
    expect(journalExcerpt(doc(p(text('x'.repeat(500)))))).toBe('x'.repeat(160));
  });

  it('returns promptly for a doc with thousands of nodes', () => {
    const many = Array.from({ length: 20000 }, (_, i) => p(text(`paragraph ${i}`)));
    const start = Date.now();
    const out = journalExcerpt(doc(...many));
    expect(Date.now() - start).toBeLessThan(500);
    expect(len(out)).toBeLessThanOrEqual(160);
    expect(out.startsWith('paragraph 0 paragraph 1')).toBe(true);
  });

  it('never splits astral characters, even straddling the limit', () => {
    for (const offset of [157, 158, 159, 160, 161]) {
      const s = `${'a'.repeat(offset)}${'😀'.repeat(20)}`;
      const out = journalExcerpt(doc(p(text(s))));
      expect(LONE_SURROGATE.test(out)).toBe(false);
      expect(len(out)).toBeLessThanOrEqual(160);
    }
  });

  it('handles CJK text', () => {
    const out = journalExcerpt(doc(p(text('日本語'.repeat(100)))));
    expect(len(out)).toBe(160);
  });

  it('survives excessive depth without throwing', () => {
    let node: TiptapNode = text('deep');
    for (let i = 0; i < 200; i++) node = { type: 'blockquote', content: [node] };
    expect(journalExcerpt(doc(node))).toBe('');
  });
});

describe('resolveJournalExcerpt', () => {
  const body = doc(p(text('From the body')));

  it('uses a non-blank seo_description trimmed and untruncated', () => {
    const long = 'd'.repeat(300);
    expect(resolveJournalExcerpt(`  ${long}  `, body)).toBe(long);
  });

  it('falls back to the body for blank, whitespace or null descriptions', () => {
    expect(resolveJournalExcerpt('', body)).toBe('From the body');
    expect(resolveJournalExcerpt('   ', body)).toBe('From the body');
    expect(resolveJournalExcerpt(null, body)).toBe('From the body');
    expect(resolveJournalExcerpt(undefined, null)).toBe('');
  });
});
