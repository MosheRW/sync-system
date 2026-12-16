// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { checkPageNotes, markerIds, parseNoteLine } from '../tools/author/notes.js';

describe('parseNoteLine (#194 Q1, AC5)', () => {
  it('splits id, title and text, without the caret or the separator', () => {
    expect(parseNoteLine('^w1 The wind | It blows from the west.')).toEqual({
      id: 'w1',
      title: 'The wind',
      text: 'It blows from the west.',
      textStart: 15,
    });
  });

  it('splits at the first " | " only: a later one belongs to the text', () => {
    expect(parseNoteLine('^n Title | a | b')).toMatchObject({ title: 'Title', text: 'a | b' });
  });

  it('trims spaces and tabs around title and text and points at the text', () => {
    const note = parseNoteLine('^n   Title \t |  \tText');
    expect(note).toMatchObject({ id: 'n', title: 'Title', text: 'Text' });
    expect(note!.textStart).toBe('^n   Title \t |  \t'.length);
  });

  it('keeps asterisks, backslashes and markers as written', () => {
    expect(parseNoteLine('^n *T* \\x | **a** \\* [^m]')).toMatchObject({
      title: '*T* \\x',
      text: '**a** \\* [^m]',
    });
  });

  it('does not check the id shape (the reader does)', () => {
    expect(parseNoteLine('^__proto__ t | x')).toMatchObject({ id: '__proto__' });
    expect(parseNoteLine('^-bad! t | x')).toMatchObject({ id: '-bad!' });
  });

  it.each([
    '^',
    '^ x | y',
    '^w1',
    '^w1 title',
    '^w1 title |',
    '^w1 | text',
    '^w1  | text',
    '^w1 title|text',
    'w1 title | text',
  ])('refuses %j', (line) => {
    expect(parseNoteLine(line)).toBeNull();
  });
});

describe('checkPageNotes (#194, AC7, AC9, AC10)', () => {
  function run(declared: [string, number][], markers: [string, number][]) {
    const errors: [number, string][] = [];
    const warnings: [number, string][] = [];
    checkPageNotes(
      {
        declared: declared.map(([id, line]) => ({ id, line })),
        markers: markers.map(([id, line]) => ({ id, line })),
      },
      {
        error: (line, message) => errors.push([line, message]),
        warn: (line, message) => warnings.push([line, message]),
      },
    );
    return { errors, warnings };
  }

  it('accepts every marker with its note, notes in any order', () => {
    expect(
      run(
        [
          ['b', 9],
          ['a', 8],
        ],
        [
          ['a', 5],
          ['b', 6],
          ['a', 7],
        ],
      ),
    ).toEqual({
      errors: [],
      warnings: [],
    });
  });

  it('reports a repeated id on the repeat, naming the first line', () => {
    expect(
      run(
        [
          ['w1', 12],
          ['w1', 14],
        ],
        [['w1', 5]],
      ).errors,
    ).toEqual([[14, 'note "w1" is declared twice on this page (first on line 12)']]);
  });

  it('reports each unknown marker on its line with the design microcopy', () => {
    expect(
      run(
        [['a', 9]],
        [
          ['a', 5],
          ['w3', 6],
          ['w3', 7],
        ],
      ).errors,
    ).toEqual([
      [6, '[^w3] points to no note on this page. Add a note with id "w3" or remove the marker.'],
      [7, '[^w3] points to no note on this page. Add a note with id "w3" or remove the marker.'],
    ]);
  });

  it('warns once about a note no marker names, on its first line', () => {
    expect(
      run(
        [
          ['a', 9],
          ['w2', 10],
          ['w2', 11],
        ],
        [['a', 5]],
      ).warnings,
    ).toEqual([
      [10, 'note "w2" is not referenced on this page; check its id or add [^w2] to a verse'],
    ]);
  });

  it('treats "__proto__" as an ordinary id (security C6)', () => {
    expect(
      run(
        [['__proto__', 9]],
        [
          ['__proto__', 5],
          ['constructor', 6],
        ],
      ).errors,
    ).toEqual([
      [
        6,
        '[^constructor] points to no note on this page. Add a note with id "constructor" or remove the marker.',
      ],
    ]);
  });
});

describe('markerIds', () => {
  it('lists each marker id once, in order, inside emphasis too', () => {
    expect(markerIds('a[^x] **b[^y]** [^x] \\[^z] [^-bad]')).toEqual(['x', 'y']);
  });
});
