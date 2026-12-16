import { describe, expect, it } from 'vitest';
import { CONTENT_LIMITS_V2 } from '../src/content/limits.js';
import { parseContentText } from '../src/content/parse.js';

// Inline emphasis in schema v3 (#186, ADR 0037 B1, C1): a broken marker in a
// rich-text string refuses the book; plain fields keep `*` as written; v1
// and v2 strings are never parsed. Invented text only.

type Json = Record<string, unknown>;
type Doc = Json & { pages: (Json & { blocks: Json[] })[] };

function doc(blocks: Json[], version = 3, extra: Json = {}): Doc {
  return { schemaVersion: version, contentId: 'acme/emphasis', ...extra, pages: [{ blocks }] };
}

function parse(value: unknown, supported?: { min: number; max: number }) {
  return parseContentText(JSON.stringify(value), supported);
}

function errorOf(value: unknown, supported?: { min: number; max: number }) {
  const result = parse(value, supported);
  if (result.ok) throw new Error('expected a refusal');
  return result.error;
}

const UNCLOSED_BOLD = (n: number) =>
  `"**" at character ${n} is never closed. Close it with "**", or write \\*\\* for literal asterisks.`;
const UNCLOSED_ITALIC = (n: number) =>
  `"*" at character ${n} is never closed. Close it with "*", or write \\* for a literal asterisk.`;
const DANGLING =
  '"\\" at the end of the text escapes nothing. Remove it, or write \\* for a literal asterisk.';
const LONG_RUN = (n: number) =>
  `"****" at character ${n}: use at most three asterisks, or write \\* for each literal one.`;

describe('schema v3 inline emphasis: accepted books', () => {
  it('accepts well-formed emphasis in every rich-text field', () => {
    const value = doc([
      { type: 'verse', text: '**The wind** blows *between* the ***trees***.' },
      { type: 'verse', parts: ['*The sky* is clear', 'and the **road** is long'] },
      { text: 'A walk *by* the river.' },
      { type: 'paragraph', text: 'Rain on **stones**[^n1].' },
    ]);
    // A marker names a note of its page (#184, ADR 0038 B1).
    value.pages[0]!['notes'] = [{ id: 'n1', title: 'Stones', text: 'Round and grey.' }];
    const result = parse(value);
    expect(result.ok).toBe(true);
    // The document is the file's own data: nothing parsed into it (C3).
    if (result.ok) expect(result.document).toEqual(value);
  });

  it('accepts literal asterisks the grammar leaves alone', () => {
    expect(parse(doc([{ text: '2 * 3 = 6, a* and * *' }])).ok).toBe(true);
    expect(parse(doc([{ text: 'escaped \\*stars\\* and \\\\ and \\[^n1]' }])).ok).toBe(true);
    expect(parse(doc([{ text: 'a\\b is a literal backslash' }])).ok).toBe(true);
  });

  it('keeps headings, instructions, labels, titles and flag labels plain (C1)', () => {
    const value = doc(
      [
        { type: 'heading', text: '**never closed' },
        { type: 'instruction', text: 'Read *slowly' },
        { type: 'verse', label: '*1', text: 'One.' },
        { type: 'verse', text: 'Two.', when: 'night' },
        { type: 'heading', text: 'a****b \\' },
      ],
      3,
      { title: '*Title', flags: [{ id: 'night', label: '**Night' }] },
    );
    expect(parse(value).ok).toBe(true);
  });
});

describe('schema v3 inline emphasis: refused books (B1)', () => {
  it.each<[string, Json, string, string]>([
    ['unclosed bold', { text: 'The **wind blows' }, 'Page 1, block 1', `text: ${UNCLOSED_BOLD(5)}`],
    [
      'unclosed italic',
      { type: 'verse', text: 'The *wind blows' },
      'Page 1, block 1',
      `text: ${UNCLOSED_ITALIC(5)}`,
    ],
    ['dangling escape', { text: 'The wind\\' }, 'Page 1, block 1', `text: ${DANGLING}`],
    ['long run', { text: 'a****b' }, 'Page 1, block 1', `text: ${LONG_RUN(2)}`],
    [
      'unclosed bold in part 1',
      { type: 'verse', parts: ['**The sky', 'is clear'] },
      'Page 1, block 1',
      `part 1: ${UNCLOSED_BOLD(1)}`,
    ],
    [
      'unclosed italic in part 2',
      { type: 'verse', parts: ['The sky', 'is *clear'] },
      'Page 1, block 1',
      `part 2: ${UNCLOSED_ITALIC(4)}`,
    ],
  ])('refuses %s with its path, code and position', (_what, block, path, detail) => {
    expect(errorOf(doc([block]))).toEqual({
      kind: 'invalid-content',
      path,
      code: 'invalid-text',
      detail,
    });
  });

  it('never lets a run cross the two halves of a verse', () => {
    const error = errorOf(doc([{ type: 'verse', parts: ['The *sky', 'is clear*'] }]));
    expect(error).toMatchObject({ code: 'invalid-text', detail: `part 1: ${UNCLOSED_ITALIC(5)}` });
  });

  it('reports the first problem in document order', () => {
    const value: Doc = {
      schemaVersion: 3,
      contentId: 'acme/emphasis',
      pages: [
        { blocks: [{ text: 'fine' }] },
        { blocks: [{ text: 'fine' }, { text: 'x\\' }, { text: '**y' }] },
      ],
    };
    expect(errorOf(value)).toMatchObject({ path: 'Page 2, block 2', code: 'invalid-text' });
  });

  it('counts the position in code points', () => {
    const error = errorOf(doc([{ text: '\u{1F600} *x' }]));
    expect(error).toMatchObject({ detail: `text: ${UNCLOSED_ITALIC(3)}` });
  });

  it('never quotes file text in the detail (E7)', () => {
    const error = errorOf(doc([{ text: '<script>alert(1)</script> **secret words' }]));
    if (error.kind !== 'invalid-content') throw new Error('wrong kind');
    expect(error.detail).not.toContain('secret');
    expect(error.detail).not.toContain('script');
  });

  it('runs after the v2 rules', () => {
    const error = errorOf(doc([{ type: 'verse', text: '**x', when: 'unknown' }]));
    expect(error).toMatchObject({ code: 'invalid-value' });
  });
});

describe('only schema v3 strings are parsed (E10)', () => {
  it.each([1, 2])('accepts broken markers as literal text in a v%i book', (version) => {
    const blocks: Json[] =
      version === 1
        ? [{ text: '**never closed *and \\' }]
        : [{ text: '**never closed' }, { type: 'verse', parts: ['*a', 'b****'] }];
    expect(parse(doc(blocks, version)).ok).toBe(true);
  });

  it('is refused as unsupported by a reader that reads up to v2', () => {
    const error = errorOf(doc([{ text: '**bold**' }]), { min: 1, max: 2 });
    expect(error).toEqual({ kind: 'schema-version-unsupported', version: 3, min: 1, max: 2 });
  });
});

describe('limits count the raw string (ADR 0037)', () => {
  const max = CONTENT_LIMITS_V2.verseTextLength;
  // `**x**` repeated: every marker counts toward the limit.
  const exactly = (length: number) => {
    const unit = '**x** ';
    const units = unit.repeat(Math.floor((length - 5) / unit.length));
    return units + 'a'.repeat(length - 5 - units.length) + '**y**';
  };

  it('accepts a verse text of exactly the limit, markers included', () => {
    const text = exactly(max);
    expect(text).toHaveLength(max);
    expect(parse(doc([{ type: 'verse', text }])).ok).toBe(true);
  });

  it('refuses one character more', () => {
    const text = exactly(max) + 'z';
    expect(errorOf(doc([{ type: 'verse', text }]))).toMatchObject({ code: 'too-long' });
  });

  it('accepts a 32-character label with an asterisk (plain)', () => {
    const label = '*' + 'a'.repeat(CONTENT_LIMITS_V2.labelLength - 1);
    expect(parse(doc([{ type: 'verse', label, text: 'x' }])).ok).toBe(true);
  });
});
