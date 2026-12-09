import { describe, expect, it } from 'vitest';
import { CONTENT_LIMITS_V3 } from '../src/content/limits.js';
import { parseContentText } from '../src/content/parse.js';

// Page notes in schema v3 (#184, ADR 0038 A1, B1; architecture 5.1).
// Invented text only: weather, trees, a walk, a kitchen.

type Json = Record<string, unknown>;
type Doc = Json & { pages: (Json & { blocks: Json[] })[] };

function note(id: string, extra: Json = {}): Json {
  return { id, title: `About ${id}`, text: `More about ${id}.`, ...extra };
}

function doc(blocks: Json[], notes: unknown, version = 3): Doc {
  const page: Json & { blocks: Json[] } = { blocks };
  if (notes !== undefined) page['notes'] = notes;
  return { schemaVersion: version, contentId: 'acme/notes', pages: [page] };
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

describe('schema v3 notes: accepted books', () => {
  it('accepts notes, markers in every rich-text field and an unreferenced note', () => {
    const value = doc(
      [
        { text: 'The oak[^oak] grew by the road.' },
        { type: 'verse', text: 'Wind[^wind] in the branches.' },
        { type: 'verse', parts: ['Leaves fall[^oak]', 'rain[^rain] follows'] },
      ],
      [note('oak'), note('wind'), note('rain'), note('general')],
    );
    const result = parse(value);
    expect(result.ok).toBe(true);
    // The document is the file's own data (C3).
    if (result.ok) expect(result.document).toEqual(value);
  });

  it('accepts emphasis in note text', () => {
    const value = doc(
      [{ text: 'Soup[^pot].' }],
      [note('pot', { text: 'Stir **slowly**, *then* wait.' })],
    );
    expect(parse(value).ok).toBe(true);
  });

  it('accepts a marker in a block a flag hides', () => {
    const value: Doc = {
      ...doc([{ text: 'Fog[^fog].', when: 'morning' }, { text: 'Sun.' }], [note('fog')]),
      flags: [{ id: 'morning', label: 'Morning' }],
    };
    expect(parse(value).ok).toBe(true);
  });

  it('accepts every limit exactly', () => {
    const notes = Array.from({ length: CONTENT_LIMITS_V3.notesPerPage }, (_, i) =>
      note(`n${i}`, {
        title: 't'.repeat(CONTENT_LIMITS_V3.noteTitleLength),
        text: 'x'.repeat(CONTENT_LIMITS_V3.noteTextLength),
      }),
    );
    notes[0] = note('a'.repeat(32));
    expect(parse(doc([{ text: 'Bread.' }], notes)).ok).toBe(true);
  });

  it('keeps marker-like text in headings, instructions and escaped markers plain', () => {
    const value = doc(
      [
        { type: 'heading', text: 'Title[^none]' },
        { type: 'instruction', text: 'Step[^none]' },
        { text: 'Literal \\[^none] marker.' },
      ],
      undefined,
    );
    expect(parse(value).ok).toBe(true);
  });
});

describe('schema v3 notes: refused books', () => {
  it.each<[string, unknown, Json]>([
    ['an empty list', [], { path: 'Page 1', code: 'empty', detail: 'has no notes' }],
    [
      'a list of 21',
      Array.from({ length: 21 }, (_, i) => note(`n${i}`)),
      { path: 'Page 1', code: 'too-many', detail: 'has more than 20 notes' },
    ],
    ['a non-list', { a: 1 }, { path: 'Page 1', code: 'wrong-type' }],
    [
      'an unknown note field',
      [note('a', { color: 'red' })],
      { path: 'Page 1, note 1', code: 'unknown-field', detail: 'unknown field "color"' },
    ],
    [
      'a missing title',
      [{ id: 'a', text: 'x' }],
      { path: 'Page 1, note 1', code: 'missing-field', detail: 'missing title' },
    ],
    [
      'an empty ID',
      [note('')],
      { path: 'Page 1, note 1', code: 'empty', detail: 'note ID is empty' },
    ],
    [
      'a 33-character ID',
      [note('a'.repeat(33))],
      { path: 'Page 1, note 1', code: 'too-long', detail: 'note ID is longer than 32 characters' },
    ],
    [
      'an ID with a capital',
      [note('Oak')],
      {
        path: 'Page 1, note 1',
        code: 'invalid-value',
        detail:
          'note ID may use only a-z, 0-9 and "-", and must start and end with a letter or digit',
      },
    ],
    [
      'an empty title',
      [note('a', { title: '' })],
      { path: 'Page 1, note 1', code: 'empty', detail: 'title is empty' },
    ],
    [
      'an 81-character title',
      [note('a', { title: 't'.repeat(81) })],
      { path: 'Page 1, note 1', code: 'too-long', detail: 'title is longer than 80 characters' },
    ],
    [
      'a title with a line break',
      [note('a', { title: 'Two\nlines' })],
      { path: 'Page 1, note 1', code: 'invalid-value', detail: 'title must be one line' },
    ],
    [
      'a blank title',
      [note('a', { title: '   ' })],
      { path: 'Page 1, note 1', code: 'invalid-value', detail: 'title is blank' },
    ],
    [
      'a title with a bidi control',
      [note('a', { title: 'Tea‮aet' })],
      {
        path: 'Page 1, note 1',
        code: 'invalid-text',
        detail: 'title contains a bidi control character',
      },
    ],
    [
      'an empty text',
      [note('a', { text: '' })],
      { path: 'Page 1, note 1', code: 'empty', detail: 'text is empty' },
    ],
    [
      'a blank text',
      [note('a', { text: ' \n ' })],
      { path: 'Page 1, note 1', code: 'empty', detail: 'text is empty' },
    ],
    [
      'a 2001-character text',
      [note('a', { text: 'x'.repeat(2001) })],
      { path: 'Page 1, note 1', code: 'too-long', detail: 'text is longer than 2000 characters' },
    ],
    [
      'unclosed bold in a note',
      [note('a', { text: 'Stir **slowly' })],
      { path: 'Page 1, note 1', code: 'invalid-text', detail: `text: ${UNCLOSED_BOLD(6)}` },
    ],
    [
      'a marker in a note',
      [note('a'), note('b', { text: 'See [^a].' })],
      {
        path: 'Page 1, note 2',
        code: 'invalid-text',
        detail: 'text: a note cannot link to another note',
      },
    ],
    [
      'a duplicate ID',
      [note('a'), note('b'), note('a')],
      { path: 'Page 1, note 3', code: 'invalid-value', detail: 'duplicate note "a"' },
    ],
  ])('refuses %s', (_what, notes, expected) => {
    expect(errorOf(doc([{ text: 'Bread.' }], notes))).toMatchObject({
      kind: 'invalid-content',
      ...expected,
    });
  });

  it('refuses a marker that names no note of its page, with the block path', () => {
    const value = doc(
      [{ text: 'fine' }, { type: 'verse', parts: ['a', 'b[^ghost]'] }],
      [note('a')],
    );
    expect(errorOf(value)).toEqual({
      kind: 'invalid-content',
      path: 'Page 1, block 2',
      code: 'invalid-text',
      detail: `part 2: note "ghost" is not in this page's notes`,
    });
  });

  it('refuses a marker on a page without notes', () => {
    expect(errorOf(doc([{ text: 'Rain[^rain].' }], undefined))).toMatchObject({
      path: 'Page 1, block 1',
      detail: `text: note "rain" is not in this page's notes`,
    });
  });

  it('refuses a marker that names a note of another page', () => {
    const value: Doc = {
      schemaVersion: 3,
      contentId: 'acme/notes',
      pages: [
        { blocks: [{ text: 'Oak.' }], notes: [note('oak')] },
        { blocks: [{ text: 'Elm[^oak].' }] },
      ],
    };
    expect(errorOf(value)).toMatchObject({ path: 'Page 2, block 1', code: 'invalid-text' });
  });

  it('runs the note checks before the block grammar, and the references last', () => {
    // A duplicate ID, a broken block and an unknown marker: the duplicate wins.
    const value = doc([{ text: '**x' }, { text: 'y[^zz]' }], [note('a'), note('a')]);
    expect(errorOf(value)).toMatchObject({ detail: 'duplicate note "a"' });
    // A broken block and an unknown marker: the grammar wins.
    const second = doc([{ text: 'y[^zz]' }, { text: '**x' }], [note('a')]);
    expect(errorOf(second)).toMatchObject({ path: 'Page 1, block 2', code: 'invalid-text' });
  });

  it('never quotes note text or titles in a detail', () => {
    const error = errorOf(
      doc([{ text: 'x' }], [note('a', { title: 'secret title', text: '<b>secret **words' })]),
    );
    if (error.kind !== 'invalid-content') throw new Error('wrong kind');
    expect(error.detail).not.toContain('secret');
  });

  it('refuses notes in a v2 book as an unknown field', () => {
    expect(errorOf(doc([{ text: 'Bread.' }], [note('a')], 2))).toMatchObject({
      code: 'unknown-field',
      detail: 'unknown field "notes"',
    });
  });

  it('is refused by a reader that supports only v1 and v2', () => {
    expect(errorOf(doc([{ text: 'Rain[^a].' }], [note('a')]), { min: 1, max: 2 })).toEqual({
      kind: 'schema-version-unsupported',
      version: 3,
      min: 1,
      max: 2,
    });
  });
});
