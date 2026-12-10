import { parseContentValue } from '../../src/content/parse.js';
import type { ContentDocument } from '../../src/content/schema.js';

/**
 * A v2 book with counted verses (#124), parsed:
 * - page 1: heading, verse "א" (repeat 3), plain verse, verse (repeat 7, when "evening")
 * - page 2: instruction, plain verse, verse (repeat 2)
 * - page 3: a paragraph only
 * Ordinals: 0 = p1 b1 (N 3), 1 = p1 b3 (N 7, hidden by default), 2 = p2 b2 (N 2).
 */
export function countedDocValue(): Record<string, unknown> {
  return {
    schemaVersion: 2,
    contentId: 'acme/counted',
    title: 'Counted',
    lang: 'en',
    dir: 'ltr',
    flags: [{ id: 'evening', label: 'Evening' }],
    pages: [
      {
        blocks: [
          { type: 'heading', text: 'Psalm 136' },
          { type: 'verse', label: 'א', text: 'O give thanks', repeat: 3 },
          { type: 'verse', text: 'Plain verse' },
          { type: 'verse', text: 'Evening verse', repeat: 7, when: 'evening' },
        ],
      },
      {
        blocks: [
          { type: 'instruction', text: 'Say:' },
          { type: 'verse', text: 'Second plain' },
          { type: 'verse', text: 'Twice verse', repeat: 2 },
        ],
      },
      { blocks: [{ text: 'The end.' }] },
    ],
  };
}

export function parsedDoc(value: unknown): ContentDocument {
  const result = parseContentValue(value);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.document;
}

export function countedDoc(): ContentDocument {
  return parsedDoc(countedDocValue());
}

/**
 * A v3 book with counted sections (#190, ADR 0040), parsed. Invented text.
 * - page 1: heading; section A (heading "Passage A" + paragraph, N 7);
 *   section B (label "Garden lines", 3 verses, N 7); a counted verse (N 3)
 * - page 2: a section with no heading or label (N 4); a section hidden by
 *   "extra" (N 5); a plain verse; a section whose heading comes second (N 2)
 * Ordinals: 0 = p1 b1 (section 1), 1 = p1 b2 (section 2), 2 = p1 b3 (verse 1),
 * 3 = p2 b0 (section 1), 4 = p2 b1 (section 2, hidden), 5 = p2 b3 (section 3).
 */
export function sectionsDocValue(): Record<string, unknown> {
  return {
    schemaVersion: 3,
    contentId: 'acme/sections',
    title: 'Sections',
    lang: 'en',
    flags: [{ id: 'extra', label: 'Extra lines' }],
    pages: [
      {
        blocks: [
          { type: 'heading', text: 'A quiet morning' },
          {
            type: 'section',
            repeat: 7,
            blocks: [
              { type: 'heading', text: 'Passage A' },
              { type: 'paragraph', text: 'The kettle hums on the stove.' },
            ],
          },
          {
            type: 'section',
            repeat: 7,
            label: 'Garden lines',
            blocks: [
              { type: 'heading', text: 'Passage B' },
              { type: 'verse', text: 'The gate is open.' },
              { type: 'verse', text: 'The path is wet.' },
            ],
          },
          { type: 'verse', text: 'A bird on the fence.', repeat: 3 },
        ],
      },
      {
        blocks: [
          { type: 'section', repeat: 4, blocks: [{ type: 'paragraph', text: 'Clouds move.' }] },
          {
            type: 'section',
            repeat: 5,
            when: 'extra',
            blocks: [{ type: 'heading', text: 'Hidden passage' }],
          },
          { type: 'verse', text: 'Rain later.' },
          {
            type: 'section',
            repeat: 2,
            blocks: [
              { type: 'instruction', text: 'Slowly.' },
              { type: 'heading', text: '   ' },
              { type: 'heading', text: 'Evening\nwalk' },
            ],
          },
        ],
      },
    ],
  };
}

export function sectionsDoc(): ContentDocument {
  return parsedDoc(sectionsDocValue());
}
