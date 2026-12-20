import type { TiptapContent, TiptapNode } from '../../types/journal';
import { journalExcerpt } from '../journal-excerpt';
import {
  TIPTAP_ASSET_MAX_DEPTH,
  TIPTAP_IMAGE_NODE_TYPE,
  collectTiptapImageNodes,
  mapTiptapImageNodes,
} from '../tiptap-assets';

const img = (asset_id: string, extra: Record<string, unknown> = {}): TiptapNode => ({
  type: 'image',
  attrs: { asset_id, ...extra },
});
const para = (text: string): TiptapNode => ({ type: 'paragraph', content: [{ type: 'text', text }] });

/** A chain of `depth` nested blockquotes with `leaf` at the bottom. */
const nested = (depth: number, leaf: TiptapNode): TiptapNode => {
  let node = leaf;
  for (let i = 0; i < depth; i += 1) node = { type: 'blockquote', content: [node] };
  return node;
};

describe('tiptap-assets (tiptap-image-upload)', () => {
  it('uses the image node type', () => {
    expect(TIPTAP_IMAGE_NODE_TYPE).toBe('image');
  });

  describe('collectTiptapImageNodes', () => {
    it('AC-10: collects every image node in document order, including nested ones', () => {
      const doc: TiptapContent = {
        type: 'doc',
        content: [
          img('a'),
          para('x'),
          { type: 'blockquote', content: [img('b'), { type: 'bulletList', content: [{ type: 'listItem', content: [img('c')] }] }] },
          img('d'),
        ],
      };
      expect(collectTiptapImageNodes(doc).map((n) => n.attrs?.asset_id)).toEqual(['a', 'b', 'c', 'd']);
    });

    it.each([null, undefined, 'doc', 42, [], { type: 'doc' }, { type: 'doc', content: 'x' }])(
      'AC-10: never throws and returns [] for %j',
      (value) => {
        expect(collectTiptapImageNodes(value as never)).toEqual([]);
      },
    );

    it('AC-10: skips non-node entries', () => {
      const doc = { type: 'doc', content: [null, 1, 'x', [], img('a')] } as unknown as TiptapContent;
      expect(collectTiptapImageNodes(doc)).toHaveLength(1);
    });

    it('depth cap: images deeper than TIPTAP_ASSET_MAX_DEPTH are not collected', () => {
      const shallow = { type: 'doc', content: [nested(TIPTAP_ASSET_MAX_DEPTH - 2, img('ok'))] } as TiptapContent;
      const deep = { type: 'doc', content: [nested(TIPTAP_ASSET_MAX_DEPTH + 5, img('deep'))] } as TiptapContent;
      expect(collectTiptapImageNodes(shallow)).toHaveLength(1);
      expect(collectTiptapImageNodes(deep)).toHaveLength(0);
    });
  });

  describe('mapTiptapImageNodes', () => {
    it('AC-10: replaces every image node with fn(node) and keeps other nodes', () => {
      const doc: TiptapContent = { type: 'doc', content: [para('x'), img('a', { src: 'https://evil' })] };
      const out = mapTiptapImageNodes(doc, (n) => ({ type: 'image', attrs: { asset_id: n.attrs?.asset_id } }));
      expect(out).toEqual({ type: 'doc', content: [para('x'), { type: 'image', attrs: { asset_id: 'a' } }] });
    });

    it('AC-11: returning null drops the node (also nested)', () => {
      const doc: TiptapContent = {
        type: 'doc',
        content: [img('gone'), { type: 'blockquote', content: [img('keep'), img('gone')] }],
      };
      const out = mapTiptapImageNodes(doc, (n) => (n.attrs?.asset_id === 'gone' ? null : n));
      expect(collectTiptapImageNodes(out).map((n) => n.attrs?.asset_id)).toEqual(['keep']);
      expect((out.content as TiptapNode[])[0].type).toBe('blockquote');
    });

    it('never mutates the input', () => {
      const doc: TiptapContent = { type: 'doc', content: [{ type: 'blockquote', content: [img('a')] }] };
      const snapshot = structuredClone(doc);
      mapTiptapImageNodes(doc, () => null);
      expect(doc).toEqual(snapshot);
    });

    it('AC-10: content too deep to inspect is dropped, so no image can bypass fn', () => {
      const doc = { type: 'doc', content: [nested(TIPTAP_ASSET_MAX_DEPTH + 5, img('deep'))] } as TiptapContent;
      const seen: string[] = [];
      const out = mapTiptapImageNodes(doc, (n) => {
        seen.push(String(n.attrs?.asset_id));
        return n;
      });
      expect(seen).toEqual([]);
      expect(JSON.stringify(out)).not.toContain('deep');
    });

    it('removes non-node entries and returns non-documents unchanged', () => {
      const doc = { type: 'doc', content: [null, 'x', para('a')] } as unknown as TiptapContent;
      expect(mapTiptapImageNodes(doc, (n) => n).content).toEqual([para('a')]);
      expect(mapTiptapImageNodes(null as never, (n) => n)).toBeNull();
    });
  });

  describe('AC-17: excerpt ignores image nodes', () => {
    it('AC-17: an image (with alt, title and src) adds no text to the excerpt', () => {
      const doc: TiptapContent = {
        type: 'doc',
        content: [
          para('Before'),
          img('a', { alt: 'ALT', title: 'TITLE', src: 'https://cdn.example.com/x.webp' }),
          para('after'),
        ],
      };
      expect(journalExcerpt(doc)).toBe('Before after');
    });

    it('AC-17: an image-only body has an empty excerpt', () => {
      expect(journalExcerpt({ type: 'doc', content: [img('a', { alt: 'ALT' })] })).toBe('');
    });
  });
});
