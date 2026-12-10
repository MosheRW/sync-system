import type { CountedItem, RepeatTable } from '../content/repeat.js';
import type { Counts } from './counts.js';

/** The badge data for one block from a table and counts (`null`: no badge). */
export function countInfo(
  table: RepeatTable,
  counts: Counts | null,
  pageIndex: number,
  blockIndex: number,
): CountInfo | null {
  if (counts === null) return null;
  const k = table.ordinalOf(pageIndex, blockIndex);
  if (k === undefined) return null;
  const item = table.items[k]!;
  const count = counts[k];
  if (count === undefined) return null;
  return { count, total: item.total, item };
}

/** One badge: the count, `N` and the counted item (for its name). */
export interface CountInfo {
  readonly count: number;
  readonly total: number;
  readonly item: CountedItem;
}

/**
 * What the page needs to draw the repeat counters (#124 architecture 6.2):
 * one object from `ReadingScreen` (solo) or the group code, passed down
 * through `PageView` and `ContentBlock` to `VerseBlock`.
 */
export interface RepeatView {
  /**
   * The item's count, `N` and the item itself; `null` for a block that isn't
   * counted or while the counts are unknown (no badge).
   */
  countFor(pageIndex: number, blockIndex: number): CountInfo | null;
  /**
   * The counted item at this page and top-level block, known before the
   * counts are (a section's group name, #190); `undefined` if none.
   */
  itemAt(pageIndex: number, blockIndex: number): CountedItem | undefined;
  readonly mode: 'interactive' | 'readonly';
  /** The leader has counts not yet handed to a connected client (design 5.1). */
  readonly pending: boolean;
  readonly onCount?: ((pageIndex: number, blockIndex: number) => void) | undefined;
  /** Gets the badge, so focus can go back to it (design 8.3). */
  readonly onReset?:
    ((pageIndex: number, blockIndex: number, badge: HTMLButtonElement | null) => void) | undefined;
}

/** The counted item at a page and top-level block, from the table. */
export function itemAt(
  table: RepeatTable,
  pageIndex: number,
  blockIndex: number,
): CountedItem | undefined {
  const k = table.ordinalOf(pageIndex, blockIndex);
  return k === undefined ? undefined : table.items[k];
}
