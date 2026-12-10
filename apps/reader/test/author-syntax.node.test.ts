// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CONTENT_LIMITS_V3 } from '../src/content/limits.js';
import {
  type AuthoredBlock,
  MAX_DIAGNOSTICS,
  parseVerseText,
  splitLines,
  trimSpaces,
} from '../tools/author/syntax.js';

const HEADER = 'contentId: samples/test\nlang: he\ndir: rtl\n\n';

/** Parses a body under a fixed three-line header plus the blank line (body starts on line 5). */
function body(text: string) {
  return parseVerseText(HEADER + text);
}

function blocks(text: string) {
  const result = body(text);
  expect(result.errors).toEqual([]);
  return result.document.pages.flatMap((page) => page.blocks);
}

function errorsOf(text: string) {
  return parseVerseText(text).errors;
}

const char = (code: number) => String.fromCodePoint(code);

describe('lines', () => {
  it('splits on LF, CRLF and CR and drops a leading BOM', () => {
    expect(splitLines(`${char(0xfeff)}a\r\nb\rc\nd`)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('trims only spaces and tabs', () => {
    expect(trimSpaces(` \t a${char(0xa0)} \t`)).toBe(`a${char(0xa0)}`);
  });
});

describe('header (AC1)', () => {
  it('sets every header key, in the fixed order whatever the input order', () => {
    const result = parseVerseText(
      [
        'flag: evening = ערב',
        'dir: rtl',
        '!quotes !no-justify',
        'lang: he',
        'title: תהילים: פסוקים',
        'flag: morning = בוקר',
        'contentId: samples/verses-he',
        '!first-word',
        '',
        'verse',
      ].join('\n'),
    );
    expect(result.errors).toEqual([]);
    expect(Object.keys(result.document)).toEqual([
      'schemaVersion',
      'contentId',
      'title',
      'lang',
      'dir',
      'firstWordEmphasis',
      'quoteMarks',
      'justify',
      'flags',
      'pages',
    ]);
    expect(result.document).toMatchObject({
      schemaVersion: 2,
      contentId: 'samples/verses-he',
      title: 'תהילים: פסוקים',
      lang: 'he',
      dir: 'rtl',
      firstWordEmphasis: true,
      quoteMarks: true,
      justify: false,
      flags: [
        { id: 'evening', label: 'ערב' },
        { id: 'morning', label: 'בוקר' },
      ],
    });
  });

  it('omits keys that are not set', () => {
    const result = parseVerseText('contentId: a/b\n\nverse');
    expect(result.document).toEqual({
      schemaVersion: 2,
      contentId: 'a/b',
      pages: [{ blocks: [{ type: 'verse', text: 'verse' }] }],
    });
  });

  it('passes header values through verbatim for the reader to judge', () => {
    const result = parseVerseText('contentId: Not Valid\nlang: x\ndir: up\n\nverse');
    expect(result.errors).toEqual([]);
    expect(result.document).toMatchObject({ contentId: 'Not Valid', lang: 'x', dir: 'up' });
  });

  it('maps each flag to its line', () => {
    const result = parseVerseText('contentId: a/b\nflag: a = A\nflag: b = B\n\nverse');
    expect(result.sourceMap.get('flag 1')).toBe(2);
    expect(result.sourceMap.get('flag 2')).toBe(3);
  });

  it.each([
    ['unknown key', 'contentId: a/b\nauthor: me\n\nv', 2, 'unknown header key "author"'],
    ['keys are case-sensitive', 'contentid: a/b\n\nv', 1, 'unknown header key "contentid"'],
    ['duplicate key', 'contentId: a/b\ncontentId: c/d\n\nv', 2, 'header "contentId" is set twice'],
    ['empty value', 'contentId: a/b\ntitle:\n\nv', 2, 'header "title" has no value'],
    ['flag without " = "', 'contentId: a/b\nflag: morning\n\nv', 2, 'flag: <id> = <label>'],
    ['unknown option', 'contentId: a/b\n!bold\n\nv', 2, 'unknown option "!bold"'],
    ['duplicate option', 'contentId: a/b\n!quotes\n!no-quotes\n\nv', 3, 'repeats an option'],
    [
      'missing blank line',
      'contentId: a/b\nאשא עיני אל ההרים\n',
      2,
      'did you forget the blank line after the header?',
    ],
  ])('reports %s', (_name, text, line, message) => {
    const errors = errorsOf(text);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.line).toBe(line);
    expect(errors[0]!.message).toContain(message);
  });

  it('reports a file with no body', () => {
    expect(errorsOf('contentId: a/b\n')).toEqual([
      { line: 2, message: expect.stringContaining('no verses') as string },
    ]);
    expect(errorsOf('contentId: a/b')).toEqual([
      { line: 1, message: expect.stringContaining('no verses') as string },
    ]);
  });

  it.each([['he'], ['he-IL'], ['yi'], ['ar'], ['fa'], ['ur'], ['HE']])(
    'warns when lang %s is set with dir: ltr',
    (lang) => {
      const result = parseVerseText(`contentId: a/b\nlang: ${lang}\ndir: ltr\n\nv`);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([
        { line: 3, message: expect.stringContaining('right-to-left') as string },
      ]);
    },
  );

  it.each([['lang: en\ndir: ltr'], ['lang: he\ndir: rtl'], ['dir: ltr']])(
    'does not warn for %j',
    (lines) => {
      expect(parseVerseText(`contentId: a/b\n${lines}\n\nv`).warnings).toEqual([]);
    },
  );
});

describe('body lines (AC1, AC4)', () => {
  it('makes a plain line a verse with text only', () => {
    expect(blocks('אשא עיני אל ההרים')).toEqual([{ type: 'verse', text: 'אשא עיני אל ההרים' }]);
  });

  it('makes headings and instructions', () => {
    expect(blocks('# שיר למעלות\n> קוראים בקול:')).toEqual([
      { type: 'heading', text: 'שיר למעלות' },
      { type: 'instruction', text: 'קוראים בקול:' },
    ]);
  });

  it('splits a two-part line without writing the separator', () => {
    expect(blocks('אשא עיני אל ההרים | מאין יבא עזרי')).toEqual([
      { type: 'verse', parts: ['אשא עיני אל ההרים', 'מאין יבא עזרי'] },
    ]);
  });

  it('keeps "|" without spaces as text and never splits headings or instructions', () => {
    expect(blocks('a|b\n# a | b\n> a | b')).toEqual([
      { type: 'verse', text: 'a|b' },
      { type: 'heading', text: 'a | b' },
      { type: 'instruction', text: 'a | b' },
    ]);
  });

  it('ignores blank lines and trims spaces and tabs around values', () => {
    expect(blocks('\n  \t\n\t # כותרת \t\n   פסוק   |   שני  \n')).toEqual([
      { type: 'heading', text: 'כותרת' },
      { type: 'verse', parts: ['פסוק', 'שני'] },
    ]);
  });

  it('makes pages at "---" and maps pages and blocks to lines', () => {
    const result = body('a\nb\n---\nc\n');
    expect(result.errors).toEqual([]);
    expect(result.document.pages).toEqual([
      {
        blocks: [
          { type: 'verse', text: 'a' },
          { type: 'verse', text: 'b' },
        ],
      },
      { blocks: [{ type: 'verse', text: 'c' }] },
    ]);
    expect([...result.sourceMap]).toEqual([
      ['Page 1, block 1', 5],
      ['Page 1, block 2', 6],
      ['Page 1', 5],
      ['Page 2, block 1', 8],
      ['Page 2', 7],
    ]);
  });
});

describe('modifiers (AC1)', () => {
  it('sets when, label and verse options in any order, in the fixed key order', () => {
    const lines = [
      '@evening [ו] !no-justify ה׳ ישמרך | ישמר את נפשך',
      '!quotes !first-word [ז] @evening ה׳ ישמרך | ישמר את נפשך',
    ];
    const [a, b] = blocks(lines.join('\n'));
    expect(a).toEqual({
      type: 'verse',
      label: 'ו',
      parts: ['ה׳ ישמרך', 'ישמר את נפשך'],
      when: 'evening',
      justify: false,
    });
    expect(Object.keys(b!)).toEqual([
      'type',
      'label',
      'parts',
      'when',
      'firstWordEmphasis',
      'quoteMarks',
    ]);
  });

  it('takes @flag on headings, instructions and verses', () => {
    expect(blocks('@morning # בוקר\n@morning > ממשיכים\n@morning פסוק')).toEqual([
      { type: 'heading', text: 'בוקר', when: 'morning' },
      { type: 'instruction', text: 'ממשיכים', when: 'morning' },
      { type: 'verse', text: 'פסוק', when: 'morning' },
    ]);
  });

  it('reads a label up to the first "]" and trims it', () => {
    expect(blocks('[ 12a ] text ] more')).toEqual([
      { type: 'verse', label: '12a', text: 'text ] more' },
    ]);
  });

  it('applies page options to the page and keeps the levels apart', () => {
    const result = body('!justify !no-quotes\na\n---\n!first-word\n!no-justify b\n');
    expect(result.errors).toEqual([]);
    expect(result.document.pages).toEqual([
      { quoteMarks: false, justify: true, blocks: [{ type: 'verse', text: 'a' }] },
      { firstWordEmphasis: true, blocks: [{ type: 'verse', text: 'b', justify: false }] },
    ]);
    expect(Object.keys(result.document.pages[0]!)).toEqual(['quoteMarks', 'justify', 'blocks']);
  });
});

describe('escape (AC1, AC5)', () => {
  it.each([
    ['\\# not a heading', { type: 'verse', text: '# not a heading' }],
    ['\\> not an instruction', { type: 'verse', text: '> not an instruction' }],
    ['\\--- dashes', { type: 'verse', text: '--- dashes' }],
    ['\\@home', { type: 'verse', text: '@home' }],
    ['\\[1] in brackets', { type: 'verse', text: '[1] in brackets' }],
    ['\\!bang', { type: 'verse', text: '!bang' }],
    ['\\\\ backslash', { type: 'verse', text: '\\ backslash' }],
    ['[1] \\# hash', { type: 'verse', label: '1', text: '# hash' }],
    ['\\a | b', { type: 'verse', parts: ['a', 'b'] }],
  ])('%s', (line, expected) => {
    expect(blocks(line)).toEqual([expected]);
  });

  it('keeps markup, entities, quotes and backslashes inside text verbatim', () => {
    const text = 'a <b>b</b> &amp; *c* _d_ "e" \'f\' \\n g\th `i` {j}';
    expect(blocks(text)).toEqual([{ type: 'verse', text }]);
  });
});

describe('errors (AC6)', () => {
  it.each([
    [
      'page options after a block',
      'a\n!justify',
      6,
      "page options must come before the page's first block",
    ],
    ['an empty first page', '---\na', 5, 'page break after a page with no'],
    ['an empty page', 'a\n---\n---\nb', 7, 'page break after a page with no'],
    ['a trailing page break', 'a\n---\n', 6, 'page break at the end'],
    ['a duplicated trailing page break', 'a\n---\n---\n', 7, 'page break after a page with no'],
    ['page options with no blocks', '!justify\n', 5, 'page options with no blocks'],
    ['an unclosed label', '[א text', 5, 'never closed'],
    ['an empty label', '[ ] text', 5, 'empty label'],
    ['a label with no space after it', '[א]text', 5, 'followed by a space'],
    ['two labels', '[א] [ב] text', 5, 'at most one label'],
    ['two flags', '@a @b text', 5, 'at most one "@flag"'],
    ['an empty flag name', '@ text', 5, 'flag name must follow'],
    ['a modifier with no text', '@morning', 5, 'no text after it'],
    ['a label with no text', '[א]', 5, 'no text after it'],
    ['an unknown verse option', '!bold text', 5, 'unknown option "!bold"'],
    ['a repeated verse option', '!quotes !no-quotes text', 5, 'repeats an option'],
    ['a label on a heading', '[א] # heading', 5, 'allowed on verses only'],
    ['an option on an instruction', '!quotes > do this', 5, 'allowed on verses only'],
    ['a heading with no text', '#', 5, 'heading with no text'],
    ['"#" without a space', '#heading', 5, 'must be followed by a space'],
    ['">" without a space', '>do', 5, 'must be followed by a space'],
    ['a page break with text', '--- more', 5, 'exactly "---"'],
    ['an escape with no text', '\\', 5, 'no text after the markers'],
    ['two separators', 'a | b | c', 5, 'exactly one " | "'],
    ['a missing second half', 'a |', 5, 'both sides'],
    ['a missing first half', '| b', 5, 'both sides'],
    ['a lone separator', '|', 5, 'both sides'],
    ['a separator in the middle of nothing', 'a | |', 5, 'both sides'],
  ])('reports %s on its line', (_name, text, line, message) => {
    const result = body(text);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]!.line).toBe(line);
    expect(result.errors[0]!.message).toContain(message);
  });

  it('reports every syntax error, not only the first', () => {
    const result = body('[א\n!bold x\nok\n#bad\n');
    expect(result.errors.map((e) => e.line)).toEqual([5, 6, 8]);
  });

  it('reports a body with no blocks', () => {
    expect(body('\n\n').errors).toEqual([
      { line: 7, message: expect.stringContaining('no verses') as string },
    ]);
  });
});

describe('prototype keys are plain data (security C6)', () => {
  it.each([
    ['contentId: a/b\nflag: __proto__ = x\n\nv'],
    ['contentId: a/b\n\n@__proto__ text'],
    ['contentId: a/b\n\n@constructor text'],
  ])('%j builds a normal document', (text) => {
    const result = parseVerseText(text);
    expect(result.errors).toEqual([]);
    expect(Object.getPrototypeOf(result.document)).toBe(Object.prototype);
    expect(Object.keys(result.document)).toEqual(
      expect.arrayContaining(['schemaVersion', 'contentId', 'pages']),
    );
    expect(({} as Record<string, unknown>)['x']).toBeUndefined();
  });

  it.each([['__proto__'], ['constructor'], ['toString']])(
    'a header key %s is an unknown key',
    (key) => {
      const result = parseVerseText(`contentId: a/b\n${key}: x\n\nv`);
      expect(result.errors).toEqual([
        { line: 2, message: expect.stringContaining('unknown header key') as string },
      ]);
      expect(Object.keys(result.document)).toEqual(['schemaVersion', 'contentId', 'pages']);
    },
  );

  it.each([['!__proto__'], ['!constructor']])('an option %s is an unknown option', (token) => {
    expect(body(`${token} text`).errors).toEqual([
      { line: 5, message: expect.stringContaining('unknown option') as string },
    ]);
  });
});

describe('control characters (Gate 2, security L4)', () => {
  it.each([[0x00], [0x07], [0x0b], [0x1b], [0x1f], [0x7f], [0x85], [0x9f]])(
    'warns about U+%s and keeps it',
    (code) => {
      const text = `a${char(code)}b`;
      const result = body(`${text}\n# h${char(code)}\n> i${char(code)}\nx | y${char(code)}`);
      expect(result.errors).toEqual([]);
      expect(result.document.pages[0]!.blocks[0]).toEqual({ type: 'verse', text });
      expect(result.warnings.map((w) => w.line)).toEqual([5, 6, 7, 8]);
      expect(result.warnings[0]!.message).toContain(
        `U+${code.toString(16).toUpperCase().padStart(4, '0')}`,
      );
    },
  );

  it('does not warn about tabs or ordinary text', () => {
    expect(body('a\tb\nשלום, עולם!').warnings).toEqual([]);
  });
});

describe('repeat count (#124, ADR 0032)', () => {
  it('sets repeat on a verse, in the fixed key order', () => {
    const [verse] = blocks('!quotes x3 @evening [א] הודו לה׳ כי טוב | כי לעולם חסדו');
    expect(verse).toEqual({
      type: 'verse',
      label: 'א',
      parts: ['הודו לה׳ כי טוב', 'כי לעולם חסדו'],
      when: 'evening',
      repeat: 3,
      quoteMarks: true,
    });
    expect(Object.keys(verse!)).toEqual(['type', 'label', 'parts', 'when', 'repeat', 'quoteMarks']);
  });

  it('passes any count through for the reader to judge', () => {
    expect(blocks('x1 a\nx1000 b\nx123456789 c').map((b) => b.repeat)).toEqual([
      1, 1000, 123456789,
    ]);
  });

  it.each([
    ['xylophone', { type: 'verse', text: 'xylophone' }],
    ['x', { type: 'verse', text: 'x' }],
    ['x-ray', { type: 'verse', text: 'x-ray' }],
    ['\\x2 is text', { type: 'verse', text: 'x2 is text' }],
    ['[1] \\x2 is text', { type: 'verse', label: '1', text: 'x2 is text' }],
    ['a x3 b', { type: 'verse', text: 'a x3 b' }],
  ])('%s is plain text', (line, expected) => {
    expect(blocks(line)).toEqual([expected]);
  });

  it.each([
    ['a leading zero', 'x03 text', 'bad repeat count "x03"'],
    ['zero', 'x0 text', 'bad repeat count "x0"'],
    ['too many digits', 'x1234567890 text', 'bad repeat count "x1234567890"'],
    ['letters after the digits', 'x2b text', 'bad repeat count "x2b"'],
    ['two counts', 'x2 x3 text', 'at most one repeat count'],
    ['no text', 'x3', 'no text after it'],
    ['a count on a heading', 'x3 # heading', 'repeat count is allowed on verses only'],
    ['a count on an instruction', 'x3 > do this', 'repeat count is allowed on verses only'],
  ])('reports %s', (_name, line, message) => {
    const result = body(line);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]!.line).toBe(5);
    expect(result.errors[0]!.message).toContain(message);
  });
});

describe('schema header and inline emphasis (#186, ADR 0037 E1)', () => {
  const V3 = 'contentId: samples/test\nlang: en\nschema: 3\n\n';
  const v3 = (text: string) => parseVerseText(V3 + text);
  const SCHEMA_2 =
    'asterisks are literal in a schema 2 book; add "schema: 3" to the header for bold and italic';

  it('writes schema 2 without the header, and with "schema: 2"', () => {
    expect(body('a').document.schemaVersion).toBe(2);
    expect(parseVerseText('contentId: a/b\nschema: 2\n\na').document.schemaVersion).toBe(2);
  });

  it('writes schema 3 with "schema: 3"', () => {
    const result = v3('**a** b');
    expect(result.errors).toEqual([]);
    expect(result.document.schemaVersion).toBe(3);
    expect(Object.keys(result.document)[0]).toBe('schemaVersion');
  });

  it.each(['4', '1', 'three', '3.0', '03'])('refuses "schema: %s" without echoing it', (value) => {
    const result = parseVerseText(`contentId: a/b\nschema: ${value}\n\na`);
    expect(result.errors).toEqual([{ line: 2, message: 'header "schema" must be 2 or 3' }]);
  });

  it('refuses a schema header set twice', () => {
    const result = parseVerseText('contentId: a/b\nschema: 3\nschema: 3\n\na');
    expect(result.errors).toEqual([{ line: 3, message: 'header "schema" is set twice' }]);
  });

  it('names schema in the unknown-key message', () => {
    expect(errorsOf('nope: x\n\na')[0]!.message).toBe(
      'unknown header key "nope" (use contentId, title, lang, dir, flag or schema)',
    );
  });

  it.each<[string, string, string]>([
    [
      'unclosed bold',
      'The **wind',
      '"**" at character 5 is never closed. Close it with "**", or write \\*\\* for literal asterisks.',
    ],
    [
      'unclosed italic',
      'The *wind',
      '"*" at character 5 is never closed. Close it with "*", or write \\* for a literal asterisk.',
    ],
    [
      'dangling escape',
      'The wind\\',
      '"\\" at the end of the text escapes nothing. Remove it, or write \\* for a literal asterisk.',
    ],
    [
      'long run',
      'a****b',
      '"****" at character 2: use at most three asterisks, or write \\* for each literal one.',
    ],
  ])('reports %s on its line and column', (_what, line, message) => {
    expect(v3(line).errors).toEqual([{ line: 5, message }]);
  });

  it('counts the column in the input line, after modifiers and indentation', () => {
    // `  [1] @f x3 !quotes The *wind`: the `*` is the 25th character.
    const result = parseVerseText(
      'contentId: a/b\nschema: 3\nflag: f = F\n\n  [1] @f x3 !quotes The *wind',
    );
    expect(result.errors[0]!.message).toMatch(/^"\*" at character 25 /);
  });

  it('counts the column in code points', () => {
    expect(v3('\u{1F600} *x').errors[0]!.message).toMatch(/^"\*" at character 3 /);
  });

  it('adds the start of the second half to its column', () => {
    expect(v3('**a** b  |  c *d').errors).toEqual([
      {
        line: 5,
        message:
          '"*" at character 15 is never closed. Close it with "*", or write \\* for a literal asterisk.',
      },
    ]);
  });

  it('never lets a run cross the halves', () => {
    expect(v3('*a | b*').errors).toHaveLength(1);
    expect(v3('*a | b*').errors[0]!.message).toMatch(/^"\*" at character 1 /);
  });

  it('reports every issue of a line', () => {
    expect(v3('**a | *b').errors.map((e) => e.message.slice(0, 20))).toEqual([
      '"**" at character 1 ',
      '"*" at character 7 i',
    ]);
  });

  it('keeps the text exactly as written', () => {
    const [verse] = v3('**a** \\*b\\* [^n1]').document.pages[0]!.blocks;
    expect(verse).toHaveProperty('text', '**a** \\*b\\* [^n1]');
  });

  it('consumes the line-start escape as today: "\\\\*" starts with a literal asterisk', () => {
    const result = v3('\\\\*star* text');
    expect(result.errors).toEqual([]);
    expect(result.document.pages[0]!.blocks[0]).toHaveProperty('text', '\\*star* text');
  });

  it.each<[string, string]>([
    ['# **Morning**', 'heading'],
    ['> read *slowly*', 'instruction'],
    ['[*a*] text', 'label'],
  ])('warns that %j is a plain field', (line, field) => {
    const result = v3(line);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      { line: 5, message: `${field} is plain text: "*" is shown as written, not as emphasis.` },
    ]);
  });

  it('does not warn for a literal asterisk in a plain field', () => {
    expect(v3('# 2 * 3\n[*1] text').warnings).toEqual([]);
  });

  it('warns in a schema 2 book when a verse would be emphasis', () => {
    const result = body('**a** b\nplain 2 * 3\nx | *y*');
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      { line: 5, message: SCHEMA_2 },
      { line: 7, message: SCHEMA_2 },
    ]);
  });

  it('accepts broken markers in a schema 2 book as text', () => {
    const result = body('**never closed\na\\');
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});

describe('page notes (#194, ADR 0038 A1)', () => {
  const V3 = 'contentId: samples/test\nlang: en\nschema: 3\n\n';
  /** A schema 3 body; its first line is line 5. */
  const v3 = (text: string) => parseVerseText(V3 + text);
  const SHAPE =
    'a note is written "^<id> <title> | <text>"; write \\^ for a verse that starts with "^"';
  const MODIFIERS =
    'a note line takes no modifiers (@flag, [label], x<N>, !option); write \\^ for verse text that starts with "^"';
  const NEED_3 = 'notes need "schema: 3" in the header; write \\^ for a verse that starts with "^"';
  const OUTSIDE = 'notes must be on a page with at least one verse, heading or instruction';

  it('passes markers in verse text and both halves through byte for byte (AC1)', () => {
    const result = v3(
      'Rain[^r] falls.\nWind[^w] | and[^r] leaves\n^r Rain | Wet.\n^w Wind | Cold.',
    );
    expect(result.errors).toEqual([]);
    const [page] = result.document.pages;
    expect(page!.blocks).toEqual([
      { type: 'verse', text: 'Rain[^r] falls.' },
      { type: 'verse', parts: ['Wind[^w]', 'and[^r] leaves'] },
    ]);
  });

  it('writes notes after blocks, keys in order, in file order (AC2, AC3)', () => {
    const result = v3('^b Second | Text b.\nA[^a] and B[^b].\n# Head\n^a First | Text a.');
    expect(result.errors).toEqual([]);
    const [page] = result.document.pages;
    expect(Object.keys(page!)).toEqual(['blocks', 'notes']);
    expect(page!.notes).toEqual([
      { id: 'b', title: 'Second', text: 'Text b.' },
      { id: 'a', title: 'First', text: 'Text a.' },
    ]);
    expect(Object.keys(page!.notes![0]!)).toEqual(['id', 'title', 'text']);
  });

  it('keeps page options first: a note may come before them', () => {
    const result = v3('^a T | x\n!quotes\nA[^a]');
    expect(result.errors).toEqual([]);
    expect(Object.keys(result.document.pages[0]!)).toEqual(['quoteMarks', 'blocks', 'notes']);
  });

  it('gives each page its own notes; the same id on two pages is two notes (AC2)', () => {
    const result = v3('A[^n]\n^n One | First page.\n---\nB[^n]\n^n Two | Second page.');
    expect(result.errors).toEqual([]);
    expect(result.document.pages.map((page) => page.notes)).toEqual([
      [{ id: 'n', title: 'One', text: 'First page.' }],
      [{ id: 'n', title: 'Two', text: 'Second page.' }],
    ]);
  });

  it('writes no notes key on a page without notes, and the same bytes as before (Q4)', () => {
    const result = v3('A\n---\nB[^b]\n^b T | x');
    expect(Object.keys(result.document.pages[0]!)).toEqual(['blocks']);
    expect(JSON.stringify(v3('A *b*\n---\nC').document)).toBe(
      '{"schemaVersion":3,"contentId":"samples/test","lang":"en","pages":[{"blocks":[{"type":"verse","text":"A *b*"}]},{"blocks":[{"type":"verse","text":"C"}]}]}',
    );
  });

  it('maps each note to its line', () => {
    const result = v3('A[^a]\n\n^a T | x\n---\nB[^c][^b]\n^c T | x\n^b T | y');
    expect(result.errors).toEqual([]);
    expect(result.sourceMap.get('Page 1, note 1')).toBe(7);
    expect(result.sourceMap.get('Page 2, note 1')).toBe(10);
    expect(result.sourceMap.get('Page 2, note 2')).toBe(11);
  });

  it('takes "\\^" as a verse that starts with "^" (AC14)', () => {
    const result = v3('\\^w1 not | a note\n[1] \\^ also text');
    expect(result.errors).toEqual([]);
    expect(result.document.pages[0]!.blocks).toEqual([
      { type: 'verse', parts: ['^w1 not', 'a note'] },
      { type: 'verse', label: '1', text: '^ also text' },
    ]);
    expect(result.document.pages[0]!.notes).toBeUndefined();
  });

  it.each(['^', '^ x | y', '^w1', '^w1 title', '^w1 | text', '^w1 title |', '^w1 title|text'])(
    'refuses the malformed note line %j on its line (AC9)',
    (line) => {
      expect(v3(`A\n${line}`).errors).toEqual([{ line: 6, message: SHAPE }]);
    },
  );

  it.each(['@f ^w1 T | x', '[1] ^w1 T | x', 'x3 ^w1 T | x', '!quotes ^w1 T | x', '@f ^'])(
    'refuses modifiers before a note: %j',
    (line) => {
      const result = parseVerseText(`contentId: a/b\nschema: 3\nflag: f = F\n\nA\n${line}`);
      expect(result.errors).toEqual([{ line: 6, message: MODIFIERS }]);
    },
  );

  it('refuses "[^" in label position under schema 3 and points at the escape (D-b)', () => {
    expect(v3('[^w1] text').errors).toEqual([
      {
        line: 5,
        message:
          'a label cannot start with "^"; write \\[^ for a verse that starts with a note marker',
      },
    ]);
    const escaped = v3('\\[^w1] text\n^w1 T | x');
    expect(escaped.errors).toEqual([]);
    expect(escaped.document.pages[0]!.blocks[0]).toHaveProperty('text', '[^w1] text');
  });

  it('keeps "[^...]" a label under schema 2 (D-b)', () => {
    const result = body('[^w1] text');
    expect(result.errors).toEqual([]);
    expect(result.document.pages[0]!.blocks[0]!.label).toBe('^w1');
  });

  describe('schema 2 (AC6, D-a)', () => {
    it('refuses a well-formed note line, with and without "schema: 2"', () => {
      expect(body('A\n^w1 Title | Text').errors).toEqual([{ line: 6, message: NEED_3 }]);
      expect(parseVerseText('contentId: a/b\nschema: 2\n\nA\n^w1 T | x').errors).toEqual([
        { line: 5, message: NEED_3 },
      ]);
    });

    it.each<[string, AuthoredBlockLike]>([
      ['^abc', { type: 'verse', text: '^abc' }],
      ['^ x | y', { type: 'verse', parts: ['^ x', 'y'] }],
      ['^w1 x', { type: 'verse', text: '^w1 x' }],
      ['\\^w1 T | x', { type: 'verse', parts: ['^w1 T', 'x'] }],
      ['@f ^w1 T | x', { type: 'verse', parts: ['^w1 T', 'x'], when: 'f' }],
    ])('keeps %j a verse, as before', (line, block) => {
      const result = parseVerseText(`contentId: a/b\nflag: f = F\n\n${line}`);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
      expect(result.document.pages[0]!.blocks).toEqual([block]);
    });

    it('leaves "[^w1]" in a verse alone, with no diagnostic', () => {
      const result = body('Rain[^w1] falls.');
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
    });
  });

  describe('notes outside a page body (AC9)', () => {
    it('refuses notes between two breaks, once, on the first note line', () => {
      expect(v3('A\n---\n^a T | x\n^b T | y\n---\nB').errors).toEqual([
        { line: 7, message: OUTSIDE },
      ]);
    });

    it('refuses notes after a trailing break', () => {
      expect(v3('A\n---\n^a T | x').errors).toEqual([{ line: 7, message: OUTSIDE }]);
    });

    it('refuses a body of notes only', () => {
      expect(v3('^a T | x\n!quotes').errors).toEqual([{ line: 5, message: OUTSIDE }]);
    });

    it('refuses notes after two breaks once, next to the empty-page error', () => {
      expect(v3('A\n---\n---\n^a T | x').errors).toEqual([
        { line: 7, message: 'page break after a page with no verses, headings or instructions' },
        { line: 8, message: OUTSIDE },
      ]);
    });
  });

  it('reports emphasis mistakes in the note text with the input column', () => {
    expect(v3('A\n  ^n Title | The **wind').errors).toEqual([
      {
        line: 6,
        message:
          '"**" at character 18 is never closed. Close it with "**", or write \\*\\* for literal asterisks.',
      },
    ]);
  });

  it('warns once about a control character in a note line', () => {
    expect(v3(`A[^n]\n^n T${char(1)} | x${char(2)}`).warnings).toEqual([
      { line: 6, message: 'text contains the control character U+0001; it is kept as written' },
    ]);
  });

  it('keeps one note more than the reader allows per page (security C7)', () => {
    const notes = Array.from({ length: 30 }, (_, i) => `^n${i} T | x`).join('\n');
    const markers = Array.from({ length: 30 }, (_, i) => `[^n${i}]`).join(' ');
    const result = v3(`Text ${markers}\n${notes}`);
    expect(result.errors).toEqual([]);
    expect(result.document.pages[0]!.notes).toHaveLength(21);
  });
});

type AuthoredBlockLike = { type: string; text?: string; parts?: [string, string]; when?: string };

describe('note markers and their notes (#194, AC7-AC10, AC12)', () => {
  const V3 = 'contentId: samples/test\nlang: en\nschema: 3\n\n';
  /** A schema 3 body; its first line is line 5. */
  const v3 = (text: string) => parseVerseText(V3 + text);
  const unknown = (id: string) =>
    `[^${id}] points to no note on this page. Add a note with id "${id}" or remove the marker.`;
  const unreferenced = (id: string) =>
    `note "${id}" is not referenced on this page; check its id or add [^${id}] to a verse`;

  it('refuses a marker with no note, on the block line, once per line (AC7)', () => {
    const result = v3('Rain[^w3] and[^w3] | again[^w3]\n^w1 T | x\nWind[^w1]');
    expect(result.errors).toEqual([{ line: 5, message: unknown('w3') }]);
  });

  it('refuses a marker naming a note of another page (AC7)', () => {
    const result = v3('A[^a]\n^a T | x\n---\nB[^a]');
    expect(result.errors).toEqual([{ line: 8, message: unknown('a') }]);
  });

  it('counts markers in hidden, labelled and repeated verses as references', () => {
    const result = parseVerseText(
      'contentId: a/b\nschema: 3\nflag: f = F\n\n@f [1] x2 Rain[^a]\n^a T | x',
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('does not count a marker in a heading or instruction (plain text)', () => {
    const result = v3('# Head[^a]\n> Read[^a]\nVerse\n^a T | x');
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([{ line: 8, message: unreferenced('a') }]);
  });

  it('refuses an id declared twice on a page, naming both lines (AC9)', () => {
    const result = v3('A[^w1]\n^w1 One | x\n^w1 Two | y');
    expect(result.errors).toEqual([
      { line: 7, message: 'note "w1" is declared twice on this page (first on line 6)' },
    ]);
  });

  it('refuses a marker in a note text, on the note line (AC8)', () => {
    const result = v3('A[^a][^b]\n^a T | see [^b] and [^b]\n^b T | x');
    expect(result.errors).toEqual([
      { line: 6, message: 'a note cannot link to another note: remove [^b]' },
    ]);
  });

  it('warns about a note no marker names, output still written (Q2, AC10)', () => {
    const result = v3('A[^a]\n^a T | x\n^w2 T | y');
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([{ line: 7, message: unreferenced('w2') }]);
    expect(result.document.pages[0]!.notes).toHaveLength(2);
  });

  it('warns that a note title is plain text (ADR 0038 A1)', () => {
    const result = v3('A[^a]\n^a The **wind** [^b] | x');
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      { line: 6, message: 'note title is plain text: "*" is shown as written, not as emphasis.' },
      {
        line: 6,
        message: 'note title is plain text: [^b] is shown as written, not as a note link',
      },
    ]);
  });

  it('reports page checks after the line checks, each on its own line (D-c)', () => {
    const result = v3('A[^x]\n^a T | x\n**bad');
    expect(result.errors.map((e) => e.line)).toEqual([7, 5]);
    expect(result.warnings).toEqual([{ line: 6, message: unreferenced('a') }]);
  });

  it('checks no markers in a schema 2 book', () => {
    expect(body('A[^x]\n# B[^y]').errors).toEqual([]);
  });

  it(`caps marker errors at 100 plus "and N more errors" (AC12)`, () => {
    const lines = Array.from({ length: 130 }, (_, i) => `v[^m${i}]`).join('\n');
    const result = v3(lines);
    expect(result.errors).toHaveLength(101);
    expect(result.errors[100]).toEqual({ line: null, message: 'and 30 more errors' });
  });

  it(`caps unreferenced warnings at 100 plus "and N more warnings" (AC12)`, () => {
    const notes = Array.from({ length: 120 }, (_, i) => `^n${i} T | x`).join('\n');
    const result = v3(`A\n${notes}`);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toHaveLength(101);
    expect(result.warnings[100]).toEqual({ line: null, message: 'and 20 more warnings' });
  });
});

describe('counted sections (#195)', () => {
  const V3 = 'contentId: samples/test\nlang: en\nflag: late = Late\nschema: 3\n\n';
  /** A schema 3 body; its first line is line 6. */
  const v3 = (text: string) => parseVerseText(V3 + text);
  const pageBlocks = (text: string) => {
    const result = v3(text);
    expect(result.errors).toEqual([]);
    return result.document.pages.map((page) => page.blocks);
  };
  const NEED_3 =
    'sections need "schema: 3" in the header; write \\::: for a verse that starts with ":::"';

  describe('opening and closing (AC1, AC2, AC3)', () => {
    it.each<[string, unknown]>([
      ['::: x7', { type: 'section', repeat: 7, blocks: [{ type: 'verse', text: 'A' }] }],
      [
        '::: x7 @late',
        { type: 'section', repeat: 7, when: 'late', blocks: [{ type: 'verse', text: 'A' }] },
      ],
      [
        '::: x7 | Passage A',
        { type: 'section', repeat: 7, label: 'Passage A', blocks: [{ type: 'verse', text: 'A' }] },
      ],
      [
        '::: @late x7 | Passage A',
        {
          type: 'section',
          repeat: 7,
          label: 'Passage A',
          when: 'late',
          blocks: [{ type: 'verse', text: 'A' }],
        },
      ],
    ])('%j opens a section', (open, section) => {
      expect(pageBlocks(`${open}\nA\n:::`)).toStrictEqual([[section]]);
    });

    it('writes the keys in the order type, repeat, label, when, blocks', () => {
      const section = pageBlocks('::: @late x7 | L\nA\n:::')[0]![0]!;
      expect(Object.keys(section)).toEqual(['type', 'repeat', 'label', 'when', 'blocks']);
    });

    it('keeps the children in order, with sections and plain blocks around them', () => {
      const result = pageBlocks(
        [
          '# Before',
          '::: x3 | First',
          '# Heading',
          '[1] One',
          '[2] Two a | Two b',
          '> Bow',
          ':::',
          'x2 Counted',
          '::: x4 @late',
          'Inside',
          ':::',
          'After',
        ].join('\n'),
      );
      expect(result).toStrictEqual([
        [
          { type: 'heading', text: 'Before' },
          {
            type: 'section',
            repeat: 3,
            label: 'First',
            blocks: [
              { type: 'heading', text: 'Heading' },
              { type: 'verse', label: '1', text: 'One' },
              { type: 'verse', label: '2', parts: ['Two a', 'Two b'] },
              { type: 'instruction', text: 'Bow' },
            ],
          },
          { type: 'verse', text: 'Counted', repeat: 2 },
          { type: 'section', repeat: 4, when: 'late', blocks: [{ type: 'verse', text: 'Inside' }] },
          { type: 'verse', text: 'After' },
        ],
      ]);
    });

    it('allows blank lines and indentation inside and keeps display options on a child verse', () => {
      expect(pageBlocks('  ::: x2\n\n  !justify A\n\n  :::')).toStrictEqual([
        [{ type: 'section', repeat: 2, blocks: [{ type: 'verse', text: 'A', justify: true }] }],
      ]);
    });

    it('maps the section to its opening line and each child to its own line (AC13)', () => {
      const result = v3('A\n---\nB\n\n::: x2\nC\n\nD\n:::');
      expect(result.errors).toEqual([]);
      expect(result.sourceMap.get('Page 2, block 2')).toBe(10);
      expect(result.sourceMap.get('Page 2, block 2, inner block 1')).toBe(11);
      expect(result.sourceMap.get('Page 2, block 2, inner block 2')).toBe(13);
      expect(result.sourceMap.get('Page 2')).toBe(7);
    });

    it('opens a page with a section: the page line is the opening line', () => {
      const result = v3('::: x2\nA\n:::');
      expect(result.sourceMap.get('Page 1')).toBe(6);
      expect(result.sourceMap.get('Page 1, block 1')).toBe(6);
    });

    it('takes "\\:::" as a verse', () => {
      expect(pageBlocks('\\::: x7 text\n\\:::')).toStrictEqual([
        [
          { type: 'verse', text: '::: x7 text' },
          { type: 'verse', text: ':::' },
        ],
      ]);
    });

    it('writes nothing new for a schema 3 body without fences (AC4)', () => {
      const result = v3('A\nB');
      expect(JSON.stringify(result.document)).not.toContain('section');
    });
  });

  describe('opening-line mistakes (section 4.2)', () => {
    it.each<[string, string]>([
      ['::: | A', 'a section needs a repeat count: "::: x<N>"'],
      ['::: x7 |', 'a section label after "|" is empty; write a label or remove "|"'],
      ['::: x7 x3', 'a section line has at most one repeat count'],
      [
        '::: x7 !justify',
        'a section takes no display options; put them on the page or on its verses',
      ],
      ['::: x7 [A]', 'a section\'s name is written after " | ", not as "[label]"'],
      [
        '::::',
        'a section line is "::: x<N> [@flag] [| label]" or ":::"; write \\::: for text that starts with ":::"',
      ],
      [
        ':::x7',
        'a section line is "::: x<N> [@flag] [| label]" or ":::"; write \\::: for text that starts with ":::"',
      ],
    ])('%j is one error on its line, with no cascade', (open, message) => {
      const close = open.startsWith('::: ') ? '\n:::' : '';
      expect(v3(`${open}\nA${close}`).errors).toEqual([{ line: 6, message }]);
    });
  });

  describe('structure errors (AC7-AC10, S-g, S-h)', () => {
    const EMPTY = 'a section has no blocks; add a verse, heading or instruction before ":::"';

    it('refuses an empty section once, at its opening line, with no empty-page error (AC7)', () => {
      expect(v3('::: x2\n:::').errors).toEqual([{ line: 6, message: EMPTY }]);
      expect(v3('A\n---\n::: x2\n\n:::\n---\nB').errors).toEqual([{ line: 8, message: EMPTY }]);
    });

    it('refuses a section that holds only a note line (AC7, Q4)', () => {
      expect(v3('A[^n]\n::: x2\n^n T | x\n:::').errors).toEqual([{ line: 7, message: EMPTY }]);
    });

    it('refuses an unclosed section at its opening line (AC8)', () => {
      expect(v3('A\n::: x2\nB\nC').errors).toEqual([
        { line: 7, message: 'section is never closed with ":::"' },
      ]);
      expect(v3('A\n::: x2').errors).toEqual([
        { line: 7, message: 'section is never closed with ":::"' },
      ]);
    });

    it('refuses a close with no open section (AC8)', () => {
      expect(v3('A\n:::\nB').errors).toEqual([{ line: 7, message: '":::" closes no section' }]);
      expect(v3('::: x2\nA\n:::\n:::').errors).toEqual([
        { line: 9, message: '":::" closes no section' },
      ]);
    });

    it('refuses a page break inside a section once, and ends the section there (AC9)', () => {
      const result = v3('::: x2\nA\n---\nB\n:::');
      expect(result.errors).toEqual([
        {
          line: 8,
          message:
            'a page break inside a section: close the section with ":::" first (opened on line 6)',
        },
        { line: 10, message: '":::" closes no section' },
      ]);
      expect(v3('::: x2\nA\n---\nB').errors).toEqual([
        {
          line: 8,
          message:
            'a page break inside a section: close the section with ":::" first (opened on line 6)',
        },
      ]);
    });

    it('reports an empty section ended by a page break as empty too, at its opening line', () => {
      expect(v3('A\n::: x2\n---\nB').errors).toEqual([
        {
          line: 8,
          message:
            'a page break inside a section: close the section with ":::" first (opened on line 7)',
        },
        { line: 7, message: EMPTY },
      ]);
    });

    it('refuses a nested section; its own close does not close the outer one (AC10)', () => {
      const result = v3('::: x2\nA\n::: x3\nB\n:::\nC\n:::\nD');
      expect(result.errors).toEqual([
        {
          line: 8,
          message:
            'a section cannot contain another section (section opened on line 6); close it with ":::" first',
        },
      ]);
    });

    it('reports every nested opening, each against the outer opening line', () => {
      const result = v3('::: x2\nA\n::: x3\n::: x4\nB\n:::\n:::\n:::');
      expect(result.errors.map((e) => e.line)).toEqual([8, 9]);
    });

    it('reports a nested opening of a section left open once more at the end', () => {
      expect(v3('::: x2\nA\n::: x3\nB\n:::').errors).toEqual([
        {
          line: 8,
          message:
            'a section cannot contain another section (section opened on line 6); close it with ":::" first',
        },
        { line: 6, message: 'section is never closed with ":::"' },
      ]);
    });

    it("refuses page options after a section opens: it is the page's first block (S-f)", () => {
      expect(v3('::: x2\n!justify\nA\n:::').errors).toEqual([
        { line: 7, message: "page options must come before the page's first block" },
      ]);
    });
  });

  describe('schema 2 (AC6, S-b)', () => {
    const V2 = 'contentId: samples/test\nlang: en\n\n';

    it('refuses the opening and the close, each on its line, and opens nothing', () => {
      const result = parseVerseText(`${V2}::: x7\nA\n:::`);
      expect(result.errors).toEqual([
        { line: 4, message: NEED_3 },
        { line: 6, message: NEED_3 },
      ]);
      expect(parseVerseText(`contentId: a/b\nschema: 2\n\n::: x7 | L\nA`).errors).toEqual([
        { line: 4, message: NEED_3 },
      ]);
    });

    it.each(['::: text', '::::', ':::x7', '::: @late x7', '::: xa'])(
      'keeps %j a verse, as before',
      (line) => {
        const result = parseVerseText(`${V2}${line}`);
        expect(result.errors).toEqual([]);
        expect(result.document.pages[0]!.blocks).toEqual([{ type: 'verse', text: line }]);
      },
    );

    it('takes "\\::: x7" as a verse under both schemas', () => {
      for (const header of [V2, V3]) {
        const result = parseVerseText(`${header}\\::: x7`);
        expect(result.errors).toEqual([]);
        expect(result.document.pages[0]!.blocks).toEqual([{ type: 'verse', text: '::: x7' }]);
      }
    });
  });
});

describe('blocks inside sections (#195, AC5, AC11, AC14, S-e, S-f)', () => {
  const V3 = 'contentId: samples/test\nlang: en\nflag: late = Late\nschema: 3\n\n';
  /** A schema 3 body; its first line is line 6. */
  const v3 = (text: string) => parseVerseText(V3 + text);
  const CHILD_REPEAT = (open: number) =>
    `a verse inside a section cannot have its own repeat count; the section's x<N> counts it (section opened on line ${open})`;
  const CHILD_FLAG = (open: number) =>
    `a block inside a section cannot have its own @flag; put the flag on the section's ":::" line (line ${open})`;
  const BEFORE =
    'put the section\'s x<N> and @flag after ":::"; write \\::: for text that starts with ":::"';

  it('refuses a child verse with its own x<N>, naming the opening line (AC11)', () => {
    expect(v3('A\n::: x2\nB\nx3 C\n:::').errors).toEqual([{ line: 9, message: CHILD_REPEAT(7) }]);
  });

  it('refuses a child block with its own @flag, naming the opening line (AC11)', () => {
    expect(v3('::: x2\n@late # H\n@late B\n:::').errors).toEqual([
      { line: 7, message: CHILD_FLAG(6) },
      { line: 8, message: CHILD_FLAG(6) },
    ]);
  });

  it('reports both on a child verse with x<N> and @flag', () => {
    expect(v3('::: x2\n@late x3 B\n:::').errors).toEqual([
      { line: 7, message: CHILD_REPEAT(6) },
      { line: 7, message: CHILD_FLAG(6) },
    ]);
  });

  it('allows x<N> and @flag on blocks outside the section', () => {
    expect(v3('x3 A\n::: x2\nB\n:::\n@late x4 C').errors).toEqual([]);
  });

  it.each(['@late ::: x7', 'x7 ::: | A', '!justify ::: x7', '[1] :::'])(
    'refuses modifiers before ":::" in %j (S-e)',
    (line) => {
      expect(v3(line).errors).toEqual([{ line: 6, message: BEFORE }]);
    },
  );

  it('keeps modifiers before ":::" a verse under schema 2 (S-e)', () => {
    const result = parseVerseText('contentId: a/b\nflag: late = L\n\n@late ::: x7');
    expect(result.errors).toEqual([]);
    expect(result.document.pages[0]!.blocks).toEqual([
      { type: 'verse', text: '::: x7', when: 'late' },
    ]);
  });

  it('puts a note line inside a section on the page, and counts a child marker (AC5, Q4)', () => {
    const result = v3('::: x2 | L\nThe wind[^w] blows\n^w Wind | From the west.\n:::');
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.document.pages[0]).toStrictEqual({
      blocks: [
        {
          type: 'section',
          repeat: 2,
          label: 'L',
          blocks: [{ type: 'verse', text: 'The wind[^w] blows' }],
        },
      ],
      notes: [{ id: 'w', title: 'Wind', text: 'From the west.' }],
    });
    expect(result.sourceMap.get('Page 1, note 1')).toBe(8);
  });

  it('counts a marker in a hidden section as a reference', () => {
    const result = v3('A\n::: x2 @late\nB[^w]\n:::\n^w T | x');
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('refuses an unknown marker in a child on the child line', () => {
    expect(v3('A\n::: x2\nB\nC[^nope] | D\n:::').errors).toEqual([
      {
        line: 9,
        message:
          '[^nope] points to no note on this page. Add a note with id "nope" or remove the marker.',
      },
    ]);
  });

  it("reports a child's own mistakes on its line, with the input column", () => {
    expect(v3('::: x2\n  B\n  The **wind\n#H\n:::').errors).toEqual([
      {
        line: 8,
        message:
          '"**" at character 7 is never closed. Close it with "**", or write \\*\\* for literal asterisks.',
      },
      {
        line: 9,
        message: '"#" must be followed by a space; write "\\#" for a verse that starts with it',
      },
    ]);
  });

  it('refuses page options inside a section after its first child (S-f)', () => {
    expect(v3('::: x2\nA\n!quotes\n:::').errors).toEqual([
      { line: 8, message: "page options must come before the page's first block" },
    ]);
  });

  it('warns about emphasis and control characters in the label (plain text, ADR 0037 C1)', () => {
    const result = v3(`::: x2 | *Wind* ${char(1)}\nA\n:::`);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      {
        line: 6,
        message: 'section label is plain text: "*" is shown as written, not as emphasis.',
      },
      { line: 6, message: 'text contains the control character U+0001; it is kept as written' },
    ]);
    expect(result.document.pages[0]!.blocks[0]).toHaveProperty('label', `*Wind* ${char(1)}`);
  });

  it('warns about a plain-field heading inside a section as anywhere else', () => {
    expect(v3('::: x2\n# *H*\n:::').warnings).toEqual([
      { line: 7, message: 'heading is plain text: "*" is shown as written, not as emphasis.' },
    ]);
  });

  describe('keep cap counts wrappers and children (security C7, section 4.7)', () => {
    const keep = CONTENT_LIMITS_V3.blocksPerPage + 1;
    const count = (blocks: readonly AuthoredBlock[]) =>
      blocks.reduce(
        (sum, block) => sum + 1 + (block.type === 'section' ? block.blocks.length : 0),
        0,
      );

    it('stops storing children once the page holds one more element than the reader allows', () => {
      const result = v3(`::: x2\n${'c\n'.repeat(keep + 50)}:::`);
      expect(result.errors).toEqual([]);
      const blocks = result.document.pages[0]!.blocks;
      expect(count(blocks)).toBe(keep);
    });

    it('drops a section that opens with the page already full, and still checks its lines', () => {
      const result = v3(`${'v\n'.repeat(keep)}::: x2\nc\nx3 d\n:::\n`);
      expect(count(result.document.pages[0]!.blocks)).toBe(keep);
      expect(result.errors).toEqual([{ line: 6 + keep + 2, message: CHILD_REPEAT(6 + keep) }]);
    });
  });

  it('caps a file full of section mistakes at 100 errors plus "and N more" (AC14)', () => {
    const result = v3('A\n' + ':::\n'.repeat(150));
    expect(result.errors).toHaveLength(MAX_DIAGNOSTICS + 1);
    expect(result.errors[MAX_DIAGNOSTICS]).toEqual({ line: null, message: 'and 50 more errors' });
  });
});
