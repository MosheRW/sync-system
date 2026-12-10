import { CONTENT_LIMITS, CONTENT_LIMITS_V2 } from './limits.js';
import { type ContentDocument, hasV2Features } from './schema.js';

/**
 * The counted items of a document (#124 ADR 0032, #190 ADR 0040 C1): every
 * top-level verse block with `repeat`, in document order (pages in order,
 * blocks in order) over the whole validated file, whatever a flag hides on
 * this device. An item's ordinal is its index in the group position's
 * `counts` array.
 */
export interface CountedItem {
  /** Index in `counts` (0-based). */
  readonly ordinal: number;
  readonly kind: 'verse';
  readonly pageIndex: number;
  /** The top-level block index. */
  readonly blockIndex: number;
  /** `N`: the item's `repeat` (2-1000). */
  readonly total: number;
  /** 1-based order among the page's verse blocks in the file ("verse n"). */
  readonly number: number;
  /** The item's own label, if it has one. */
  readonly label: string | undefined;
}

export interface RepeatTable {
  /** In ordinal order; empty for a book without counted items. */
  readonly items: readonly CountedItem[];
  /** The ordinal of the counted item at this page and top-level block, if any. */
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
  items: Object.freeze([]),
  ordinalOf: () => undefined,
});

/**
 * Builds the table once per loaded document. Pure; O(blocks). Lookups use a
 * numeric `Map` built from validated indices: no wire value is ever a key.
 */
export function buildRepeatTable(doc: ContentDocument): RepeatTable {
  if (!hasV2Features(doc)) return EMPTY;
  const items: CountedItem[] = [];
  const ordinals = new Map<number, number>();
  for (let p = 0; p < doc.pages.length; p++) {
    const blocks = doc.pages[p]!.blocks;
    let verseNumber = 0;
    for (let b = 0; b < blocks.length; b++) {
      const block = blocks[b]!;
      if (block.type !== 'verse') continue;
      verseNumber++;
      if (block.repeat === undefined) continue;
      const ordinal = items.length;
      items.push(
        Object.freeze({
          ordinal,
          kind: 'verse' as const,
          pageIndex: p,
          blockIndex: b,
          total: block.repeat,
          number: verseNumber,
          label: block.label,
        }),
      );
      ordinals.set(keyOf(p, b), ordinal);
    }
  }
  if (items.length === 0) return EMPTY;
  Object.freeze(items);
  return Object.freeze({
    items,
    ordinalOf(pageIndex: number, blockIndex: number): number | undefined {
      if (blockIndex < 0 || blockIndex >= REPEAT_KEY_STRIDE) return undefined;
      return ordinals.get(keyOf(pageIndex, blockIndex));
    },
  });
}
