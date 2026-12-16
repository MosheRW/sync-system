import { describe, expect, it } from 'vitest';
import { parseContentText } from '../src/content/parse.js';
import type { Block, ContentDocument, Page } from '../src/content/schema.js';
import {
  DEFAULT_LAYOUT,
  blockLayout,
  documentLayout,
  effectiveJustify,
  effectiveOption,
  pageLayout,
  usesSpread,
} from '../src/direction/effective.js';

// Effective layout per level (#183, ADR 0036 B1): block, else page, else
// document, else standard. Invented text only.

function doc(value: Record<string, unknown>): ContentDocument {
  const result = parseContentText(
    JSON.stringify({ schemaVersion: 3, contentId: 'acme/layout', ...value }),
  );
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.document;
}

const verse = (extra: Record<string, unknown> = {}) => ({ type: 'verse', text: 'rain', ...extra });

describe('documentLayout, pageLayout, blockLayout', () => {
  it('defaults to standard at every level', () => {
    const d = doc({ pages: [{ blocks: [verse()] }] });
    const page = d.pages[0]!;
    expect(DEFAULT_LAYOUT).toBe('standard');
    expect(documentLayout(d)).toBe('standard');
    expect(pageLayout(d, page)).toBe('standard');
    expect(blockLayout(d, page, page.blocks[0]!)).toBe('standard');
    expect(usesSpread(d)).toBe(false);
  });

  it('inherits the document value', () => {
    const d = doc({
      layout: 'spread',
      pages: [{ blocks: [verse(), { type: 'instruction', text: 'x' }] }],
    });
    const page = d.pages[0]!;
    expect(documentLayout(d)).toBe('spread');
    expect(pageLayout(d, page)).toBe('spread');
    expect(blockLayout(d, page, page.blocks[0]!)).toBe('spread');
    expect(blockLayout(d, page, page.blocks[1]!)).toBe('spread');
    expect(usesSpread(d)).toBe(true);
  });

  it('lets a page switch an inherited spread off, and a block switch it back on', () => {
    const d = doc({
      layout: 'spread',
      pages: [{ layout: 'standard', blocks: [verse(), verse({ layout: 'spread' })] }],
    });
    const page = d.pages[0]!;
    expect(documentLayout(d)).toBe('spread');
    expect(pageLayout(d, page)).toBe('standard');
    expect(blockLayout(d, page, page.blocks[0]!)).toBe('standard');
    expect(blockLayout(d, page, page.blocks[1]!)).toBe('spread');
  });

  it('lets one block opt in inside a standard book (document chrome stays standard)', () => {
    const d = doc({
      pages: [
        { blocks: [verse()] },
        { blocks: [{ type: 'heading', text: 'h', layout: 'spread' }] },
      ],
    });
    expect(documentLayout(d)).toBe('standard');
    expect(pageLayout(d, d.pages[1]!)).toBe('standard');
    expect(blockLayout(d, d.pages[1]!, d.pages[1]!.blocks[0]!)).toBe('spread');
    expect(usesSpread(d)).toBe(true);
  });

  it('finds a spread page in a standard book', () => {
    const d = doc({ pages: [{ blocks: [verse()] }, { layout: 'spread', blocks: [verse()] }] });
    expect(usesSpread(d)).toBe(true);
  });

  it('reads v1 and v2 documents as standard', () => {
    for (const version of [1, 2]) {
      const result = parseContentText(
        JSON.stringify({
          schemaVersion: version,
          contentId: 'a/b',
          pages: [{ blocks: [{ text: 'a' }] }],
        }),
      );
      if (!result.ok) throw new Error('fixture');
      const d = result.document;
      expect(documentLayout(d)).toBe('standard');
      expect(pageLayout(d, d.pages[0]!)).toBe('standard');
      expect(blockLayout(d, d.pages[0]!, d.pages[0]!.blocks[0]!)).toBe('standard');
      expect(usesSpread(d)).toBe(false);
    }
  });

  it('never returns a value it does not know (C4)', () => {
    const d = {
      schemaVersion: 3,
      contentId: 'a/b',
      layout: 'evil',
      pages: [],
    } as unknown as ContentDocument;
    const page = { layout: '__proto__', blocks: [] } as unknown as Page;
    const block = { text: 'x', layout: 'toString' } as unknown as Block;
    expect(documentLayout(d)).toBe('standard');
    expect(pageLayout(d, page)).toBe('standard');
    expect(blockLayout(d, page, block)).toBe('standard');
  });
});

describe('effectiveJustify', () => {
  it('a standard block keeps the v2 rule (closest wins, else off)', () => {
    expect(effectiveJustify({}, {}, {}, 'standard')).toBe(false);
    expect(effectiveJustify({ justify: true }, {}, {}, 'standard')).toBe(true);
    expect(effectiveJustify({ justify: true }, {}, { justify: false }, 'standard')).toBe(false);
    // Same as effectiveOption for every combination.
    for (const d of [undefined, true, false]) {
      for (const p of [undefined, true, false]) {
        for (const b of [undefined, true, false]) {
          const opt = (v: boolean | undefined) => (v === undefined ? {} : { justify: v });
          expect(effectiveJustify(opt(d), opt(p), opt(b), 'standard')).toBe(
            effectiveOption(opt(d), opt(p), opt(b), 'justify'),
          );
        }
      }
    }
  });

  it('a spread block is justified by default', () => {
    expect(effectiveJustify({}, {}, {}, 'spread')).toBe(true);
    expect(effectiveJustify({}, {}, undefined, 'spread')).toBe(true);
  });

  it('an explicit justify: false turns it off, closest wins', () => {
    expect(effectiveJustify({}, {}, { justify: false }, 'spread')).toBe(false);
    expect(effectiveJustify({}, { justify: false }, {}, 'spread')).toBe(false);
    expect(effectiveJustify({ justify: false }, {}, {}, 'spread')).toBe(false);
    expect(effectiveJustify({ justify: false }, {}, { justify: true }, 'spread')).toBe(true);
    expect(effectiveJustify({}, { justify: false }, { justify: true }, 'spread')).toBe(true);
  });
});
