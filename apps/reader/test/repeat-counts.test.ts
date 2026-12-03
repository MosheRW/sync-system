import { describe, expect, it } from 'vitest';
import { buildRepeatTable } from '../src/content/repeat.js';
import { fitsTable, reset, sameCounts, tap, zeros } from '../src/repeat/counts.js';
import { countedDoc, parsedDoc } from './helpers/repeat.js';
import { validDoc } from './helpers/content.js';

const table = buildRepeatTable(countedDoc());

describe('repeat counts (#124 AC4, AC16)', () => {
  it('starts at zero for every counted verse, null for a book without any', () => {
    expect(zeros(table)).toEqual([0, 0, 0]);
    expect(Object.isFrozen(zeros(table))).toBe(true);
    expect(zeros(buildRepeatTable(parsedDoc(validDoc())))).toBeNull();
  });

  it('raises one verse by one, in a fresh frozen array', () => {
    const start = zeros(table)!;
    const next = tap(start, 0, table);
    expect(next).toEqual([1, 0, 0]);
    expect(next).not.toBe(start);
    expect(start).toEqual([0, 0, 0]);
    expect(Object.isFrozen(next)).toBe(true);
  });

  it('stops at N and never wraps (Q2)', () => {
    let counts = zeros(table)!;
    for (let i = 0; i < 10; i++) counts = tap(counts, 2, table);
    expect(counts).toEqual([0, 0, 2]);
    const done = counts;
    expect(tap(done, 2, table)).toBe(done);
  });

  it('ignores an unknown verse', () => {
    const counts = zeros(table)!;
    expect(tap(counts, 3, table)).toBe(counts);
    expect(tap(counts, -1, table)).toBe(counts);
    expect(reset(counts, 9)).toBe(counts);
  });

  it('resets one verse to zero', () => {
    const counts = tap(tap(tap(zeros(table)!, 0, table), 0, table), 2, table);
    expect(reset(counts, 0)).toEqual([0, 0, 1]);
    const cleared = reset(counts, 1);
    expect(cleared).toBe(counts);
  });

  it('compares counts by value', () => {
    expect(sameCounts([1, 2], [1, 2])).toBe(true);
    expect(sameCounts([1, 2], [2, 1])).toBe(false);
    expect(sameCounts([1], [1, 0])).toBe(false);
    expect(sameCounts(null, null)).toBe(true);
    expect(sameCounts(null, [0])).toBe(false);
    expect(sameCounts([0], null)).toBe(false);
  });

  it('checks counts against the book', () => {
    expect(fitsTable([3, 7, 2], table)).toBe(true);
    expect(fitsTable([4, 0, 0], table)).toBe(false);
    expect(fitsTable([0, 0], table)).toBe(false);
    expect(fitsTable([0, -1, 0], table)).toBe(false);
    expect(fitsTable([0, 0.5, 0], table)).toBe(false);
  });
});
