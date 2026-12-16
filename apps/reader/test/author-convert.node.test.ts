// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTENT_LIMITS_V2, CONTENT_LIMITS_V3 } from '../src/content/limits.js';
import { parseContentText } from '../src/content/parse.js';
import { MAX_INPUT_BYTES } from '../tools/author/cli.js';
import { MAX_ERRORS, convertVerseText } from '../tools/author/convert.js';
import { parseVerseText } from '../tools/author/syntax.js';

const root = join(import.meta.dirname, '..');
const fixture = (name: string) =>
  readFileSync(join(root, 'test', 'fixtures', 'author', name), 'utf8');
const char = (code: number) => String.fromCodePoint(code);

const FIXTURES = [
  'verses-he.txt',
  'psalm-23-kjv.txt',
  'psalm-23-mixed.txt',
  'psalm-136-repeat.txt',
  'emphasis-mixed.txt',
];

function converted(text: string): string {
  const result = convertVerseText(text);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.json;
}

/** Every text value of a converted document: title, flag labels, block text, parts, labels. */
function textValues(json: string): string[] {
  const doc = JSON.parse(json) as {
    title?: string;
    flags?: { label: string }[];
    pages: { blocks: { text?: string; parts?: string[]; label?: string }[] }[];
  };
  const values: string[] = [];
  if (doc.title) values.push(doc.title);
  for (const flag of doc.flags ?? []) values.push(flag.label);
  for (const page of doc.pages) {
    for (const block of page.blocks) {
      if (block.text !== undefined) values.push(block.text);
      if (block.label !== undefined) values.push(block.label);
      values.push(...(block.parts ?? []));
    }
  }
  return values;
}

/** The detail the reader itself gives for the syntax step's document. */
function readerDetail(text: string): string {
  const result = parseContentText(JSON.stringify(parseVerseText(text).document));
  if (result.ok || result.error.kind !== 'invalid-content') throw new Error('expected a refusal');
  return result.error.detail;
}

describe('fixtures pass the reader (AC2, AC8)', () => {
  it.each(FIXTURES)('%s converts and the reader takes it unchanged', (name) => {
    const json = converted(fixture(name));
    const parsed = parseContentText(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.document).toStrictEqual(JSON.parse(json));
  });

  it.each(FIXTURES)('%s keeps every text value code unit for code unit', (name) => {
    const input = fixture(name);
    const values = textValues(converted(input));
    expect(values.length).toBeGreaterThan(5);
    for (const value of values) expect(input, value).toContain(value);
  });

  it('sets direction and language only from the header', () => {
    const rtl = JSON.parse(converted(fixture('verses-he.txt'))) as Record<string, unknown>;
    const ltr = JSON.parse(converted(fixture('psalm-23-kjv.txt'))) as Record<string, unknown>;
    const mixed = JSON.parse(converted(fixture('psalm-23-mixed.txt'))) as Record<string, unknown>;
    expect([rtl['dir'], rtl['lang']]).toEqual(['rtl', 'he']);
    expect([ltr['dir'], ltr['lang']]).toEqual(['ltr', 'en']);
    expect([mixed['dir'], mixed['lang']]).toEqual(['rtl', 'he']);
  });

  it('reproduces the verses sample, without its page of block-level dir/lang (Q7)', () => {
    const sample = JSON.parse(
      readFileSync(join(root, 'content', 'samples', 'verses-he.json'), 'utf8'),
    ) as { pages: unknown[] };
    sample.pages.splice(3, 1);
    expect(JSON.parse(converted(fixture('verses-he.txt')))).toStrictEqual(sample);
  });
});

describe('deterministic output (AC3)', () => {
  const input = [
    'title: T',
    'flag: m = M',
    'contentId: a/b',
    '!quotes',
    '',
    '# H',
    '[1] @m a | b',
    '',
  ].join('\n');

  it('writes fixed key order, 2-space indent and a trailing newline', () => {
    expect(converted(input)).toBe(
      [
        '{',
        '  "schemaVersion": 2,',
        '  "contentId": "a/b",',
        '  "title": "T",',
        '  "quoteMarks": true,',
        '  "flags": [',
        '    {',
        '      "id": "m",',
        '      "label": "M"',
        '    }',
        '  ],',
        '  "pages": [',
        '    {',
        '      "blocks": [',
        '        {',
        '          "type": "heading",',
        '          "text": "H"',
        '        },',
        '        {',
        '          "type": "verse",',
        '          "label": "1",',
        '          "parts": [',
        '            "a",',
        '            "b"',
        '          ],',
        '          "when": "m"',
        '        }',
        '      ]',
        '    }',
        '  ]',
        '}',
        '',
      ].join('\n'),
    );
  });

  it.each(FIXTURES)('%s gives identical bytes twice', (name) => {
    expect(converted(fixture(name))).toBe(converted(fixture(name)));
  });

  it('gives the same output for LF, CRLF, CR and a leading BOM', () => {
    const text = fixture('verses-he.txt').replace(/\r\n?/g, '\n');
    const lf = converted(text);
    expect(converted(text.replace(/\n/g, '\r\n'))).toBe(lf);
    expect(converted(text.replace(/\n/g, '\r'))).toBe(lf);
    expect(converted(`${char(0xfeff)}${text}`)).toBe(lf);
  });

  it('does not depend on the order of the header lines', () => {
    const reordered = [
      '!quotes',
      'contentId: a/b',
      'flag: m = M',
      'title: T',
      '',
      '# H',
      '[1] @m a | b',
    ];
    expect(converted(reordered.join('\n'))).toBe(converted(input));
  });
});

describe('errors (AC6, AC7)', () => {
  it('returns every syntax error and no output', () => {
    const result = convertVerseText('contentId: a/b\n\n[x\n!bold y\n#z\n');
    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty('json');
    if (!result.ok) expect(result.errors.map((e) => e.line)).toEqual([3, 4, 5]);
  });

  it(`caps the list at ${MAX_ERRORS} errors plus "and N more"`, () => {
    const result = convertVerseText(`contentId: a/b\n\n${'#x\n'.repeat(MAX_ERRORS + 25)}`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toHaveLength(MAX_ERRORS + 1);
    expect(result.errors[MAX_ERRORS]).toEqual({ line: null, message: 'and 25 more errors' });
  });

  it.each([
    ['an undeclared @flag', 'contentId: a/b\nflag: m = M\n\nv\n@other v', 5],
    ['a bidi control in a label', `contentId: a/b\n\n[a${char(0x202e)}b] v`, 3],
    ['a bidi control in a flag label', `contentId: a/b\nflag: m = a${char(0x2067)}b\n\n@m v`, 2],
    ['a duplicate flag ID', 'contentId: a/b\nflag: m = M\nflag: m = N\n\n@m v', 3],
    ['a bad flag ID', 'contentId: a/b\nflag: M! = M\n\nv', 2],
    [
      'a too-long instruction',
      `contentId: a/b\n\nv\n> ${'a'.repeat(CONTENT_LIMITS_V2.instructionLength + 1)}`,
      4,
    ],
    [
      'a too-long label',
      `contentId: a/b\n\n[${'a'.repeat(CONTENT_LIMITS_V2.labelLength + 1)}] v`,
      3,
    ],
    ['a lone surrogate in text', `contentId: a/b\n\nv\na${String.fromCharCode(0xd800)}b`, 4],
    ['a lone surrogate in a part', `contentId: a/b\n\na | b${String.fromCharCode(0xdc00)}`, 3],
    [
      'too many blocks on a page',
      `contentId: a/b\n\n!justify\n${'v\n'.repeat(CONTENT_LIMITS_V2.blocksPerPage + 1)}`,
      3,
    ],
  ])("maps %s to its line with the reader's own detail", (_name, text, line) => {
    const result = convertVerseText(text);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([{ line, message: readerDetail(text) }]);
  });

  it.each([
    ['a missing contentId', 'title: T\n\nv'],
    ['a bad contentId', 'contentId: Not/Valid!\n\nv'],
    ['a bad dir', 'contentId: a/b\ndir: up\n\nv'],
    ['a bad lang', 'contentId: a/b\nlang: 1\n\nv'],
  ])("reports %s as a header problem with the reader's detail", (_name, text) => {
    const result = convertVerseText(text);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([{ line: null, message: `header: ${readerDetail(text)}` }]);
  });

  it('never alters what the reader refuses (AC7, security C8)', () => {
    const text = `contentId: a/b\n\n[a${char(0x200f)}] v`;
    const doc = parseVerseText(text).document;
    expect(doc.pages[0]!.blocks[0]!.label).toBe(`a${char(0x200f)}`);
    expect(convertVerseText(text).ok).toBe(false);
  });

  it(`caps warnings at ${MAX_ERRORS} plus "and N more"`, () => {
    const result = convertVerseText(
      `contentId: a/b\n\n${`a${char(0x7)}\n`.repeat(MAX_ERRORS + 3)}`,
    );
    expect(result.warnings).toHaveLength(MAX_ERRORS + 1);
    expect(result.warnings[MAX_ERRORS]).toEqual({ line: null, message: 'and 3 more warnings' });
  });

  it('keeps warnings with the result', () => {
    const result = convertVerseText(`contentId: a/b\nlang: he\ndir: ltr\n\na${char(0x1b)}b`);
    expect(result.ok).toBe(true);
    expect(result.warnings.map((w) => w.line)).toEqual([3, 5]);
  });
});

describe('prototype keys are data, not structure (security C6)', () => {
  it.each([
    ['contentId: a/b\nflag: __proto__ = x\n\nv'],
    ['contentId: a/b\n\n@__proto__ text'],
    ['contentId: a/b\n\n@constructor text'],
  ])('%j gives a reader error, never a crash', (text) => {
    const result = convertVerseText(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]!.line).not.toBeNull();
  });
});

describe('linear work on a cap-sized input (security C7)', () => {
  const cap = MAX_INPUT_BYTES;

  it('handles one very long line', () => {
    const result = convertVerseText(`contentId: a/b\n\n${'a'.repeat(cap - 20)}`);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]!.line).toBe(3);
  });

  it('handles many short lines', () => {
    const result = convertVerseText(`contentId: a/b\n\n${'a\n'.repeat((cap - 20) / 2)}`);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]!.message).toContain('blocks');
  });

  it('handles many short syntax errors', () => {
    const result = convertVerseText(`contentId: a/b\n\n${'#\n'.repeat((cap - 20) / 2)}`);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toHaveLength(MAX_ERRORS + 1);
  });
});

describe('repeat counts pass the #124 parser (AC12)', () => {
  it('writes repeat on the counted verses of the psalm 136 fixture', () => {
    const json = converted(fixture('psalm-136-repeat.txt'));
    expect(parseContentText(json).ok).toBe(true);
    const doc = JSON.parse(json) as { pages: { blocks: { repeat?: number }[] }[] };
    const counts = doc.pages.flatMap((page) => page.blocks.map((block) => block.repeat));
    expect(counts).toEqual([undefined, undefined, 3, undefined, undefined, undefined, 7]);
  });

  it.each([
    ['x1', 'contentId: a/b\n\nv\nx1 v', 4],
    ['x1001', 'contentId: a/b\n\nx1001 v', 3],
    [
      'one counted verse too many',
      `contentId: a/b\n\n${'x2 v\n'.repeat(CONTENT_LIMITS_V2.countedVerses + 1)}`,
      3 + CONTENT_LIMITS_V2.countedVerses,
    ],
  ])("maps %s to its line with the reader's own detail", (_name, text, line) => {
    const result = convertVerseText(text);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([{ line, message: readerDetail(text) }]);
  });
});

describe('inline emphasis through the aid (#186, ADR 0037 E1)', () => {
  const V2_FIXTURES = FIXTURES.filter((name) => name !== 'emphasis-mixed.txt');

  it('writes a v3 book the reader takes unchanged, strings as written', () => {
    const input = fixture('emphasis-mixed.txt');
    const result = convertVerseText(input);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    const doc = JSON.parse(result.json) as {
      schemaVersion: number;
      pages: { blocks: { text?: string; parts?: string[] }[] }[];
    };
    expect(doc.schemaVersion).toBe(3);
    const parsed = parseContentText(result.json);
    expect(parsed.ok).toBe(true);
    const texts = doc.pages.flatMap((page) => page.blocks.flatMap((b) => b.parts ?? [b.text]));
    expect(texts).toContain('**הרוח** נושבת *בין* העצים');
    expect(texts).toContain('הגשם יורד \\*בשקט\\* על האבנים');
    expect(texts).toContain('\\*כוכבית* בתחילת השורה');
    expect(texts).toContain('Rain falls on 2 * 3 stones\\[^n1].');
    // The only warning is the instruction with emphasis markers (plain, C1).
    expect(result.warnings).toEqual([
      {
        line: 9,
        message: 'instruction is plain text: "*" is shown as written, not as emphasis.',
      },
    ]);
  });

  it.each(V2_FIXTURES)('%s still converts to schema 2 with no new warning', (name) => {
    const result = convertVerseText(fixture(name));
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect((JSON.parse(result.json) as { schemaVersion: number }).schemaVersion).toBe(2);
    expect(result.warnings.map((w) => w.message).join('\n')).not.toContain('schema');
  });

  it('gives the same bytes with "schema: 2" as without it', () => {
    const text = fixture('verses-he.txt');
    expect(converted(text.replace('\n', '\nschema: 2\n'))).toBe(converted(text));
  });

  it('refuses a marker with no note on its line, before the reader runs (#194 AC7)', () => {
    const result = convertVerseText('contentId: a/b\nschema: 3\n\nRain[^rain] falls.\n');
    expect(result).toEqual({
      ok: false,
      errors: [
        {
          line: 4,
          message:
            '[^rain] points to no note on this page. Add a note with id "rain" or remove the marker.',
        },
      ],
      warnings: [],
    });
  });

  it('refuses a broken marker with its line, before the reader runs', () => {
    const result = convertVerseText('contentId: a/b\nschema: 3\n\nok\nThe **wind\n');
    expect(result).toEqual({
      ok: false,
      errors: [
        {
          line: 5,
          message:
            '"**" at character 5 is never closed. Close it with "**", or write \\*\\* for literal asterisks.',
        },
      ],
      warnings: [],
    });
  });
});

describe('page notes through the reader (#194)', () => {
  const NOTE_FIXTURES = ['notes-he.txt', 'notes-en.txt'];
  const V3 = 'contentId: a/b\nschema: 3\n\n';

  it.each(NOTE_FIXTURES)('%s converts and the reader takes it unchanged (AC13)', (name) => {
    const json = converted(fixture(name));
    const parsed = parseContentText(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.document).toStrictEqual(JSON.parse(json));
  });

  it.each(NOTE_FIXTURES)('%s keeps every note value code unit for code unit', (name) => {
    const input = fixture(name);
    const doc = JSON.parse(converted(input)) as {
      pages: { notes?: { id: string; title: string; text: string }[] }[];
    };
    const notes = doc.pages.flatMap((page) => page.notes ?? []);
    expect(notes.length).toBeGreaterThan(1);
    for (const note of notes) {
      expect(input).toContain(`^${note.id} ${note.title} | ${note.text}`);
    }
  });

  it('writes the RTL fixture: same id on two pages, unreferenced note warned (AC2, AC10)', () => {
    const result = convertVerseText(fixture('notes-he.txt'));
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    const doc = JSON.parse(result.json) as {
      dir: string;
      pages: { notes: { id: string; title: string }[] }[];
    };
    expect(doc.dir).toBe('rtl');
    expect(doc.pages.map((page) => page.notes.map((note) => note.id))).toEqual([
      ['ruach', 'tzel'],
      ['ruach'],
    ]);
    expect(result.warnings).toEqual([
      {
        line: 11,
        message:
          'note "tzel" is not referenced on this page; check its id or add [^tzel] to a verse',
      },
    ]);
  });

  it('writes the LTR fixture: a marker in each half, a "\\^" verse, no warning (AC1, AC14)', () => {
    const result = convertVerseText(fixture('notes-en.txt'));
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.warnings).toEqual([]);
    const doc = JSON.parse(result.json) as {
      pages: { blocks: { text?: string; parts?: string[] }[] }[];
    };
    const [, twoPart, caret] = doc.pages[0]!.blocks;
    expect(twoPart!.parts).toEqual([
      'The path[^path] turns left',
      'at the bridge[^bridge] by the mill',
    ]);
    expect(caret!.text).toMatch(/^\^ marks a note line/);
  });

  it('gives the same bytes for the same input (AC3)', () => {
    expect(converted(fixture('notes-he.txt'))).toBe(converted(fixture('notes-he.txt')));
  });

  // SHA-256 of each output as written before #194 (a4a9a5f): byte-identical (AC4, Q4).
  it.each<[string, string]>([
    ['verses-he.txt', '19b8a6af93e0684ded14c0691606e5191cd96fdc3bc569d40a83036c8a5e1243'],
    ['psalm-23-kjv.txt', '1e2385cf56f1a1ea2d2a89a46c0d60a36b8392af4c3f30b01e00656fc9ca966f'],
    ['psalm-23-mixed.txt', '2609cdec59fe2edd3ce5e7b393aeb0b85e716a9b216c9a43de9969e999087d41'],
    ['psalm-136-repeat.txt', '6fd59d89a92d8ca15258261c83f2cf12d0c3631b36ef7f7e77bda0fc7181875e'],
    ['emphasis-mixed.txt', '41dc78e96de1183ad79200df4008998d0e76826146cb21f297c1e6ab12fd776d'],
  ])('%s converts to the same bytes as before notes (AC4)', (name, sha256) => {
    const json = converted(fixture(name));
    expect(createHash('sha256').update(json).digest('hex')).toBe(sha256);
    expect(json).not.toContain('"notes"');
  });

  it.each<[string, string, number]>([
    ['a bad note ID', 'A\n^-bad Title | Text.', 5],
    [
      'a title over the limit',
      `A[^n]\n^n ${'t'.repeat(CONTENT_LIMITS_V3.noteTitleLength + 1)} | x`,
      5,
    ],
    [
      'a text over the limit',
      `A[^n]\n^n T | ${'x'.repeat(CONTENT_LIMITS_V3.noteTextLength + 1)}`,
      5,
    ],
    ['a bidi control in a title', `A[^n]\nB\n^n T${String.fromCodePoint(0x202e)} | x`, 6],
  ])('maps the reader refusing %s to the note line (AC9)', (_what, body, line) => {
    const text = V3 + body;
    const result = convertVerseText(text);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([{ line, message: readerDetail(text) }]);
  });

  it('maps more notes than the reader allows to the page line', () => {
    const count = CONTENT_LIMITS_V3.notesPerPage + 1;
    const markers = Array.from({ length: count }, (_, i) => `[^n${i}]`).join(' ');
    const notes = Array.from({ length: count }, (_, i) => `^n${i} T | x`).join('\n');
    const text = `${V3}A\n---\nB ${markers}\n${notes}`;
    const result = convertVerseText(text);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([{ line: 5, message: readerDetail(text) }]);
    expect(result.errors[0]!.message).toBe(`has more than ${CONTENT_LIMITS_V3.notesPerPage} notes`);
  });

  it('defines no note limit or id shape in the aid (AC13)', () => {
    const source = readFileSync(join(root, 'tools', 'author', 'notes.ts'), 'utf8');
    expect(source).not.toMatch(/\b(20|32|80|2000)\b/);
    expect(source).not.toMatch(/NOTE_ID_PATTERN|RegExp|new RegExp|\/\^\[/);
  });
});

describe('counted sections through the reader (#195)', () => {
  const SECTION_FIXTURES = ['sections-en.txt', 'sections-he.txt'];
  const V3 = 'contentId: a/b\nschema: 3\nflag: late = L\n\n';

  type Leaf = { type: string; text?: string; parts?: string[]; label?: string };
  type Block = Leaf & { repeat?: number; when?: string; blocks?: Leaf[] };
  type Doc = {
    dir: string;
    pages: { blocks: Block[]; notes?: { id: string }[] }[];
  };
  const leafValues = (block: Leaf) => [
    ...(block.text === undefined ? [] : [block.text]),
    ...(block.label === undefined ? [] : [block.label]),
    ...(block.parts ?? []),
  ];

  it.each(SECTION_FIXTURES)('%s converts and the reader takes it unchanged (AC15)', (name) => {
    const json = converted(fixture(name));
    const parsed = parseContentText(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.document).toStrictEqual(JSON.parse(json));
  });

  it.each(SECTION_FIXTURES)('%s gives identical bytes twice (AC2)', (name) => {
    expect(converted(fixture(name))).toBe(converted(fixture(name)));
  });

  it.each(SECTION_FIXTURES)('%s keeps every text value code unit for code unit', (name) => {
    const input = fixture(name);
    const doc = JSON.parse(converted(input)) as Doc;
    const values = doc.pages.flatMap((page) =>
      page.blocks.flatMap((block) => [
        ...leafValues(block),
        ...(block.blocks ?? []).flatMap(leafValues),
      ]),
    );
    expect(values.length).toBeGreaterThan(5);
    for (const value of values) expect(input, value).toContain(value);
  });

  it('writes the LTR fixture: two sections around a counted verse, a note, an escape (AC3, AC5)', () => {
    const result = convertVerseText(fixture('sections-en.txt'));
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.warnings).toEqual([]);
    const doc = JSON.parse(result.json) as Doc;
    expect(doc.dir).toBe('ltr');
    const [page] = doc.pages;
    expect(page!.blocks.map((b) => [b.type, b.repeat, b.label, b.when])).toEqual([
      ['heading', undefined, undefined, undefined],
      ['instruction', undefined, undefined, undefined],
      ['section', 3, 'The ferry round', undefined],
      ['verse', 2, '3', undefined],
      ['section', 4, 'Lantern round', 'dusk'],
      ['verse', undefined, undefined, undefined],
    ]);
    expect(page!.blocks[2]!.blocks!.map((b) => b.type)).toEqual(['heading', 'verse', 'verse']);
    expect(page!.blocks[4]!.blocks).toEqual([
      { type: 'instruction', text: 'Softly.' },
      { type: 'verse', label: '4', text: 'A lantern sways on the far pier.' },
      {
        type: 'verse',
        label: '5',
        text: 'The *light* falls on the water and the water carries it home.',
        justify: true,
      },
    ]);
    expect(page!.notes!.map((note) => note.id)).toEqual(['ferry']);
    expect(page!.blocks[5]!.text).toBe('::: this line starts with three colons.');
  });

  it('writes the RTL fixture: one section with a heading and a two-part verse (AC16)', () => {
    const doc = JSON.parse(converted(fixture('sections-he.txt'))) as Doc;
    expect(doc.dir).toBe('rtl');
    const section = doc.pages[0]!.blocks[1]!;
    expect(section).toMatchObject({ type: 'section', repeat: 7, label: 'סבב הגן' });
    expect(section.blocks!.map((b) => b.type)).toEqual(['heading', 'verse', 'verse']);
    expect(section.blocks![2]!.parts).toEqual(['העלים זזים', 'והענפים עונים להם.']);
  });

  it('writes a section in the key order type, repeat, label, when, blocks (AC2)', () => {
    expect(converted(`${V3}::: x2 @late | R\nA\n:::`)).toContain(
      [
        '        {',
        '          "type": "section",',
        '          "repeat": 2,',
        '          "label": "R",',
        '          "when": "late",',
        '          "blocks": [',
        '            {',
        '              "type": "verse",',
        '              "text": "A"',
        '            }',
        '          ]',
        '        }',
      ].join('\n'),
    );
  });

  // SHA-256 of each output as written before #195 (b9e10de): byte-identical (AC4).
  it.each<[string, string]>([
    ['notes-he.txt', '51eff63122b3149c2b69bffaf6c4ca4399d8d76b754b8d9f145331917cfc81bc'],
    ['notes-en.txt', 'd38acbd791dd1d1b0ed49b39f71633089092cf3b02f7ef8f3dc7c245a40f3ff0'],
  ])('%s converts to the same bytes as before sections (AC4)', (name, sha256) => {
    const json = converted(fixture(name));
    expect(createHash('sha256').update(json).digest('hex')).toBe(sha256);
    expect(json).not.toContain('"section"');
  });

  const counted = CONTENT_LIMITS_V3.countedVerses;
  it.each<[string, string, number]>([
    ['a repeat of 1', '::: x1\nA\n:::', 5],
    ['a repeat over the range', '::: x1001\nA\n:::', 5],
    [
      'a label over the limit',
      `A\n::: x2 | ${'a'.repeat(CONTENT_LIMITS_V3.sectionLabelLength + 1)}\nB\n:::`,
      6,
    ],
    ['a bidi control in the label', `::: x2 | A${char(0x202e)}\nB\n:::`, 5],
    ['an undeclared flag (AC12)', 'A\n::: x2 @nope\nB\n:::', 6],
    [
      'child text over the limit',
      `::: x2\nA\n${'v'.repeat(CONTENT_LIMITS_V3.verseTextLength + 1)}\n:::`,
      7,
    ],
    [
      'a child instruction over the limit',
      `::: x2\n> ${'i'.repeat(CONTENT_LIMITS_V3.instructionLength + 1)}\n:::`,
      6,
    ],
    [
      'one counted item too many, sections and verses together',
      `${'::: x2\nv\n:::\n'.repeat(counted / 2)}${'x2 v\n'.repeat(counted / 2 + 1)}`,
      5 + (counted / 2) * 3 + counted / 2,
    ],
    [
      'more blocks than the reader allows, counting children',
      `A\n---\nB\n::: x2\n${'c\n'.repeat(CONTENT_LIMITS_V3.blocksPerPage - 1)}:::`,
      6,
    ],
  ])(
    "maps the reader refusing %s to its line, with the reader's own detail (AC13)",
    (_what, body, line) => {
      const text = V3 + body;
      const result = convertVerseText(text);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.errors).toEqual([{ line, message: readerDetail(text) }]);
    },
  );

  it('defines no section limit in the aid (AC15)', () => {
    const source = readFileSync(join(root, 'tools', 'author', 'sections.ts'), 'utf8');
    expect(source).not.toMatch(/\b(80|256|1000|1001)\b/);
    expect(source).not.toMatch(/CONTENT_LIMITS/);
  });
});
