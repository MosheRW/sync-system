import type { JsonObject } from '@mosherw/sync-system-react';
import { isPlainObject } from '../content/parse.js';
import type { RepeatTable } from '../content/repeat.js';

/**
 * The group position the reader sends and accepts (#24 AC29, ADR 0032). It
 * is the reader's contract with other readers; the sync server never reads
 * it. A format change bumps `v`: a reader accepts only versions it knows, so
 * an old member never jumps to a misread page.
 *
 *   v1 `{ "v": 1, "pageIndex": <page> }`                     no `repeat`, no notes
 *   v2 `{ "v": 2, "pageIndex": <page>, "counts": [<int>...] }` `repeat`, no notes
 *   v3 `{ "v": 3, "pageIndex": <page>, "counts"?: [...], "notes": [<int>...] }`
 *      books with page notes (#184, ADR 0038 D1); `counts` when the book
 *      also has `repeat`
 *
 * The version is chosen by the book (ADR 0032 B1, ADR 0038 D1): a book
 * without counted items or notes always sends byte-identical v1, a book
 * with counted items and no notes always sends v2, a book with notes
 * always sends v3. This reader accepts all three. `counts[k]` is the count
 * of counted item `k`: a top-level verse with `repeat` or a counted section
 * (#190, ADR 0040 C1), in file order, hidden ones included; the format and
 * the decoder are the same for both kinds (security S4).
 */
export const POSITION_VERSION = 1;
export const POSITION_VERSION_COUNTS = 2;
export const POSITION_VERSION_NOTES = 3;

/** The most entries a v2 `counts` array may have (the 256 counted-item cap). */
export const MAX_POSITION_COUNTS = 256;
/** The largest count a v2 entry may hold (the `repeat` maximum). */
export const MAX_POSITION_COUNT = 1000;
/** The most open notes a v3 `notes` may list (the 20-notes-per-page cap). */
export const MAX_POSITION_NOTES = 20;

/**
 * A fresh object with exactly the keys of its version (security C5, N3):
 * with `notes === null` (a book without notes) v1 when `counts` is `null`
 * (no counted verses), else v2 with a fresh copy of the counts; with notes,
 * v3 with a fresh sorted copy of the open note indexes, key order `v`,
 * `pageIndex`, `counts` (when counted), `notes`.
 */
export function encodePosition(
  pageIndex: number,
  counts: readonly number[] | null,
  notes: readonly number[] | null = null,
): JsonObject {
  if (notes !== null) {
    const open = [...new Set(notes)].sort((a, b) => a - b);
    const position: JsonObject =
      counts === null
        ? { v: POSITION_VERSION_NOTES, pageIndex, notes: open }
        : { v: POSITION_VERSION_NOTES, pageIndex, counts: counts.slice(), notes: open };
    return position;
  }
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

/** A decoded position: the page, and the counts and open notes if it carried valid ones. */
export interface GroupPosition {
  readonly pageIndex: number;
  /** `null` for a v1 position, or v2 counts that don't fit the book (keep the last good ones). */
  readonly counts: readonly number[] | null;
  /**
   * The open note indexes of `pageIndex` (v3, ADR 0038 D1), sorted; `null`
   * for a v1/v2 position or notes that don't fit the book (keep the last
   * good state).
   */
  readonly notes: readonly number[] | null;
}

interface Structure {
  pageIndex: number;
  counts: readonly number[] | null;
  notes: readonly number[] | null;
}

/**
 * Step 1 (structure, ADR 0032, security C2): no property is read before the
 * object's own keys are checked; the `counts` length is checked before any
 * iteration; the result is a fresh frozen array (the wire array is never
 * kept). Returns `null` for anything else: the caller ignores the position
 * as a whole (no move, no prompt, no error).
 */
function readStructure(value: unknown, pageCount: number): Structure | null {
  if (!isPlainObject(value)) return null;
  const keys = Object.keys(value);
  // The key count first (security N1), then each own key by name.
  if (keys.length < 2 || keys.length > 4) return null;
  if (!Object.hasOwn(value, 'v') || !Object.hasOwn(value, 'pageIndex')) return null;
  const v = value['v'];
  const hasCounts = Object.hasOwn(value, 'counts');
  if (v === POSITION_VERSION) {
    if (keys.length !== 2) return null;
  } else if (v === POSITION_VERSION_COUNTS) {
    if (keys.length !== 3 || !hasCounts) return null;
  } else if (v === POSITION_VERSION_NOTES) {
    if (!Object.hasOwn(value, 'notes')) return null;
    if (keys.length !== (hasCounts ? 4 : 3)) return null;
  } else {
    return null;
  }
  const pageIndex = value['pageIndex'];
  if (typeof pageIndex !== 'number' || !Number.isSafeInteger(pageIndex)) return null;
  if (pageIndex < 0 || pageIndex >= pageCount) return null;
  if (v === POSITION_VERSION) return { pageIndex, counts: null, notes: null };

  const counts = hasCounts ? readCounts(value['counts']) : null;
  if (hasCounts && counts === null) return null;
  if (v === POSITION_VERSION_COUNTS) return { pageIndex, counts, notes: null };
  const notes = readNotes(value['notes']);
  if (notes === null) return null;
  return { pageIndex, counts, notes };
}

/**
 * A v3 `notes` (security N1): a real array, 0-20 entries checked before any
 * iteration, each a safe integer 0-19 (`-0` read as 0), strictly increasing
 * (no duplicate, no hole). A fresh frozen copy; `null` for anything else.
 */
function readNotes(wire: unknown): readonly number[] | null {
  if (!Array.isArray(wire)) return null;
  const length = wire.length;
  if (length > MAX_POSITION_NOTES) return null;
  const notes: number[] = [];
  for (let i = 0; i < length; i++) {
    // A hole reads as `undefined` and fails the integer check.
    const x: unknown = wire[i];
    if (typeof x !== 'number' || !Number.isSafeInteger(x)) return null;
    if (x < 0 || x >= MAX_POSITION_NOTES) return null;
    const index = x === 0 ? 0 : x;
    if (i > 0 && index <= notes[i - 1]!) return null;
    notes.push(index);
  }
  return Object.freeze(notes);
}

/** A `counts` array (ADR 0032, security C2); `null` for anything else. */
function readCounts(wire: unknown): readonly number[] | null {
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
  return Object.freeze(counts);
}

/**
 * The only parser of a group position (security C1). Step 1 as above; step 2
 * (security C3, N2) checks against the loaded book: the counts must have the
 * right length and every `counts[k] <= N(k)`; the open notes must all be
 * below `noteCounts[pageIndex]`, the note count of that page in this book
 * (0 for a page without notes, or `noteCounts === null` for a book without
 * notes; `[]` always fits). Whatever doesn't fit is `null` (never partly
 * applied); the page is still followed.
 */
export function decodeGroupPosition(
  value: unknown,
  pageCount: number,
  table: RepeatTable,
  noteCounts: readonly number[] | null = null,
): GroupPosition | null {
  const read = readStructure(value, pageCount);
  if (read === null) return null;
  const { pageIndex } = read;
  return { pageIndex, counts: fitCounts(read.counts, table), notes: fitNotes(read, noteCounts) };
}

function fitCounts(counts: readonly number[] | null, table: RepeatTable): readonly number[] | null {
  if (counts === null || counts.length !== table.items.length) return null;
  for (let k = 0; k < counts.length; k++) {
    if (counts[k]! > table.items[k]!.total) return null;
  }
  return counts;
}

function fitNotes(read: Structure, noteCounts: readonly number[] | null): readonly number[] | null {
  const { notes, pageIndex } = read;
  if (notes === null) return null;
  // `pageIndex` is already validated against the book's page count.
  const available = noteCounts?.[pageIndex] ?? 0;
  for (const index of notes) if (index >= available) return null;
  return notes;
}

/**
 * The page of a group position (v1, v2 or v3), or `null` to ignore it: step
 * 1 of the same decoder, so a position with a malformed `counts` or `notes`
 * never moves the page (security C1, N1).
 */
export function decodePosition(value: unknown, pageCount: number): number | null {
  return readStructure(value, pageCount)?.pageIndex ?? null;
}
