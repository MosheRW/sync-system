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
