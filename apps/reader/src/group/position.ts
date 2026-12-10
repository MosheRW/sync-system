import type { JsonObject } from '@mosherw/sync-system-react';
import { isPlainObject } from '../content/parse.js';
import type { RepeatTable } from '../content/repeat.js';

/**
 * The group position the reader sends and accepts (#24 AC29, ADR 0032). It
 * is the reader's contract with other readers; the sync server never reads
 * it. A format change bumps `v`: a reader accepts only versions it knows, so
 * an old member never jumps to a misread page.
 *
 *   v1 `{ "v": 1, "pageIndex": <page> }`                     books without `repeat`
 *   v2 `{ "v": 2, "pageIndex": <page>, "counts": [<int>...] }` books with `repeat`
 *
 * The version is chosen by the book (ADR 0032 B1): a book without counted
 * verses always sends byte-identical v1, a book with counted verses always
 * sends v2. This reader accepts both.
 */
export const POSITION_VERSION = 1;
export const POSITION_VERSION_COUNTS = 2;

/** The most entries a v2 `counts` array may have (the 256 counted-verse cap). */
export const MAX_POSITION_COUNTS = 256;
/** The largest count a v2 entry may hold (the `repeat` maximum). */
export const MAX_POSITION_COUNT = 1000;

/**
 * A fresh object with exactly the keys of its version (security C5): v1 when
 * `counts` is `null` (a book without counted verses), else v2 with a fresh
 * copy of the counts.
 */
export function encodePosition(pageIndex: number, counts: readonly number[] | null): JsonObject {
  if (counts === null) {
    const position: JsonObject = { v: POSITION_VERSION, pageIndex };
    return position;
  }
  const position: JsonObject = {
    v: POSITION_VERSION_COUNTS,
    pageIndex,
    counts: counts.slice(),
  };
  return position;
}

/**
 * The `updatePosition` options for a send to `nextPage` (#185, ADR 0039): a
 * change on the group's current page (repeat counts, later same-page state
 * such as notes) keeps the members' finished flags; a page move (or a first
 * position) resets them. Every leader send passes its options from here.
 */
export function keepFinishedFor(
  nextPage: number,
  groupPage: number | null,
): { readonly keepFinished: boolean } {
  return { keepFinished: groupPage !== null && nextPage === groupPage };
}

/** A decoded position: the page, and the counts if it carried valid ones. */
export interface GroupPosition {
  readonly pageIndex: number;
  /** `null` for a v1 position, or v2 counts that don't fit the book (keep the last good ones). */
  readonly counts: readonly number[] | null;
}

/**
 * Step 1 (structure, ADR 0032, security C2): no property is read before the
 * object's own keys are checked; the `counts` length is checked before any
 * iteration; the result is a fresh frozen array (the wire array is never
 * kept). Returns `null` for anything else: the caller ignores the position
 * as a whole (no move, no prompt, no error).
 */
function readStructure(
  value: unknown,
  pageCount: number,
): { pageIndex: number; counts: readonly number[] | null } | null {
  if (!isPlainObject(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 2 && keys.length !== 3) return null;
  if (!Object.hasOwn(value, 'v') || !Object.hasOwn(value, 'pageIndex')) return null;
  const v = value['v'];
  if (v === POSITION_VERSION) {
    if (keys.length !== 2) return null;
  } else if (v === POSITION_VERSION_COUNTS) {
    if (keys.length !== 3 || !Object.hasOwn(value, 'counts')) return null;
  } else {
    return null;
  }
  const pageIndex = value['pageIndex'];
  if (typeof pageIndex !== 'number' || !Number.isSafeInteger(pageIndex)) return null;
  if (pageIndex < 0 || pageIndex >= pageCount) return null;
  if (v === POSITION_VERSION) return { pageIndex, counts: null };

  const wire = value['counts'];
  if (!Array.isArray(wire)) return null;
  const length = wire.length;
  if (length < 1 || length > MAX_POSITION_COUNTS) return null;
  const counts: number[] = [];
  for (let k = 0; k < length; k++) {
    // A hole reads as `undefined` and fails the integer check.
    const x: unknown = wire[k];
    if (typeof x !== 'number' || !Number.isInteger(x)) return null;
    if (x < 0 || x > MAX_POSITION_COUNT) return null;
    // `-0` passes the checks above; it would render as "-0" (security L1).
    counts.push(x === 0 ? 0 : x);
  }
  return { pageIndex, counts: Object.freeze(counts) };
}

/**
 * The only parser of a group position (security C1). Step 1 as above; step 2
 * (security C3) checks the counts against the loaded book: the right length
 * and every `counts[k] <= N(k)`. If they don't fit, the page is still
 * followed and the counts are `null` (never partly applied). A book without
 * counted verses ignores counts from any v2 position.
 */
export function decodeGroupPosition(
  value: unknown,
  pageCount: number,
  table: RepeatTable,
): GroupPosition | null {
  const read = readStructure(value, pageCount);
  if (read === null) return null;
  const { pageIndex, counts } = read;
  if (counts === null || counts.length !== table.verses.length) return { pageIndex, counts: null };
  for (let k = 0; k < counts.length; k++) {
    if (counts[k]! > table.verses[k]!.total) return { pageIndex, counts: null };
  }
  return { pageIndex, counts };
}

/**
 * The page of a group position (v1 or v2), or `null` to ignore it: step 1 of
 * the same decoder, so a v2 position with a malformed `counts` never moves
 * the page (security C1).
 */
export function decodePosition(value: unknown, pageCount: number): number | null {
  return readStructure(value, pageCount)?.pageIndex ?? null;
}
