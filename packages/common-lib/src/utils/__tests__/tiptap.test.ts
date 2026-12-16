import type { TiptapContent, TiptapNode } from '../../types/journal';
import { countWords, tiptapToPlainText } from '../tiptap';

describe('tiptapToPlainText & countWords (AC-8)', () => {
  it('AC-8: extracts plain text across headings, paragraphs, inline marks, hardBreak, and nested lists', () => {
    const doc: TiptapContent = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: 'Studio Notes' }],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Light ' },
            { type: 'text', text: 'in', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' Lisbon' },
            { type: 'hardBreak' },
            { type: 'text', text: 'second line' },
          ],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Item one' }] }],
            },
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Item two' }] }],
            },
          ],
        },
      ],
    };

    const text = tiptapToPlainText(doc);
    expect(text).toBe('Studio Notes Light in Lisbon second line Item one Item two');
    expect(countWords(text)).toBe(11);
  });

  it('AC-8: collapses repeated whitespace and handles empty, null, or undefined inputs safely', () => {
    expect(tiptapToPlainText(null)).toBe('');
    expect(tiptapToPlainText(undefined)).toBe('');
    expect(tiptapToPlainText({ type: 'doc', content: [] })).toBe('');
    expect(
      tiptapToPlainText({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: '   Hello   \n\t  world   ' }],
          },
        ],
      }),
    ).toBe('Hello world');
  });

  it('AC-8: guards against deeply nested documents beyond max depth without throwing', () => {
    let node: TiptapNode = { type: 'text', text: 'deep' };
    for (let i = 0; i < 80; i++) {
      node = { type: 'blockquote', content: [node] };
    }
    expect(() => tiptapToPlainText({ type: 'doc', content: [node] })).not.toThrow();
    expect(tiptapToPlainText({ type: 'doc', content: [node] })).toBe('');
  });

  it('AC-8: countWords returns 0 for empty/whitespace/null/undefined and counts tokens otherwise', () => {
    expect(countWords(null)).toBe(0);
    expect(countWords(undefined)).toBe(0);
    expect(countWords('')).toBe(0);
    expect(countWords('   \n\t  ')).toBe(0);
    expect(countWords('one')).toBe(1);
    expect(countWords('  one   two\nthree\tfour  ')).toBe(4);
  });
});
