import type { RepeatTable } from '../content/repeat.js';

/**
 * The repeat counts of a book (#124): `counts[k]` is the count of the
 * counted verse with ordinal `k` (ADR 0032). Always a fresh, frozen array:
 * never mutated in place, because the sync client keeps the object passed to
 * `updatePosition` as the snapshot and as recovery data (security C5).
 */
export type Counts = readonly number[];

/** Every count at 0; `null` for a book without counted verses. */
export function zeros(table: RepeatTable): Counts | null {
  if (table.verses.length === 0) return null;
  return Object.freeze(table.verses.map(() => 0));
}

function withCount(counts: Counts, k: number, value: number): Counts {
  const next = counts.slice();
  next[k] = value;
  return Object.freeze(next);
}

/**
 * One tap on verse `k`: +1, stopping at `N` (Gate 1 Q2: no wrap). At `N`, or
 * for an unknown verse, the same array comes back (no change).
 */
export function tap(counts: Counts, k: number, table: RepeatTable): Counts {
  const verse = table.verses[k];
  if (verse === undefined || k >= counts.length) return counts;
  const current = counts[k]!;
  if (current >= verse.total) return counts;
  return withCount(counts, k, Math.max(0, current) + 1);
}

/** Verse `k` back to 0. At 0, or for an unknown verse, the same array. */
export function reset(counts: Counts, k: number): Counts {
  if (k < 0 || k >= counts.length || counts[k] === 0) return counts;
  return withCount(counts, k, 0);
}

/** Same values in the same order (`null` equals only `null`). */
export function sameCounts(a: Counts | null, b: Counts | null): boolean {
  if (a === b) return true;
  if (a === null || b === null || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Counts that fit the table: right length and each `0 <= c <= N`. */
export function fitsTable(counts: Counts, table: RepeatTable): boolean {
  if (counts.length !== table.verses.length) return false;
  for (let k = 0; k < counts.length; k++) {
    const c = counts[k]!;
    if (!Number.isInteger(c) || c < 0 || c > table.verses[k]!.total) return false;
  }
  return true;
}
