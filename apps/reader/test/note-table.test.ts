import { describe, expect, it } from 'vitest';
import { parseInline } from '../src/content/inline.js';
import {
  type NotePageSource,
  buildPageNoteTable,
  pageNoteIds,
  richTextsOf,
} from '../src/content/notes.js';

// Invented text only (#184 test plan): weather, trees, a walk, a kitchen.

const note = (id: string, title = `About ${id}`) => ({ id, title, text: `More on ${id}.` });

function page(blocks: NotePageSource['blocks'], ids: string[]): NotePageSource {
  return { blocks, notes: ids.map((id) => note(id)) };
}

const numbers = (source: NotePageSource) =>
  buildPageNoteTable(source)!.byIndex.map((n) => [n.id, n.number, n.referenced]);

describe('page note table (#184, ADR 0038 C1)', () => {
  it('is null for a page without notes', () => {
    expect(buildPageNoteTable({ blocks: [{ text: 'Rain[^rain].' }] })).toBeNull();
    expect(buildPageNoteTable({ blocks: [{ text: 'x' }], notes: [] })).toBeNull();
  });

  it('numbers notes by their first marker in file order', () => {
    const source = page(
      [{ text: 'The oak[^oak] grew.' }, { type: 'verse', text: 'Wind[^wind] and rain[^rain].' }],
      ['rain', 'wind', 'oak'],
    );
    expect(numbers(source)).toEqual([
      ['rain', 3, true],
      ['wind', 2, true],
      ['oak', 1, true],
    ]);
    expect(buildPageNoteTable(source)!.notes.map((n) => n.id)).toEqual(['oak', 'wind', 'rain']);
  });

  it('keeps one number for a note referenced twice', () => {
    const source = page(
      [{ text: 'Soup[^pot] boils.' }, { text: 'Salt[^salt], then the soup[^pot] again.' }],
      ['pot', 'salt'],
    );
    expect(numbers(source)).toEqual([
      ['pot', 1, true],
      ['salt', 2, true],
    ]);
  });

  it('numbers never-referenced notes after the referenced ones, in list order', () => {
    const source = page([{ text: 'A walk[^walk].' }], ['general', 'walk', 'extra']);
    expect(numbers(source)).toEqual([
      ['general', 2, false],
      ['walk', 1, true],
      ['extra', 3, false],
    ]);
  });

  it('counts markers in blocks a flag hides (C1)', () => {
    const hidden = {
      blocks: [
        { text: 'Fog[^fog].', when: 'morning' },
        { text: 'Sun[^sun].' },
      ] as NotePageSource['blocks'],
      notes: [note('sun'), note('fog')],
    };
    expect(numbers(hidden)).toEqual([
      ['sun', 2, true],
      ['fog', 1, true],
    ]);
  });

  it('reads both parts of a verse, part 1 first', () => {
    const source = page(
      [{ type: 'verse', parts: ['Leaves[^leaf] fall', 'branches[^branch] bend'] }],
      ['branch', 'leaf'],
    );
    expect(numbers(source)).toEqual([
      ['branch', 2, true],
      ['leaf', 1, true],
    ]);
  });

  it('ignores markers in headings and instructions (plain fields)', () => {
    const source = page(
      [
        { type: 'heading', text: 'Title[^a]' },
        { type: 'instruction', text: 'Step[^b]' },
        { text: 'Body[^b].' },
      ],
      ['a', 'b'],
    );
    expect(numbers(source)).toEqual([
      ['a', 2, false],
      ['b', 1, true],
    ]);
  });

  it('ignores unknown marker IDs and finds markers inside emphasis', () => {
    const source = page([{ text: '**Bread[^ghost] and *jam[^jam]***' }], ['jam']);
    expect(numbers(source)).toEqual([['jam', 1, true]]);
  });

  it('looks IDs up in a Map: prototype names are unknown', () => {
    const table = buildPageNoteTable(page([{ text: 'x' }], ['tea']))!;
    expect(table.indexOf('tea')).toBe(0);
    expect(table.indexOf('constructor')).toBeUndefined();
    expect(table.indexOf('__proto__')).toBeUndefined();
    expect(Object.isFrozen(table.byIndex)).toBe(true);
  });

  it('lists the note IDs of a parse in order, repeats kept', () => {
    expect(pageNoteIds(parseInline('a[^x] *b[^y]* c[^x]').nodes)).toEqual(['x', 'y', 'x']);
  });

  it('gives the rich-text fields of a block', () => {
    expect(richTextsOf({ text: 'p' })).toEqual(['p']);
    expect(richTextsOf({ type: 'verse', parts: ['a', 'b'] })).toEqual(['a', 'b']);
    expect(richTextsOf({ type: 'heading', text: 'h' })).toEqual([]);
  });
});

describe('page note table with counted sections (#190, design F5)', () => {
  it('numbers markers inside a section in place, hidden sections included', () => {
    const source = page(
      [
        { text: 'The oak[^oak] grew.' },
        {
          type: 'section',
          blocks: [{ type: 'heading', text: 'Passage A' }, { text: 'Wind[^wind] rose.' }],
        },
        { type: 'verse', text: 'Rain[^rain] fell.' },
        { type: 'section', blocks: [{ type: 'verse', text: 'The map[^map] is old.' }] },
      ],
      ['map', 'rain', 'wind', 'oak'],
    );
    expect(numbers(source)).toEqual([
      ['map', 4, true],
      ['rain', 3, true],
      ['wind', 2, true],
      ['oak', 1, true],
    ]);
  });

  it('never reads the own blocks of a child section (one level only)', () => {
    const source = page(
      [
        {
          type: 'section',
          blocks: [{ type: 'section', blocks: [{ text: 'Deep[^deep].' }] }],
        },
      ],
      ['deep'],
    );
    expect(numbers(source)).toEqual([['deep', 1, false]]);
  });
});
