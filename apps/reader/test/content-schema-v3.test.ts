import { describe, expect, it } from 'vitest';
import { visibleBlocks } from '../src/components/ContentBlock.js';
import { CONTENT_LIMITS_V2, CONTENT_LIMITS_V3, SUPPORTED_SCHEMA } from '../src/content/limits.js';
import { parseContentText } from '../src/content/parse.js';
import { buildRepeatTable } from '../src/content/repeat.js';
import { type ContentDocument, hasV2Features } from '../src/content/schema.js';
import {
  ALLOWED_FIELDS_V3,
  V3_RULE_HOOKS,
  checkInlineEmphasis,
  checkNoteIds,
  checkNoteReferences,
  checkNoteTexts,
  contentSchemaV3,
} from '../src/content/schema-v3.js';
import { z } from '../src/content/zod.js';
import { declaredFlags } from '../src/flags/use-flags.js';

// Content schema v3 (#183, ADR 0036): v2 plus `layout` at document, page and
// block level. Invented text only.

type Json = Record<string, unknown>;
type Doc = Json & { flags?: Json[]; pages: (Json & { blocks: Json[] })[] };

/** A v3 document using `layout` at every level, as a plain JSON value tests can modify. */
function fullDoc(): Doc {
  return {
    schemaVersion: 3,
    contentId: 'acme/layout',
    title: 'טיול',
    lang: 'he',
    dir: 'rtl',
    layout: 'spread',
    justify: true,
    flags: [{ id: 'evening', label: 'ערב' }],
    pages: [
      {
        layout: 'spread',
        blocks: [
          { type: 'heading', text: 'בוקר', layout: 'standard' },
          { type: 'instruction', text: 'קוראים לאט:', when: 'evening' },
          { type: 'verse', label: 'א', text: 'הרוח נושבת בין העצים', layout: 'spread' },
          { type: 'verse', parts: ['השמים בהירים', 'והדרך ארוכה'], repeat: 3 },
          { text: 'A walk by the river.', dir: 'ltr', lang: 'en', layout: 'spread' },
        ],
      },
      {
        layout: 'standard',
        dir: 'ltr',
        lang: 'en',
        blocks: [{ type: 'paragraph', text: 'The bridge is old.' }],
      },
    ],
  };
}

function minimalDoc(): Doc {
  return { schemaVersion: 3, contentId: 'a/b', pages: [{ blocks: [{ text: '' }] }] };
}

function parse(doc: unknown) {
  return parseContentText(JSON.stringify(doc));
}

function errorOf(doc: unknown, supported?: { min: number; max: number }) {
  const result = parseContentText(JSON.stringify(doc), supported);
  if (result.ok) throw new Error('expected a refusal');
  return result.error;
}

function withDoc(change: (doc: Doc) => void, base: () => Doc = fullDoc): Doc {
  const doc = base();
  change(doc);
  return doc;
}

function block(doc: Doc, page: number, index: number): Json {
  return doc.pages[page]!.blocks[index]!;
}

function document(doc: Doc): ContentDocument {
  const result = parse(doc);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.document;
}

describe('content schema v3: accepted files (ADR 0036)', () => {
  it('is in the supported range [1, 3]', () => {
    expect(SUPPORTED_SCHEMA).toEqual({ min: 1, max: 3 });
  });

  it('accepts a minimal v3 file', () => {
    expect(parse(minimalDoc()).ok).toBe(true);
  });

  it('accepts layout at every level and keeps the value as written (C1, C3)', () => {
    const result = parse(fullDoc());
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.document).toEqual(fullDoc());
  });

  it.each(['standard', 'spread'])('accepts layout "%s" at every level', (value) => {
    const doc = withDoc((d) => {
      d['layout'] = value;
      d.pages[0]!['layout'] = value;
      block(d, 0, 2)['layout'] = value;
    });
    expect(parse(doc).ok).toBe(true);
  });

  it('accepts every v2 file shape with schemaVersion 3', () => {
    const doc = withDoc((d) => {
      delete d['layout'];
      for (const page of d.pages) {
        delete page['layout'];
        for (const b of page.blocks) delete b['layout'];
      }
    });
    expect(parse(doc).ok).toBe(true);
  });

  it('allows layout on paragraph, heading and verse only', () => {
    expect(ALLOWED_FIELDS_V3.get('paragraph')!.has('layout')).toBe(true);
    expect(ALLOWED_FIELDS_V3.get('heading')!.has('layout')).toBe(true);
    expect(ALLOWED_FIELDS_V3.get('verse')!.has('layout')).toBe(true);
    expect(ALLOWED_FIELDS_V3.get('instruction')!.has('layout')).toBe(false);
  });

  it('keeps the v2 limits and adds only the note and section caps (#184, #190)', () => {
    expect(CONTENT_LIMITS_V3).toEqual({
      ...CONTENT_LIMITS_V2,
      notesPerPage: 20,
      noteTitleLength: 80,
      noteTextLength: 2000,
      sectionLabelLength: 80,
    });
  });

  it('runs the note rules around the inline emphasis rule (#186, #184)', () => {
    expect(V3_RULE_HOOKS).toEqual([
      checkNoteIds,
      checkNoteTexts,
      checkInlineEmphasis,
      checkNoteReferences,
    ]);
  });

  it('is built with JIT off (C7)', () => {
    expect(contentSchemaV3).toBeDefined();
    expect(z.config().jitless).toBe(true);
  });
});

describe('content schema v3: layout refused where it does not belong (C1)', () => {
  it('refuses layout on an instruction as an unknown field', () => {
    expect(errorOf(withDoc((d) => (block(d, 0, 1)['layout'] = 'spread')))).toEqual({
      kind: 'invalid-content',
      path: 'Page 1, block 2',
      code: 'unknown-field',
      detail: 'unknown field "layout"',
    });
  });

  it('refuses layout in a v2 file (strict v2 untouched)', () => {
    const doc = withDoc((d) => (d['schemaVersion'] = 2));
    expect(errorOf(doc)).toMatchObject({ code: 'unknown-field', detail: 'unknown field "layout"' });
    const pageOnly = withDoc((d) => (d.pages[0]!['layout'] = 'spread'), minimalDoc);
    pageOnly['schemaVersion'] = 2;
    expect(errorOf(pageOnly)).toMatchObject({ code: 'unknown-field' });
    const blockOnly = withDoc((d) => (block(d, 0, 0)['layout'] = 'spread'), minimalDoc);
    blockOnly['schemaVersion'] = 2;
    expect(errorOf(blockOnly)).toMatchObject({ code: 'unknown-field' });
  });

  it('refuses layout in a v1 file', () => {
    const doc = withDoc((d) => {
      d['schemaVersion'] = 1;
      d['layout'] = 'spread';
    }, minimalDoc);
    expect(errorOf(doc)).toMatchObject({ code: 'unknown-field', detail: 'unknown field "layout"' });
  });

  it.each<[string, (doc: Doc) => void]>([
    ['document', (d) => (d['layout'] = 'hanukca')],
    ['page', (d) => (d.pages[0]!['layout'] = 'hanukca')],
    ['block', (d) => (block(d, 0, 2)['layout'] = 'hanukca')],
  ])('refuses an unknown layout value at %s level', (_level, change) => {
    expect(errorOf(withDoc(change))).toMatchObject({
      code: 'invalid-value',
      detail: 'unknown layout "hanukca"',
    });
  });

  it.each<[unknown, string]>([
    [true, 'unknown layout true'],
    [1, 'unknown layout 1'],
    [null, 'unknown layout null'],
    [['spread'], 'unknown layout a list'],
  ])('refuses a layout of the wrong type (%j) as an invalid value', (value, detail) => {
    expect(errorOf(withDoc((d) => (d['layout'] = value)))).toEqual({
      kind: 'invalid-content',
      path: '',
      code: 'invalid-value',
      detail,
    });
  });

  it('is case-sensitive and does not trim', () => {
    for (const value of ['Spread', ' spread', 'spread ', 'SPREAD']) {
      expect(errorOf(withDoc((d) => (d['layout'] = value)))).toMatchObject({
        code: 'invalid-value',
      });
    }
  });

  it('quotes a long unknown value truncated (error text truncation)', () => {
    const long = 'x'.repeat(5000);
    const error = errorOf(withDoc((d) => (d['layout'] = long))) as { detail: string };
    expect(error.detail.length).toBeLessThan(80);
  });
});

describe('content schema v3: strict at every level (C1)', () => {
  it.each<[string, (doc: Doc) => void]>([
    ['document', (d) => (d['extra'] = 1)],
    ['page', (d) => (d.pages[0]!['id'] = 'p')],
    ['block', (d) => (block(d, 0, 0)['style'] = 'bold')],
    ['flag', (d) => (d.flags![0]!['dir'] = 'rtl')],
  ])('refuses an unknown field at %s level', (_level, change) => {
    expect(errorOf(withDoc(change))).toMatchObject({ code: 'unknown-field' });
  });

  it.each(['__proto__', 'constructor', 'prototype'])(
    'refuses an own %s key at every v3 level',
    (key) => {
      const base = JSON.stringify(fullDoc());
      const texts = [
        base.replace('{"schemaVersion":3', `{"${key}":{"x":1},"schemaVersion":3`),
        base.replace('{"layout":"spread","blocks"', `{"${key}":{"x":1},"layout":"spread","blocks"`),
        base.replace('{"type":"heading"', `{"${key}":{"x":1},"type":"heading"`),
        base.replace('{"id":"evening"', `{"${key}":{"x":1},"id":"evening"`),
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
});

describe('content schema v3: every v2 rule still applies (C3)', () => {
  it('refuses a when on an undeclared flag', () => {
    expect(errorOf(withDoc((d) => (block(d, 0, 2)['when'] = 'night')))).toMatchObject({
      path: 'Page 1, block 3',
      code: 'invalid-value',
      detail: 'unknown flag "night"',
    });
  });

  it('refuses a duplicate flag ID', () => {
    const doc = withDoc((d) => d.flags!.push({ id: 'evening', label: 'Again' }));
    expect(errorOf(doc)).toMatchObject({
      code: 'invalid-value',
      detail: 'duplicate flag "evening"',
    });
  });

  it('refuses a verse with both text and parts', () => {
    const doc = withDoc((d) => (block(d, 0, 3)['text'] = 'both'));
    expect(errorOf(doc)).toMatchObject({ code: 'invalid-value' });
  });

  it('refuses a blank half of parts', () => {
    const doc = withDoc((d) => (block(d, 0, 3)['parts'] = ['a', '   ']));
    expect(errorOf(doc)).toMatchObject({ code: 'empty', detail: 'part 2 is empty' });
  });

  it('refuses verse-only fields on a paragraph', () => {
    const doc = withDoc((d) => (block(d, 0, 4)['justify'] = true));
    expect(errorOf(doc)).toMatchObject({
      code: 'unknown-field',
      detail: 'unknown field "justify"',
    });
  });

  it('refuses a repeat out of range', () => {
    const doc = withDoc((d) => (block(d, 0, 3)['repeat'] = 1001));
    expect(errorOf(doc)).toMatchObject({ code: 'invalid-value' });
  });

  it('refuses the 257th counted verse', () => {
    const doc = minimalDoc();
    doc.pages[0]!.blocks = Array.from({ length: CONTENT_LIMITS_V2.countedVerses + 1 }, () => ({
      type: 'verse',
      text: 'a',
      repeat: 2,
      layout: 'spread',
    }));
    expect(errorOf(doc)).toMatchObject({ code: 'too-many' });
  });

  it('keeps the page and block caps', () => {
    const doc = minimalDoc();
    doc.pages[0]!.blocks = Array.from({ length: CONTENT_LIMITS_V2.blocksPerPage + 1 }, () => ({
      text: 'a',
    }));
    expect(errorOf(doc)).toMatchObject({ code: 'too-many' });
  });

  it('keeps flags, hidden blocks and repeat counts working in v3 (no v2-only gate)', () => {
    const doc = document(fullDoc());
    expect(hasV2Features(doc)).toBe(true);
    expect(declaredFlags(doc).map((flag) => flag.id)).toEqual(['evening']);
    // The instruction with `when: "evening"` stays hidden while the flag is off.
    const page = doc.pages[0]!;
    expect(visibleBlocks(page, new Set()).map((b) => b.index)).toEqual([0, 2, 3, 4]);
    expect(visibleBlocks(page, new Set(['evening'])).map((b) => b.index)).toEqual([0, 1, 2, 3, 4]);
    const table = buildRepeatTable(doc);
    expect(table.items).toHaveLength(1);
    expect(table.ordinalOf(0, 3)).toBe(0);
  });

  it('never throws on malformed structure', () => {
    for (const value of [null, [], 'x', 3, { pages: null }, { pages: [{ blocks: [null] }] }]) {
      const doc = {
        schemaVersion: 3,
        contentId: 'a/b',
        ...(typeof value === 'object' ? value : {}),
      };
      expect(() => parse(doc)).not.toThrow();
    }
  });
});

describe('content schema v3: version dispatch (C2)', () => {
  it('a reader built with [1, 2] refuses v3 as needing a newer app', () => {
    expect(errorOf(fullDoc(), { min: 1, max: 2 })).toEqual({
      kind: 'schema-version-unsupported',
      version: 3,
      min: 1,
      max: 2,
    });
  });

  it('never parses v4 with the v3 schema, even in a wider range', () => {
    const doc = withDoc((d) => (d['schemaVersion'] = 4));
    expect(errorOf(doc, { min: 1, max: 9 })).toEqual({
      kind: 'schema-version-unsupported',
      version: 4,
      min: 1,
      max: 9,
    });
  });
});
