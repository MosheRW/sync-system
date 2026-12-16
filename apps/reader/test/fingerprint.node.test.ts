// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CanonicalJsonValue } from '../src/content/canonical-json.js';
import {
  CryptoUnavailableError,
  FINGERPRINT_PATTERN,
  computeFingerprint,
} from '../src/content/fingerprint.js';
import { parseContentText } from '../src/content/parse.js';

const vectorText = readFileSync(
  join(import.meta.dirname, 'fixtures', 'fingerprint-vector.json'),
  'utf8',
);

/**
 * The documented test vector (also in apps/reader/README.md). Cross-checked
 * with an independent implementation: Python `json.dumps(sort_keys=True,
 * separators=(',', ':'), ensure_ascii=False)` + SHA-256 gives the same hex
 * (the file has ASCII keys only, so code-point and UTF-16 order agree).
 */
const VECTOR_FINGERPRINT = 'a8672a8d9ccb84e903c9167de7dbe3d1a7b4cd42f00d53a3872687c1e7f58aee';

function parsed(text: string): CanonicalJsonValue {
  const result = parseContentText(text);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.document;
}

type Doc = {
  schemaVersion: number;
  title?: string;
  lang?: string;
  dir?: string;
  pages: { dir?: string; blocks: { text: string; dir?: string; type?: string; lang?: string }[] }[];
};

function variant(change: (doc: Doc) => void): Promise<string> {
  const doc = JSON.parse(vectorText) as Doc;
  change(doc);
  return computeFingerprint(doc);
}

describe('computeFingerprint (AC6, AC7)', () => {
  it('matches the documented vector', async () => {
    const fingerprint = await computeFingerprint(parsed(vectorText));
    expect(fingerprint).toBe(VECTOR_FINGERPRINT);
    expect(fingerprint).toMatch(FINGERPRINT_PATTERN);
  });

  it('ignores formatting and key order', async () => {
    const value = JSON.parse(vectorText) as Record<string, unknown>;
    const reordered = Object.fromEntries(Object.entries(value).reverse());
    const minified = JSON.stringify(reordered);
    const spaced = JSON.stringify(reordered, null, 8).replace(/\n/g, '\r\n');
    expect(await computeFingerprint(parsed(minified))).toBe(VECTOR_FINGERPRINT);
    expect(await computeFingerprint(parsed(spaced))).toBe(VECTOR_FINGERPRINT);
  });

  it.each<[string, (doc: Doc) => void]>([
    ['text', (d) => (d.pages[0]!.blocks[0]!.text += '!')],
    ['block direction', (d) => (d.pages[0]!.blocks[1]!.dir = 'rtl')],
    ['document direction', (d) => (d.dir = 'ltr')],
    ['added page direction', (d) => (d.pages[1]!.dir = 'rtl')],
    ['page order', (d) => d.pages.reverse()],
    ['schema version', (d) => (d.schemaVersion = 2)],
    ['title', (d) => (d.title = 'Other')],
    ['lang', (d) => (d.lang = 'he-IL')],
    ['block type', (d) => (d.pages[0]!.blocks[0]!.type = 'paragraph')],
    ['missing dir vs explicit default', (d) => (d.pages[0]!.blocks[0]!.dir = 'rtl')],
  ])('changes when the %s changes', async (_what, change) => {
    expect(await variant(change)).not.toBe(VECTOR_FINGERPRINT);
  });

  it('does not normalise Unicode (ADR 0004 E1): NFC and NFD differ', async () => {
    const composed = 'é'.normalize('NFC');
    const decomposed = 'é'.normalize('NFD');
    expect(composed).not.toBe(decomposed);
    const a = await variant((d) => (d.pages[0]!.blocks[1]!.text = composed));
    const b = await variant((d) => (d.pages[0]!.blocks[1]!.text = decomposed));
    expect(a).not.toBe(b);
  });

  it('refuses with a typed error when Web Crypto is missing (non-secure context)', async () => {
    await expect(computeFingerprint(parsed(vectorText), null)).rejects.toBeInstanceOf(
      CryptoUnavailableError,
    );
  });
});

const vectorV2Text = readFileSync(
  join(import.meta.dirname, 'fixtures', 'fingerprint-vector-v2.json'),
  'utf8',
);

/**
 * The documented v2 test vector (#123 AC4, also in apps/reader/README.md).
 * Cross-checked with Python `json.dumps(sort_keys=True, separators=(',',
 * ':'), ensure_ascii=False)` + SHA-256 (ASCII keys only).
 */
const VECTOR_V2_FINGERPRINT = '0c6a8c82af2b61e57f36061c1e250e4d0084abcd6b08279ccdeeb3ce9ec9b126';

type Json = Record<string, unknown>;
type DocV2 = Json & { flags: Json[]; pages: (Json & { blocks: Json[] })[] };

function variantV2(change: (doc: DocV2) => void): Promise<string> {
  const doc = JSON.parse(vectorV2Text) as DocV2;
  change(doc);
  return computeFingerprint(parsed(JSON.stringify(doc)));
}

describe('computeFingerprint for schema v2 (#123 AC4, AC18)', () => {
  it('matches the documented v2 vector', async () => {
    expect(await computeFingerprint(parsed(vectorV2Text))).toBe(VECTOR_V2_FINGERPRINT);
  });

  it('hashes the raw file value and the validated value the same (C3)', async () => {
    const raw = JSON.parse(vectorV2Text) as CanonicalJsonValue;
    const validated = parsed(vectorV2Text);
    expect(validated).toEqual(raw);
    expect(await computeFingerprint(validated)).toBe(await computeFingerprint(raw));
  });

  it('ignores formatting and key order', async () => {
    const value = JSON.parse(vectorV2Text) as Json;
    const reordered = Object.fromEntries(Object.entries(value).reverse());
    expect(await computeFingerprint(parsed(JSON.stringify(reordered)))).toBe(VECTOR_V2_FINGERPRINT);
    expect(await computeFingerprint(parsed(JSON.stringify(reordered, null, 3)))).toBe(
      VECTOR_V2_FINGERPRINT,
    );
  });

  it.each<[string, (doc: DocV2) => void]>([
    ['label', (d) => (d.pages[0]!.blocks[1]!['label'] = 'ב')],
    ['a half of parts', (d) => (d.pages[0]!.blocks[2]!['parts'] = ['הודו', 'כי לעולם חסדו'])],
    ['block justify', (d) => (d.pages[0]!.blocks[2]!['justify'] = true)],
    ['block option added', (d) => (d.pages[0]!.blocks[1]!['quoteMarks'] = false)],
    ['page quoteMarks', (d) => (d.pages[0]!['quoteMarks'] = false)],
    ['page firstWordEmphasis', (d) => delete d.pages[1]!['firstWordEmphasis']],
    ['document justify', (d) => (d['justify'] = false)],
    ['document quoteMarks added', (d) => (d['quoteMarks'] = true)],
    ['a hidden block (when)', (d) => (d.pages[0]!.blocks[0]!['text'] = 'אומרים')],
    ['when removed', (d) => delete d.pages[0]!.blocks[0]!['when']],
    ['flag label', (d) => (d.flags[0]!['label'] = 'ערבית')],
    [
      'flag ID',
      (d) => {
        d.flags[0]!['id'] = 'night';
        d.pages[0]!.blocks[0]!['when'] = 'night';
      },
    ],
    ['instruction to verse', (d) => (d.pages[0]!.blocks[0]!['type'] = 'verse')],
    ['repeat added (#124 AC2)', (d) => (d.pages[0]!.blocks[1]!['repeat'] = 3)],
    [
      'text to parts',
      (d) => {
        const block = d.pages[1]!.blocks[0]!;
        delete block['text'];
        block['parts'] = ['The LORD is my shepherd;', 'I shall not want.'];
      },
    ],
  ])('changes when the %s changes', async (_what, change) => {
    expect(await variantV2(change)).not.toBe(VECTOR_V2_FINGERPRINT);
  });
});

describe('computeFingerprint with verse repeat (#124 AC2, C12)', () => {
  const withRepeat = (repeat: number) =>
    variantV2((d) => (d.pages[0]!.blocks[1]!['repeat'] = repeat));

  it('changes when repeat changes, and is deterministic', async () => {
    const three = await withRepeat(3);
    expect(three).not.toBe(VECTOR_V2_FINGERPRINT);
    expect(await withRepeat(7)).not.toBe(three);
    expect(await withRepeat(3)).toBe(three);
  });

  it('ignores key order and whitespace around repeat', async () => {
    const doc = JSON.parse(vectorV2Text) as DocV2;
    doc.pages[0]!.blocks[1] = { repeat: 3, text: 'שיר המעלות', label: 'א', type: 'verse' };
    const expected = await withRepeat(3);
    expect(await computeFingerprint(parsed(JSON.stringify(doc)))).toBe(expected);
    expect(await computeFingerprint(parsed(JSON.stringify(doc, null, 2)))).toBe(expected);
  });

  it('hashes the raw file value and the validated value the same', async () => {
    const doc = JSON.parse(vectorV2Text) as DocV2;
    doc.pages[0]!.blocks[1]!['repeat'] = 7;
    const raw = JSON.parse(JSON.stringify(doc)) as CanonicalJsonValue;
    const validated = parsed(JSON.stringify(doc));
    expect(validated).toEqual(raw);
    expect(await computeFingerprint(validated)).toBe(await computeFingerprint(raw));
  });

  it('hashes 2.0 in the file as 2 (RFC 8785)', async () => {
    const doc = JSON.parse(vectorV2Text) as DocV2;
    doc.pages[0]!.blocks[1]!['repeat'] = 2;
    const text = JSON.stringify(doc).replace('"repeat":2', '"repeat":2.0');
    expect(text).toContain('"repeat":2.0');
    expect(await computeFingerprint(parsed(text))).toBe(await withRepeat(2));
  });
});

const vectorV3Text = readFileSync(
  join(import.meta.dirname, 'fixtures', 'fingerprint-vector-v3.json'),
  'utf8',
);

/**
 * The documented v3 test vector (#183, ADR 0036; also in
 * apps/reader/README.md). Invented text. Cross-checked with Python
 * `json.dumps(sort_keys=True, separators=(',', ':'), ensure_ascii=False)` +
 * SHA-256 (ASCII keys only).
 */
const VECTOR_V3_FINGERPRINT = 'e8ce6d38d7a31f7a576eb1115f0c619cb3e5125dd92081c498c25bf2c989a424';

function variantV3(change: (doc: DocV2) => void): Promise<string> {
  const doc = JSON.parse(vectorV3Text) as DocV2;
  change(doc);
  return computeFingerprint(parsed(JSON.stringify(doc)));
}

describe('computeFingerprint for schema v3 (#183, ADR 0036)', () => {
  it('matches the documented v3 vector', async () => {
    expect(await computeFingerprint(parsed(vectorV3Text))).toBe(VECTOR_V3_FINGERPRINT);
  });

  it('keeps the v1 and v2 vectors unchanged', async () => {
    expect(await computeFingerprint(parsed(vectorText))).toBe(VECTOR_FINGERPRINT);
    expect(await computeFingerprint(parsed(vectorV2Text))).toBe(VECTOR_V2_FINGERPRINT);
  });

  it('hashes the raw file value and the validated value the same (C3)', async () => {
    const raw = JSON.parse(vectorV3Text) as CanonicalJsonValue;
    const validated = parsed(vectorV3Text);
    expect(validated).toEqual(raw);
    expect(await computeFingerprint(validated)).toBe(await computeFingerprint(raw));
  });

  it.each<[string, (doc: DocV2) => void]>([
    ['document layout', (d) => (d['layout'] = 'standard')],
    ['document layout removed', (d) => delete d['layout']],
    ['page layout', (d) => (d.pages[1]!['layout'] = 'spread')],
    ['page layout added', (d) => (d.pages[0]!['layout'] = 'spread')],
    ['block layout', (d) => (d.pages[1]!.blocks[0]!['layout'] = 'standard')],
    ['block layout added', (d) => (d.pages[0]!.blocks[2]!['layout'] = 'spread')],
  ])('changes when the %s changes', async (_what, change) => {
    expect(await variantV3(change)).not.toBe(VECTOR_V3_FINGERPRINT);
  });
});

const vectorV3InlineText = readFileSync(
  join(import.meta.dirname, 'fixtures', 'fingerprint-vector-v3-inline.json'),
  'utf8',
);

/**
 * The v3 vector with inline emphasis (#186, ADR 0037): markers, escapes, an
 * escaped note marker (#184 refuses a marker with no note) and asterisks in
 * plain fields. Invented text. Cross-checked
 * with Python `json.dumps(sort_keys=True, separators=(',', ':'),
 * ensure_ascii=False)` + SHA-256 (ASCII keys only).
 */
const VECTOR_V3_INLINE_FINGERPRINT =
  '3158949e7a93d81150c7ac44ce7bb2965f14371bf869576c31e7c27552903193';

describe('computeFingerprint for inline emphasis (#186, ADR 0037)', () => {
  it('matches the documented inline vector, hashing the raw strings', async () => {
    const validated = parsed(vectorV3InlineText);
    expect(validated).toEqual(JSON.parse(vectorV3InlineText));
    expect(await computeFingerprint(validated)).toBe(VECTOR_V3_INLINE_FINGERPRINT);
    expect(await computeFingerprint(parsed(vectorV3InlineText))).toBe(VECTOR_V3_INLINE_FINGERPRINT);
  });

  it('gives "**a**" and "a" different fingerprints', async () => {
    const doc = (text: string) =>
      parsed(
        JSON.stringify({ schemaVersion: 3, contentId: 'a/b', pages: [{ blocks: [{ text }] }] }),
      );
    expect(await computeFingerprint(doc('**a**'))).not.toBe(await computeFingerprint(doc('a')));
    expect(await computeFingerprint(doc('\\*a\\*'))).not.toBe(await computeFingerprint(doc('*a*')));
  });

  it('keeps the earlier vectors unchanged', async () => {
    expect(await computeFingerprint(parsed(vectorText))).toBe(VECTOR_FINGERPRINT);
    expect(await computeFingerprint(parsed(vectorV2Text))).toBe(VECTOR_V2_FINGERPRINT);
    expect(await computeFingerprint(parsed(vectorV3Text))).toBe(VECTOR_V3_FINGERPRINT);
  });
});

const vectorV3NotesText = readFileSync(
  join(import.meta.dirname, 'fixtures', 'fingerprint-vector-v3-notes.json'),
  'utf8',
);

/**
 * The v3 vector with page notes (#184, ADR 0038): markers, a note
 * referenced twice, an unreferenced note, emphasis and a line break in note
 * text, Hebrew. Invented text. Cross-checked with Python
 * `json.dumps(sort_keys=True, separators=(',', ':'), ensure_ascii=False)` +
 * SHA-256 (ASCII keys only). The algorithm is unchanged.
 */
const VECTOR_V3_NOTES_FINGERPRINT =
  '44b11f4095d62ed2ac0d24e1f7973f2ac4343955bb634682d3d41d9dd7e534fb';

describe('computeFingerprint for page notes (#184, ADR 0038)', () => {
  it('matches the notes vector, hashing the file as is', async () => {
    const validated = parsed(vectorV3NotesText);
    expect(validated).toEqual(JSON.parse(vectorV3NotesText));
    expect(await computeFingerprint(validated)).toBe(VECTOR_V3_NOTES_FINGERPRINT);
  });

  it('changes with a note title', async () => {
    const value = JSON.parse(vectorV3NotesText) as {
      pages: { notes: { title: string }[] }[];
    };
    value.pages[0]!.notes[0]!.title = 'Drizzle';
    const changed = await computeFingerprint(parsed(JSON.stringify(value)));
    expect(changed).not.toBe(VECTOR_V3_NOTES_FINGERPRINT);
  });

  it('keeps the earlier vectors unchanged', async () => {
    expect(await computeFingerprint(parsed(vectorText))).toBe(VECTOR_FINGERPRINT);
    expect(await computeFingerprint(parsed(vectorV2Text))).toBe(VECTOR_V2_FINGERPRINT);
    expect(await computeFingerprint(parsed(vectorV3Text))).toBe(VECTOR_V3_FINGERPRINT);
  });
});

const vectorV3SectionsText = readFileSync(
  join(import.meta.dirname, 'fixtures', 'fingerprint-vector-v3-sections.json'),
  'utf8',
);

/**
 * The v3 vector with counted sections (#190, ADR 0040): a section named by
 * its heading, one by its label, a hidden one, a counted verse between them,
 * a note marker inside a child, and a Hebrew spread page. Invented text.
 * Cross-checked with Python `json.dumps(sort_keys=True, separators=(',',
 * ':'), ensure_ascii=False)` + SHA-256 (ASCII keys only). The algorithm is
 * unchanged.
 */
const VECTOR_V3_SECTIONS_FINGERPRINT =
  'f80630a2b9c43ad82fd22c166567289b930a864daa99a781261f63a65cef57df';

describe('computeFingerprint for counted sections (#190, ADR 0040)', () => {
  it('matches the sections vector, hashing the file as is (S14)', async () => {
    const validated = parsed(vectorV3SectionsText);
    expect(validated).toEqual(JSON.parse(vectorV3SectionsText));
    expect(await computeFingerprint(validated)).toBe(VECTOR_V3_SECTIONS_FINGERPRINT);
  });

  it.each<[string, (doc: DocV2) => void]>([
    ['section repeat', (d) => (d.pages[0]!.blocks[1]!['repeat'] = 6)],
    ['section label added', (d) => (d.pages[0]!.blocks[1]!['label'] = 'Kitchen')],
    ['child text', (d) => ((d.pages[0]!.blocks[1]!['blocks'] as Json[])[0]!['text'] = 'Passage Z')],
  ])('changes when the %s changes', async (_what, change) => {
    const doc = JSON.parse(vectorV3SectionsText) as DocV2;
    change(doc);
    expect(await computeFingerprint(parsed(JSON.stringify(doc)))).not.toBe(
      VECTOR_V3_SECTIONS_FINGERPRINT,
    );
  });

  it('keeps the earlier vectors unchanged', async () => {
    expect(await computeFingerprint(parsed(vectorText))).toBe(VECTOR_FINGERPRINT);
    expect(await computeFingerprint(parsed(vectorV2Text))).toBe(VECTOR_V2_FINGERPRINT);
    expect(await computeFingerprint(parsed(vectorV3Text))).toBe(VECTOR_V3_FINGERPRINT);
    expect(await computeFingerprint(parsed(vectorV3InlineText))).toBe(VECTOR_V3_INLINE_FINGERPRINT);
    expect(await computeFingerprint(parsed(vectorV3NotesText))).toBe(VECTOR_V3_NOTES_FINGERPRINT);
  });
});
