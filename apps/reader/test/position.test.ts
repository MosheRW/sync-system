import { describe, expect, it } from 'vitest';
import { pageNoteCounts } from '../src/content/notes.js';
import { buildRepeatTable } from '../src/content/repeat.js';
import {
  MAX_POSITION_COUNTS,
  MAX_POSITION_NOTES,
  decodeGroupPosition,
  decodePosition,
  encodePosition,
} from '../src/group/position.js';
import { countedDoc, sectionsDoc } from './helpers/repeat.js';

describe('position payload v1 (#24 AC29, architecture 6)', () => {
  it('encodes exactly { v: 1, pageIndex }', () => {
    expect(encodePosition(3, null)).toEqual({ v: 1, pageIndex: 3 });
    expect(Object.keys(encodePosition(0, null))).toEqual(['v', 'pageIndex']);
    expect(JSON.stringify(encodePosition(12, null))).toBe('{"v":1,"pageIndex":12}');
  });

  it('decodes a valid position inside the book', () => {
    expect(decodePosition({ v: 1, pageIndex: 0 }, 5)).toBe(0);
    expect(decodePosition({ pageIndex: 4, v: 1 }, 5)).toBe(4);
    expect(decodePosition(JSON.parse('{"v":1,"pageIndex":2}'), 3)).toBe(2);
  });

  const proto = Object.create({ v: 1 }) as Record<string, unknown>;
  proto['pageIndex'] = 1;
  const nullProto = Object.assign(Object.create(null) as object, { v: 1, pageIndex: 1 });
  class Position {
    v = 1;
    pageIndex = 1;
  }

  it.each<[string, unknown]>([
    ['an unknown version', { v: 3, pageIndex: 1 }],
    ['v2 without counts', { v: 2, pageIndex: 1 }],
    ['a string version', { v: '1', pageIndex: 1 }],
    ['an extra key', { v: 1, pageIndex: 1, preview: true }],
    ['v1 with counts', { v: 1, pageIndex: 1, counts: [0] }],
    ['a missing page', { v: 1 }],
    ['a negative page', { v: 1, pageIndex: -1 }],
    ['a fractional page', { v: 1, pageIndex: 1.5 }],
    ['a page past the end', { v: 1, pageIndex: 5 }],
    ['a huge page', { v: 1, pageIndex: Number.MAX_SAFE_INTEGER + 2 }],
    ['NaN', { v: 1, pageIndex: Number.NaN }],
    ['a string page', { v: 1, pageIndex: '1' }],
    ['an array', [1, 1]],
    ['a number', 3],
    ['null', null],
    ['undefined', undefined],
    ['an inherited version', proto],
    ['a null-prototype object', nullProto],
    ['a class instance', new Position()],
    ['__proto__ from JSON', JSON.parse('{"__proto__":{"v":1},"pageIndex":1}')],
  ])('ignores %s', (_name, value) => {
    expect(decodePosition(value, 5)).toBeNull();
  });
});

const table = buildRepeatTable(countedDoc()); // N = 3, 7, 2
const emptyTable = buildRepeatTable({
  schemaVersion: 1,
  contentId: 'a/b',
  pages: [{ blocks: [{ text: 'a' }] }],
});
const PAGES = 3;

describe('position payload v2 (#124 ADR 0032)', () => {
  it('encodes exactly { v: 2, pageIndex, counts } with a fresh copy of the counts', () => {
    const counts = Object.freeze([1, 0, 2]);
    const position = encodePosition(1, counts);
    expect(position).toEqual({ v: 2, pageIndex: 1, counts: [1, 0, 2] });
    expect(Object.keys(position)).toEqual(['v', 'pageIndex', 'counts']);
    expect(position['counts']).not.toBe(counts);
    expect(JSON.stringify(position)).toBe('{"v":2,"pageIndex":1,"counts":[1,0,2]}');
  });

  it('keeps v1 byte-identical for a book without counted verses (AC11, C5)', () => {
    expect(JSON.stringify(encodePosition(4, null))).toBe('{"v":1,"pageIndex":4}');
  });

  it('the largest v2 position is 1315 bytes (AC11, C13)', () => {
    const counts = Array.from({ length: MAX_POSITION_COUNTS }, () => 1000);
    const bytes = new TextEncoder().encode(JSON.stringify(encodePosition(4999, counts))).length;
    expect(bytes).toBe(1315);
    expect(bytes).toBeLessThan(1400);
  });

  it('decodes a valid v2 position for the book', () => {
    const decoded = decodeGroupPosition({ v: 2, pageIndex: 1, counts: [3, 7, 2] }, PAGES, table);
    expect(decoded).toEqual({ pageIndex: 1, counts: [3, 7, 2], notes: null });
    expect(Object.isFrozen(decoded!.counts)).toBe(true);
    expect(decodePosition({ v: 2, pageIndex: 1, counts: [0, 0, 0] }, PAGES)).toBe(1);
  });

  it('returns a fresh array, never the wire one', () => {
    const wire = [1, 2, 0];
    const decoded = decodeGroupPosition({ v: 2, pageIndex: 0, counts: wire }, PAGES, table);
    expect(decoded!.counts).not.toBe(wire);
    wire[0] = 3;
    expect(decoded!.counts).toEqual([1, 2, 0]);
  });

  it('accepts v1 for a counted book: the page moves, the counts stay as they were', () => {
    expect(decodeGroupPosition({ v: 1, pageIndex: 2 }, PAGES, table)).toEqual({
      pageIndex: 2,
      counts: null,
      notes: null,
    });
  });

  it('normalises -0 to 0 (security L1)', () => {
    const decoded = decodeGroupPosition(
      JSON.parse('{"v":2,"pageIndex":0,"counts":[-0,1,0]}'),
      PAGES,
      table,
    );
    expect(Object.is(decoded!.counts![0], 0)).toBe(true);
  });

  // A real hole: index 1 is never assigned.
  const holey: number[] = [];
  holey[0] = 1;
  holey[2] = 0;
  const arrayLike = { length: 3, 0: 1, 1: 0, 2: 0 };
  const proto = Object.create({ counts: [0, 0, 0] }) as Record<string, unknown>;
  proto['v'] = 2;
  proto['pageIndex'] = 0;

  it.each<[string, unknown]>([
    ['an extra key', { v: 2, pageIndex: 0, counts: [0, 0, 0], extra: 1 }],
    ['a wrong version', { v: 3, pageIndex: 0, counts: [0, 0, 0] }],
    ['counts not an array', { v: 2, pageIndex: 0, counts: '0,0,0' }],
    ['counts as an array-like object', { v: 2, pageIndex: 0, counts: arrayLike }],
    ['an empty counts', { v: 2, pageIndex: 0, counts: [] }],
    ['257 counts', { v: 2, pageIndex: 0, counts: Array.from({ length: 257 }, () => 0) }],
    ['10 000 counts', { v: 2, pageIndex: 0, counts: Array.from({ length: 10_000 }, () => 0) }],
    ['a holey counts', { v: 2, pageIndex: 0, counts: holey }],
    ['a fractional count', { v: 2, pageIndex: 0, counts: [0, 1.5, 0] }],
    ['a negative count', { v: 2, pageIndex: 0, counts: [0, -1, 0] }],
    ['a count above 1000', { v: 2, pageIndex: 0, counts: [0, 1001, 0] }],
    ['a string count', { v: 2, pageIndex: 0, counts: [0, '1', 0] }],
    ['a null count', { v: 2, pageIndex: 0, counts: [0, null, 0] }],
    ['a nested array', { v: 2, pageIndex: 0, counts: [0, [1], 0] }],
    ['NaN', { v: 2, pageIndex: 0, counts: [0, Number.NaN, 0] }],
    ['Infinity', { v: 2, pageIndex: 0, counts: [0, Number.POSITIVE_INFINITY, 0] }],
    ['1e999 from JSON', JSON.parse('{"v":2,"pageIndex":0,"counts":[0,1e999,0]}')],
    ['a page past the end', { v: 2, pageIndex: 3, counts: [0, 0, 0] }],
    ['inherited counts', proto],
    [
      '__proto__ from JSON',
      JSON.parse('{"__proto__":{"x":1},"v":2,"pageIndex":0,"counts":[0,0,0]}'),
    ],
    ['__proto__ instead of counts', JSON.parse('{"v":2,"pageIndex":0,"__proto__":[0,0,0]}')],
  ])('ignores the whole position with %s (no move, AC10)', (_name, value) => {
    expect(decodeGroupPosition(value, PAGES, table)).toBeNull();
    expect(decodePosition(value, PAGES)).toBeNull();
  });

  it.each<[string, number[]]>([
    ['too few counts', [0, 0]],
    ['too many counts', [0, 0, 0, 0]],
    ['a count above N', [4, 0, 0]],
    ['a count above N on the last verse', [0, 0, 3]],
  ])('follows the page but ignores counts with %s (AC10, C3)', (_name, counts) => {
    expect(decodeGroupPosition({ v: 2, pageIndex: 2, counts }, PAGES, table)).toEqual({
      pageIndex: 2,
      counts: null,
      notes: null,
    });
  });

  it('ignores counts from any v2 position for a book without counted verses', () => {
    expect(decodeGroupPosition({ v: 2, pageIndex: 0, counts: [1] }, 1, emptyTable)).toEqual({
      pageIndex: 0,
      counts: null,
      notes: null,
    });
  });

  it('round-trips through JSON', () => {
    const wire = JSON.parse(JSON.stringify(encodePosition(2, [1, 7, 0]))) as unknown;
    expect(decodeGroupPosition(wire, PAGES, table)).toEqual({
      pageIndex: 2,
      counts: [1, 7, 0],
      notes: null,
    });
  });
});

describe('position payload v3: open notes (#184, ADR 0038 D1, security N1-N3)', () => {
  // Pages with 3, 0 and 20 notes; the counted book's table (N = 3, 7, 2).
  const noteCounts = [3, 0, 20];

  it('encodes { v: 3, pageIndex, notes } with a fresh sorted copy, without counts', () => {
    const open = Object.freeze([2, 0]);
    const position = encodePosition(1, null, open);
    expect(position).toEqual({ v: 3, pageIndex: 1, notes: [0, 2] });
    expect(Object.keys(position)).toEqual(['v', 'pageIndex', 'notes']);
    expect(position['notes']).not.toBe(open);
    expect(JSON.stringify(encodePosition(0, null, []))).toBe('{"v":3,"pageIndex":0,"notes":[]}');
  });

  it('encodes counts and notes in the key order v, pageIndex, counts, notes', () => {
    const position = encodePosition(2, [1, 0, 2], [1]);
    expect(Object.keys(position)).toEqual(['v', 'pageIndex', 'counts', 'notes']);
    expect(JSON.stringify(position)).toBe('{"v":3,"pageIndex":2,"counts":[1,0,2],"notes":[1]}');
  });

  it('keeps v1 and v2 bytes for a book without notes (N3)', () => {
    expect(JSON.stringify(encodePosition(4, null, null))).toBe('{"v":1,"pageIndex":4}');
    expect(JSON.stringify(encodePosition(1, [1, 0, 2], null))).toBe(
      '{"v":2,"pageIndex":1,"counts":[1,0,2]}',
    );
  });

  it('the largest v3 position is 1375 bytes, under the 1400 floor', () => {
    const counts = Array.from({ length: MAX_POSITION_COUNTS }, () => 1000);
    const notes = Array.from({ length: MAX_POSITION_NOTES }, (_, i) => i);
    const bytes = new TextEncoder().encode(
      JSON.stringify(encodePosition(4999, counts, notes)),
    ).length;
    expect(bytes).toBe(1375);
    expect(bytes).toBeLessThan(1400);
    expect(JSON.stringify(encodePosition(4999, null, notes)).length).toBeLessThanOrEqual(84);
  });

  it('decodes a v3 position that fits the book, frozen and fresh', () => {
    const wire = [0, 2];
    const decoded = decodeGroupPosition(
      { v: 3, pageIndex: 0, counts: [3, 7, 2], notes: wire },
      PAGES,
      table,
      noteCounts,
    );
    expect(decoded).toEqual({ pageIndex: 0, counts: [3, 7, 2], notes: [0, 2] });
    expect(decoded!.notes).not.toBe(wire);
    expect(Object.isFrozen(decoded!.notes)).toBe(true);
    expect(
      decodeGroupPosition({ v: 3, pageIndex: 2, notes: [19] }, PAGES, table, noteCounts),
    ).toEqual({ pageIndex: 2, counts: null, notes: [19] });
    expect(decodePosition({ v: 3, pageIndex: 1, notes: [] }, PAGES)).toBe(1);
  });

  it('accepts an empty list on any page, also one without notes', () => {
    expect(
      decodeGroupPosition({ v: 3, pageIndex: 1, notes: [] }, PAGES, table, noteCounts),
    ).toEqual({ pageIndex: 1, counts: null, notes: [] });
    expect(decodeGroupPosition({ v: 3, pageIndex: 1, notes: [] }, PAGES, table, null)).toEqual({
      pageIndex: 1,
      counts: null,
      notes: [],
    });
  });

  it('normalises -0 to 0', () => {
    const decoded = decodeGroupPosition(
      JSON.parse('{"v":3,"pageIndex":0,"notes":[-0,1]}'),
      PAGES,
      table,
      noteCounts,
    );
    expect(Object.is(decoded!.notes![0], 0)).toBe(true);
  });

  const holey: number[] = [];
  holey[0] = 0;
  holey[2] = 2;
  const arrayLike = { length: 1, 0: 0 };

  it.each<[string, unknown]>([
    ['an extra key', { v: 3, pageIndex: 0, notes: [], extra: 1 }],
    ['an extra key with counts', { v: 3, pageIndex: 0, counts: [0, 0, 0], notes: [], x: 1 }],
    ['v3 without notes', { v: 3, pageIndex: 0 }],
    ['v3 with counts and no notes', { v: 3, pageIndex: 0, counts: [0, 0, 0] }],
    ['v2 with notes', { v: 2, pageIndex: 0, counts: [0, 0, 0], notes: [] }],
    ['v1 with notes', { v: 1, pageIndex: 0, notes: [] }],
    ['notes not an array', { v: 3, pageIndex: 0, notes: '0' }],
    ['notes as an array-like object', { v: 3, pageIndex: 0, notes: arrayLike }],
    ['21 entries', { v: 3, pageIndex: 0, notes: Array.from({ length: 21 }, (_, i) => i) }],
    ['10 000 entries', { v: 3, pageIndex: 0, notes: Array.from({ length: 10_000 }, () => 0) }],
    ['index 20', { v: 3, pageIndex: 0, notes: [20] }],
    ['a negative index', { v: 3, pageIndex: 0, notes: [-1] }],
    ['a fractional index', { v: 3, pageIndex: 0, notes: [1.5] }],
    ['a string index', { v: 3, pageIndex: 0, notes: ['1'] }],
    ['a null index', { v: 3, pageIndex: 0, notes: [null] }],
    ['unsorted', { v: 3, pageIndex: 0, notes: [2, 1] }],
    ['a duplicate', { v: 3, pageIndex: 0, notes: [1, 1] }],
    ['-0 then 0', JSON.parse('{"v":3,"pageIndex":0,"notes":[-0,0]}')],
    ['a hole', { v: 3, pageIndex: 0, notes: holey }],
    ['a bad counts', { v: 3, pageIndex: 0, counts: [], notes: [] }],
    ['__proto__ instead of notes', JSON.parse('{"v":3,"pageIndex":0,"__proto__":[0]}')],
    ['a page past the end', { v: 3, pageIndex: 3, notes: [] }],
  ])('ignores the whole position with %s (no move)', (_name, value) => {
    expect(decodeGroupPosition(value, PAGES, table, noteCounts)).toBeNull();
    expect(decodePosition(value, PAGES)).toBeNull();
  });

  it.each<[string, number, number[]]>([
    ['an index at the page note count', 0, [3]],
    ['any note on a page without notes', 1, [0]],
    ['a later index past the count', 0, [0, 1, 5]],
  ])('follows the page but ignores notes with %s (N2)', (_name, pageIndex, notes) => {
    expect(decodeGroupPosition({ v: 3, pageIndex, notes }, PAGES, table, noteCounts)).toEqual({
      pageIndex,
      counts: null,
      notes: null,
    });
  });

  it('ignores notes for a book without notes, still follows', () => {
    expect(decodeGroupPosition({ v: 3, pageIndex: 0, notes: [0] }, PAGES, table, null)).toEqual({
      pageIndex: 0,
      counts: null,
      notes: null,
    });
  });

  it('keeps counts and notes independent', () => {
    expect(
      decodeGroupPosition(
        { v: 3, pageIndex: 0, counts: [9, 0, 0], notes: [1] },
        PAGES,
        table,
        noteCounts,
      ),
    ).toEqual({ pageIndex: 0, counts: null, notes: [1] });
  });

  it('round-trips through JSON', () => {
    const wire = JSON.parse(JSON.stringify(encodePosition(0, [1, 7, 0], [2, 0]))) as unknown;
    expect(decodeGroupPosition(wire, PAGES, table, noteCounts)).toEqual({
      pageIndex: 0,
      counts: [1, 7, 0],
      notes: [0, 2],
    });
  });
});

describe('page note counts (#184)', () => {
  it('lists every page, null for a book without notes', () => {
    expect(pageNoteCounts({ pages: [{ notes: [1, 2] }, {}, { notes: [1] }] })).toEqual([2, 0, 1]);
    expect(pageNoteCounts({ pages: [{}, {}] })).toBeNull();
  });
});

describe('position counts for a book with counted sections (#190, security S4)', () => {
  // test/helpers/repeat.ts `sectionsDocValue`: N = 7, 7, 3, 4, 5 (hidden), 2.
  const sections = buildRepeatTable(sectionsDoc());
  const PAGES_S = 2;

  it('decodes counts for verses and sections alike, unchanged format', () => {
    const value = { v: 2, pageIndex: 1, counts: [7, 3, 0, 4, 5, 2] };
    expect(decodeGroupPosition(value, PAGES_S, sections)).toEqual({
      pageIndex: 1,
      counts: [7, 3, 0, 4, 5, 2],
      notes: null,
    });
    expect(encodePosition(1, [7, 3, 0, 4, 5, 2])).toEqual(value);
  });

  it.each<[string, number[]]>([
    ['one count short', [0, 0, 0, 0, 0]],
    ['one count long', [0, 0, 0, 0, 0, 0, 0]],
    ['a section count above its repeat', [8, 0, 0, 0, 0, 0]],
    ['a hidden section count above its repeat', [0, 0, 0, 0, 6, 0]],
  ])('follows the page but ignores counts with %s', (_name, counts) => {
    expect(decodeGroupPosition({ v: 2, pageIndex: 1, counts }, PAGES_S, sections)).toEqual({
      pageIndex: 1,
      counts: null,
      notes: null,
    });
  });

  it('keeps the largest v2 and v3 sizes at 1315 and 1375 bytes', () => {
    const counts = Array.from({ length: MAX_POSITION_COUNTS }, () => 1000);
    const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
    expect(size(encodePosition(4999, counts))).toBe(1315);
    const notes = Array.from({ length: MAX_POSITION_NOTES }, (_, i) => i);
    expect(size(encodePosition(4999, counts, notes))).toBe(1375);
  });
});
