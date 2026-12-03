import { describe, expect, it } from 'vitest';
import { CONTENT_LIMITS_V2 } from '../src/content/limits.js';
import { parseContentText, parseContentValue } from '../src/content/parse.js';
import { FLAG_ID_PATTERN, contentSchemaV2, isFlagId } from '../src/content/schema-v2.js';
import { z } from '../src/content/zod.js';

type Json = Record<string, unknown>;
type Doc = Json & { flags?: Json[]; pages: (Json & { blocks: Json[] })[] };

/** A v2 document using every v2 field, as a plain JSON value tests can modify. */
function fullDoc(): Doc {
  return {
    schemaVersion: 2,
    contentId: 'acme/verses',
    title: 'Verses',
    lang: 'he',
    dir: 'rtl',
    firstWordEmphasis: true,
    quoteMarks: false,
    justify: true,
    flags: [
      { id: 'morning', label: 'בוקר' },
      { id: 'evening', label: 'ערב' },
    ],
    pages: [
      {
        quoteMarks: true,
        blocks: [
          { type: 'heading', text: 'מזמור' },
          { type: 'instruction', text: 'אומרים:', when: 'morning' },
          { type: 'verse', label: 'א', text: 'שיר המעלות' },
          { type: 'verse', parts: ['הודו לה׳ כי טוב', 'כי לעולם חסדו'], justify: false },
          { text: 'paragraph', dir: 'ltr', lang: 'en', when: 'evening' },
        ],
      },
      {
        dir: 'ltr',
        lang: 'en',
        firstWordEmphasis: false,
        justify: false,
        blocks: [
          {
            type: 'verse',
            label: '1',
            parts: ['The LORD is my shepherd?', 'I shall not want.'],
            firstWordEmphasis: true,
            quoteMarks: true,
            dir: 'auto',
          },
        ],
      },
    ],
  };
}

function minimalDoc(): Doc {
  return { schemaVersion: 2, contentId: 'a/b', pages: [{ blocks: [{ text: '' }] }] };
}

function parse(doc: unknown) {
  return parseContentText(JSON.stringify(doc));
}

function errorOf(doc: unknown) {
  const result = parse(doc);
  if (result.ok) throw new Error('expected a refusal');
  return result.error;
}

function withDoc(change: (doc: Doc) => void): Doc {
  const doc = fullDoc();
  change(doc);
  return doc;
}

function block(doc: Doc, page: number, index: number): Json {
  return doc.pages[page]!.blocks[index]!;
}

describe('content schema v2: accepted files (AC1)', () => {
  it('accepts a minimal v2 file', () => {
    expect(parse(minimalDoc()).ok).toBe(true);
  });

  it('accepts every v2 field and keeps the value as written (C3)', () => {
    const result = parse(fullDoc());
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.document).toEqual(fullDoc());
  });

  it('accepts a declared flag no block uses (design F2 2c)', () => {
    const doc = minimalDoc();
    doc.flags = [{ id: 'unused', label: 'Unused' }];
    expect(parse(doc).ok).toBe(true);
  });

  it('accepts v1 blocks unchanged in a v2 file', () => {
    const doc = minimalDoc();
    doc.pages[0]!.blocks = [{ text: 'a', type: 'paragraph', dir: 'auto', lang: 'en' }];
    expect(parse(doc).ok).toBe(true);
  });

  it('is built with JIT off (C7)', () => {
    expect(contentSchemaV2).toBeDefined();
    expect(z.config().jitless).toBe(true);
  });
});

describe('content schema v2: strict (AC3, C4)', () => {
  it.each<[string, (doc: Doc) => void]>([
    ['document', (d) => (d['extra'] = 1)],
    ['page', (d) => (d.pages[0]!['id'] = 'p')],
    ['block', (d) => (block(d, 0, 0)['style'] = 'bold')],
    ['flag', (d) => (d.flags![0]!['dir'] = 'rtl')],
  ])('refuses an unknown field at %s level', (_level, change) => {
    expect(errorOf(withDoc(change))).toMatchObject({ code: 'unknown-field' });
  });

  it.each(['__proto__', 'constructor', 'prototype'])(
    'refuses an own %s key at every v2 level',
    (key) => {
      const base = JSON.stringify(fullDoc());
      const texts = [
        base.replace('{"schemaVersion":2', `{"${key}":{"x":1},"schemaVersion":2`),
        base.replace('{"quoteMarks":true,', `{"${key}":{"x":1},"quoteMarks":true,`),
        base.replace('{"type":"heading"', `{"${key}":{"x":1},"type":"heading"`),
        base.replace('{"id":"morning"', `{"${key}":{"x":1},"id":"morning"`),
      ];
      for (const text of texts) {
        expect(text).not.toBe(base);
        expect(parseContentText(text)).toMatchObject({
          ok: false,
          error: { code: 'unknown-field', detail: `unknown field "${key}"` },
        });
      }
      expect(({} as Json)['x']).toBeUndefined();
    },
  );

  it.each<[string, Json]>([
    ['label on a paragraph', { text: 'a', label: '1' }],
    ['parts on a heading', { type: 'heading', text: 'a', parts: ['a', 'b'] }],
    ['justify on a paragraph', { text: 'a', justify: true }],
    ['quoteMarks on an instruction', { type: 'instruction', text: 'a', quoteMarks: true }],
    ['firstWordEmphasis on a heading', { type: 'heading', text: 'a', firstWordEmphasis: true }],
    ['label on an instruction', { type: 'instruction', text: 'a', label: '1' }],
  ])('refuses a field not allowed for the block type: %s', (_name, value) => {
    const doc = minimalDoc();
    doc.pages[0]!.blocks = [value];
    expect(errorOf(doc)).toMatchObject({ code: 'unknown-field', path: 'Page 1, block 1' });
  });

  it('refuses an unknown block type', () => {
    const doc = minimalDoc();
    doc.pages[0]!.blocks = [{ type: 'stanza', text: 'a' }];
    expect(errorOf(doc)).toMatchObject({
      code: 'invalid-value',
      detail: 'unknown block type "stanza"',
    });
  });
});

describe('content schema v2: malformed files (AC3, architecture section 5)', () => {
  const verse = (fields: Json): Doc => {
    const doc = minimalDoc();
    doc.pages[0]!.blocks = [{ type: 'verse', ...fields }];
    return doc;
  };

  it('a verse with neither text nor parts is missing its text', () => {
    expect(errorOf(verse({ label: 'א' }))).toEqual({
      kind: 'invalid-content',
      path: 'Page 1, block 1',
      code: 'missing-field',
      detail: 'missing text',
    });
  });

  it('a verse with both text and parts is an invalid value', () => {
    expect(errorOf(verse({ text: 'a', parts: ['a', 'b'] }))).toMatchObject({
      code: 'invalid-value',
    });
  });

  it.each<[string, unknown]>([
    ['one string', ['a']],
    ['three strings', ['a', 'b', 'c']],
    ['a string', 'ab'],
    ['a number in it', ['a', 2]],
    ['an object', { a: 'b' }],
  ])('parts as %s is the wrong type', (_name, parts) => {
    expect(errorOf(verse({ parts }))).toMatchObject({ code: 'wrong-type' });
  });

  it.each<[string, [string, string], string]>([
    ['empty first half', ['', 'b'], 'part 1'],
    ['blank first half', ['  \n', 'b'], 'part 1'],
    ['blank second half', ['a', '\t '], 'part 2'],
  ])('a verse with an %s is empty', (_name, parts, which) => {
    const error = errorOf(verse({ parts }));
    expect(error).toMatchObject({ code: 'empty' });
    expect(error).toHaveProperty('detail', `${which} is empty`);
  });

  it('an empty label is empty', () => {
    expect(errorOf(verse({ label: '', text: 'a' }))).toMatchObject({
      code: 'empty',
      detail: 'label is empty',
    });
  });

  it('an empty verse text is empty', () => {
    expect(errorOf(verse({ text: '' }))).toMatchObject({ code: 'empty' });
  });

  it.each<[string, Json]>([
    ['paragraph', { text: undefined }],
    ['heading', { type: 'heading' }],
    ['instruction', { type: 'instruction' }],
  ])('a %s without text is missing its text (L2)', (_name, value) => {
    const doc = minimalDoc();
    doc.pages[0]!.blocks = [JSON.parse(JSON.stringify(value)) as Json];
    expect(errorOf(doc)).toMatchObject({ code: 'missing-field', detail: 'missing text' });
  });

  it('an empty instruction is empty', () => {
    const doc = minimalDoc();
    doc.pages[0]!.blocks = [{ type: 'instruction', text: '' }];
    expect(errorOf(doc)).toMatchObject({ code: 'empty' });
  });

  it('empty flags are empty', () => {
    const doc = minimalDoc();
    doc.flags = [];
    expect(errorOf(doc)).toEqual({
      kind: 'invalid-content',
      path: '',
      code: 'empty',
      detail: 'has no flags',
    });
  });

  it('a duplicate flag ID is an invalid value', () => {
    const doc = minimalDoc();
    doc.flags = [
      { id: 'a', label: 'A' },
      { id: 'a', label: 'B' },
    ];
    expect(errorOf(doc)).toEqual({
      kind: 'invalid-content',
      path: 'flag 2',
      code: 'invalid-value',
      detail: 'duplicate flag "a"',
    });
  });

  it('a when naming an undeclared flag is an invalid value', () => {
    const doc = fullDoc();
    block(doc, 0, 1)['when'] = 'noon';
    expect(errorOf(doc)).toEqual({
      kind: 'invalid-content',
      path: 'Page 1, block 2',
      code: 'invalid-value',
      detail: 'unknown flag "noon"',
    });
  });

  it('a when in a file without flags is an invalid value', () => {
    const doc = minimalDoc();
    doc.pages[0]!.blocks = [{ text: 'a', when: 'morning' }];
    expect(errorOf(doc)).toMatchObject({ code: 'invalid-value', detail: 'unknown flag "morning"' });
  });

  it.each(['__proto__', 'toString', 'constructor', 'hasOwnProperty'])(
    'a when of %s is never found by a prototype lookup (C4)',
    (when) => {
      const doc = fullDoc();
      block(doc, 0, 1)['when'] = when;
      expect(errorOf(doc)).toMatchObject({ code: 'invalid-value' });
    },
  );

  it('quotes an unknown flag truncated to 40 characters (C7)', () => {
    const doc = fullDoc();
    block(doc, 0, 1)['when'] = 'x'.repeat(32);
    expect(errorOf(doc)).toMatchObject({ detail: `unknown flag "${'x'.repeat(32)}"` });
  });

  it.each([
    ['uppercase', 'Morning'],
    ['leading dash', '-a'],
    ['trailing dash', 'a-'],
    ['space', 'a b'],
    ['dot', 'a.b'],
    ['unicode', 'בוקר'],
  ])('refuses a flag ID with %s', (_name, id) => {
    const doc = minimalDoc();
    doc.flags = [{ id, label: 'x' }];
    expect(errorOf(doc)).toMatchObject({ code: 'invalid-value', path: 'flag 1' });
  });

  it('refuses a non-boolean option', () => {
    const doc = fullDoc();
    doc['justify'] = 'yes';
    expect(errorOf(doc)).toMatchObject({
      code: 'wrong-type',
      detail: 'justify must be true or false, not a string',
    });
  });

  it.each<[string, (doc: Doc) => void]>([
    ['verse label', (d) => (block(d, 0, 2)['label'] = '\ud800')],
    ['verse text', (d) => (block(d, 0, 2)['text'] = 'a\udc00')],
    ['first half', (d) => (block(d, 0, 3)['parts'] = ['\ud800', 'b'])],
    ['second half', (d) => (block(d, 0, 3)['parts'] = ['a', 'b\udfff'])],
    ['instruction', (d) => (block(d, 0, 1)['text'] = '\ud800:')],
    ['flag label', (d) => (d.flags![0]!['label'] = '\udc00')],
  ])('refuses a lone surrogate in the %s (C6)', (_name, change) => {
    expect(errorOf(withDoc(change))).toMatchObject({ code: 'invalid-text' });
  });

  it.each(['\u061C', '\u200E', '\u200F', '\u202A', '\u202B', '\u202C', '\u202D', '\u202E'])(
    'refuses the bidi control U+%s in a verse label and a flag label (L4)',
    (char) => {
      const inLabel = withDoc((d) => (block(d, 0, 2)['label'] = `1${char}`));
      expect(errorOf(inLabel)).toMatchObject({
        code: 'invalid-text',
        detail: 'label contains a bidi control character',
      });
      const inFlag = withDoc((d) => (d.flags![1]!['label'] = `${char}ערב`));
      expect(errorOf(inFlag)).toMatchObject({ code: 'invalid-text', path: 'flag 2' });
    },
  );

  it.each(['2066', '2067', '2068', '2069'])(
    'refuses the isolate control U+%s in a verse label and a flag label (L4)',
    (hex) => {
      const char = String.fromCodePoint(Number.parseInt(hex, 16));
      expect(errorOf(withDoc((d) => (block(d, 0, 2)['label'] = char)))).toMatchObject({
        code: 'invalid-text',
      });
      const inFlag = withDoc((d) => (d.flags![1]!['label'] = `${char}\u05e2\u05e8\u05d1`));
      expect(errorOf(inFlag)).toMatchObject({ code: 'invalid-text', path: 'flag 2' });
    },
  );

  it('keeps bidi controls allowed in body text (L4)', () => {
    const doc = withDoc((d) => {
      block(d, 0, 2)['text'] = 'a\u200Fb\u202Bc\u202C';
      block(d, 0, 3)['parts'] = ['a\u2067b\u2069', 'c\u200E'];
      block(d, 0, 1)['text'] = '\u061Cx';
    });
    expect(parse(doc).ok).toBe(true);
  });
});

describe('content schema v2: never throws on malformed structure (L1, C5)', () => {
  const cases: [string, (doc: Doc) => void][] = [
    ['flags not a list', (d) => ((d as Json)['flags'] = 5)],
    ['flags an object', (d) => ((d as Json)['flags'] = { id: 'a' })],
    ['a flag not an object', (d) => (d.flags![0] = 'morning' as unknown as Json)],
    ['a flag null', (d) => (d.flags![0] = null as unknown as Json)],
    ['parts not a list', (d) => (block(d, 0, 3)['parts'] = 'ab')],
    ['a block not an object, with when elsewhere', (d) => (d.pages[0]!.blocks[0] = 7 as never)],
    ['a broken page and a when', (d) => (d.pages[1] = 'page' as never)],
    ['pages not a list', (d) => (d.pages = {} as never)],
    ['when not a string', (d) => (block(d, 0, 1)['when'] = 5)],
    ['when a list', (d) => (block(d, 0, 1)['when'] = ['morning'])],
    ['a flag id not a string', (d) => (d.flags![0]!['id'] = 1)],
    ['type not a string', (d) => (block(d, 0, 0)['type'] = {})],
  ];

  it.each(cases)('%s: ok false, no throw', (_name, change) => {
    const doc = withDoc(change);
    let result: ReturnType<typeof parseContentValue> | undefined;
    expect(() => (result = parseContentValue(JSON.parse(JSON.stringify(doc))))).not.toThrow();
    expect(result?.ok).toBe(false);
  });
});

describe('content schema v2: limits at max and max + 1 (AC5, C13)', () => {
  const L = CONTENT_LIMITS_V2;

  it.each<[string, number, (doc: Doc, n: number) => void]>([
    ['verse label', L.labelLength, (d, n) => (block(d, 0, 2)['label'] = 'א'.repeat(n))],
    ['verse text', L.verseTextLength, (d, n) => (block(d, 0, 2)['text'] = 'x'.repeat(n))],
    ['first half', L.partLength, (d, n) => (block(d, 0, 3)['parts'] = ['x'.repeat(n), 'b'])],
    ['second half', L.partLength, (d, n) => (block(d, 0, 3)['parts'] = ['a', 'x'.repeat(n)])],
    ['instruction', L.instructionLength, (d, n) => (block(d, 0, 1)['text'] = 'x'.repeat(n))],
    ['flag label', L.flagLabelLength, (d, n) => (d.flags![0]!['label'] = 'x'.repeat(n))],
    [
      'flag ID',
      L.flagIdLength,
      (d, n) => {
        d.flags![0]!['id'] = 'a'.repeat(n);
        block(d, 0, 1)['when'] = 'a'.repeat(n);
      },
    ],
    ['when', L.flagIdLength, (d, n) => (block(d, 0, 1)['when'] = 'a'.repeat(n))],
    ['paragraph text', L.textLength, (d, n) => (block(d, 0, 4)['text'] = 'x'.repeat(n))],
  ])('%s', (name, max, set) => {
    const atMax = withDoc((d) => set(d, max));
    const over = withDoc((d) => set(d, max + 1));
    if (name === 'when') {
      // A 32-character `when` is checked against the declared flags.
      expect(errorOf(atMax)).toMatchObject({ code: 'invalid-value' });
    } else {
      expect(parse(atMax).ok).toBe(true);
    }
    expect(errorOf(over)).toMatchObject({ code: 'too-long' });
  });

  it('flags count', () => {
    const flags = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: i === 0 ? 'morning' : i === 1 ? 'evening' : `f${i}`,
        label: `F${i}`,
      }));
    expect(parse(withDoc((d) => (d.flags = flags(L.flags)))).ok).toBe(true);
    expect(errorOf(withDoc((d) => (d.flags = flags(L.flags + 1))))).toMatchObject({
      code: 'too-many',
      detail: `has more than ${L.flags} flags`,
    });
  });

  it('a 20 000-character when fails cheaply, quoted truncated', () => {
    const doc = withDoc((d) => (block(d, 0, 1)['when'] = 'w'.repeat(20_000)));
    const error = errorOf(doc);
    expect(error).toMatchObject({ code: 'too-long', path: 'Page 1, block 2' });
    expect(JSON.stringify(error).length).toBeLessThan(200);
  });

  it('checks a long flag ID by length (never reaching the pattern with it)', () => {
    expect(isFlagId('a'.repeat(L.flagIdLength))).toBe(true);
    expect(isFlagId('a'.repeat(L.flagIdLength + 1))).toBe(false);
    expect(isFlagId('a'.repeat(100_000))).toBe(false);
    expect(FLAG_ID_PATTERN.test('a'.repeat(L.flagIdLength + 1))).toBe(false);
  });
});

describe('content schema v2: verse repeat (#124 AC1, C11)', () => {
  const verse = (fields: Json): Doc => {
    const doc = minimalDoc();
    doc.pages[0]!.blocks = [{ type: 'verse', text: 'a', ...fields }];
    return doc;
  };

  it.each([CONTENT_LIMITS_V2.repeatMin, 7, CONTENT_LIMITS_V2.repeatMax])(
    'accepts repeat %i and keeps it as written',
    (repeat) => {
      const result = parse(verse({ repeat }));
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      expect(result.document.pages[0]!.blocks[0]).toEqual({ type: 'verse', text: 'a', repeat });
    },
  );

  it('accepts repeat on a verse with a label and parts', () => {
    const doc = minimalDoc();
    doc.pages[0]!.blocks = [{ type: 'verse', label: 'א', parts: ['a', 'b'], repeat: 3 }];
    expect(parse(doc).ok).toBe(true);
  });

  it('accepts 2.0 written in the file as the integer 2', () => {
    const text = JSON.stringify(verse({ repeat: 99 })).replace('"repeat":99', '"repeat":2.0');
    expect(text).toContain('2.0');
    const result = parseContentText(text);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.document.pages[0]!.blocks[0]).toMatchObject({ repeat: 2 });
  });

  it.each<[string, unknown, string]>([
    ['1 (below the minimum)', 1, 'invalid-value'],
    ['0', 0, 'invalid-value'],
    ['-3', -3, 'invalid-value'],
    ['1001 (above the maximum)', 1001, 'invalid-value'],
    ['2.5 (not an integer)', 2.5, 'wrong-type'],
    ['the string "3"', '3', 'wrong-type'],
    ['null', null, 'wrong-type'],
    ['true', true, 'wrong-type'],
    ['a list', [3], 'wrong-type'],
    ['an object', { n: 3 }, 'wrong-type'],
  ])('refuses repeat %s with a typed error', (_name, repeat, code) => {
    const error = errorOf(verse({ repeat }));
    expect(error).toMatchObject({ kind: 'invalid-content', path: 'Page 1, block 1', code });
    if (error.kind === 'invalid-content') expect(error.detail).toMatch(/^repeat /);
  });

  it('names the range in the error detail', () => {
    expect(errorOf(verse({ repeat: 1 }))).toMatchObject({ detail: 'repeat must be at least 2' });
    expect(errorOf(verse({ repeat: 1001 }))).toMatchObject({
      detail: 'repeat must be at most 1000',
    });
  });

  it.each<[string, Json]>([
    ['a paragraph', { text: 'a', repeat: 3 }],
    ['a heading', { type: 'heading', text: 'a', repeat: 3 }],
    ['an instruction', { type: 'instruction', text: 'a', repeat: 3 }],
  ])('refuses repeat on %s as an unknown field', (_name, value) => {
    const doc = minimalDoc();
    doc.pages[0]!.blocks = [value];
    expect(errorOf(doc)).toMatchObject({
      code: 'unknown-field',
      path: 'Page 1, block 1',
      detail: 'unknown field "repeat"',
    });
  });

  it('refuses repeat in a v1 file (strict v1 schema)', () => {
    const doc = {
      schemaVersion: 1,
      contentId: 'a/b',
      pages: [{ blocks: [{ text: 'a', repeat: 3 }] }],
    };
    expect(errorOf(doc)).toMatchObject({ code: 'unknown-field' });
  });

  /** `n` counted verses, at most 100 per page, each page starting with a heading. */
  function counted(n: number): Doc {
    const pages: Doc['pages'] = [];
    for (let i = 0; i < n; i += 100) {
      const blocks: Json[] = [{ type: 'heading', text: 'h' }];
      for (let k = i; k < Math.min(n, i + 100); k++) {
        blocks.push({ type: 'verse', text: `v${k}`, repeat: 2 });
      }
      pages.push({ blocks });
    }
    return { schemaVersion: 2, contentId: 'a/b', pages };
  }

  it('accepts 256 counted verses', () => {
    expect(parse(counted(CONTENT_LIMITS_V2.countedVerses)).ok).toBe(true);
  });

  it('refuses the 257th counted verse as too-many, with its path', () => {
    // The 257th verse is the 57th on page 3: block 58, after the heading.
    expect(errorOf(counted(CONTENT_LIMITS_V2.countedVerses + 1))).toEqual({
      kind: 'invalid-content',
      path: 'Page 3, block 58',
      code: 'too-many',
      detail: 'has more than 256 verses with repeat',
    });
  });

  it('does not count verses without repeat toward the cap', () => {
    const doc = counted(CONTENT_LIMITS_V2.countedVerses);
    doc.pages.push({ blocks: [{ type: 'verse', text: 'plain' }] });
    expect(parse(doc).ok).toBe(true);
  });

  it('never throws on a malformed repeat (C5)', () => {
    for (const repeat of [Number.NaN, Number.POSITIVE_INFINITY, -0, '', [], {}]) {
      const doc = verse({ repeat });
      expect(() => parseContentValue(doc)).not.toThrow();
      expect(parseContentValue(doc).ok).toBe(false);
    }
  });
});
