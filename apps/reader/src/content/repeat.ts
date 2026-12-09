import { CONTENT_LIMITS, CONTENT_LIMITS_V2 } from './limits.js';
import { type ContentDocument, hasV2Features } from './schema.js';

/**
 * The counted verses of a document (#124, ADR 0032): every verse block with
 * `repeat`, in document order (pages in order, blocks in order) over the
 * whole validated file, whatever a flag hides on this device. A verse's
 * ordinal is its index in the group position's `counts` array.
 */
export interface CountedVerse {
  /** Index in `counts` (0-based). */
  readonly ordinal: number;
  readonly pageIndex: number;
  readonly blockIndex: number;
  /** `N`: the verse's `repeat` (2-1000). */
  readonly total: number;
  /** 1-based order among the page's verse blocks in the file ("verse n"). */
  readonly verseNumber: number;
  /** The verse's own label, if it has one. */
  readonly label: string | undefined;
}

export interface RepeatTable {
  /** In ordinal order; empty for a book without `repeat`. */
  readonly verses: readonly CountedVerse[];
  /** The ordinal of the counted verse at this page and block, if any. */
  ordinalOf(pageIndex: number, blockIndex: number): number | undefined;
}

/**
 * The lookup key stride (security L4): larger than any block index the
 * schemas allow, so `pageIndex * stride + blockIndex` is unique per block.
 */
export const REPEAT_KEY_STRIDE = Math.max(
  CONTENT_LIMITS.blocksPerPage,
  CONTENT_LIMITS_V2.blocksPerPage,
);

function keyOf(pageIndex: number, blockIndex: number): number {
  return pageIndex * REPEAT_KEY_STRIDE + blockIndex;
}

const EMPTY: RepeatTable = Object.freeze({
  verses: Object.freeze([]),
  ordinalOf: () => undefined,
});

/**
 * Builds the table once per loaded document. Pure; O(blocks). Lookups use a
 * numeric `Map` built from validated indices: no wire value is ever a key.
 */
export function buildRepeatTable(doc: ContentDocument): RepeatTable {
  if (!hasV2Features(doc)) return EMPTY;
  const verses: CountedVerse[] = [];
  const ordinals = new Map<number, number>();
  for (let p = 0; p < doc.pages.length; p++) {
    const blocks = doc.pages[p]!.blocks;
    let verseNumber = 0;
    for (let b = 0; b < blocks.length; b++) {
      const block = blocks[b]!;
      if (block.type !== 'verse') continue;
      verseNumber++;
      if (block.repeat === undefined) continue;
      const ordinal = verses.length;
      verses.push(
        Object.freeze({
          ordinal,
          pageIndex: p,
          blockIndex: b,
          total: block.repeat,
          verseNumber,
          label: block.label,
        }),
      );
      ordinals.set(keyOf(p, b), ordinal);
    }
  }
  if (verses.length === 0) return EMPTY;
  Object.freeze(verses);
  return Object.freeze({
    verses,
    ordinalOf(pageIndex: number, blockIndex: number): number | undefined {
      if (blockIndex < 0 || blockIndex >= REPEAT_KEY_STRIDE) return undefined;
      return ordinals.get(keyOf(pageIndex, blockIndex));
    },
  });
}
