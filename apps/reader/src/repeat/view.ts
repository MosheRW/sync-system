import type { RepeatTable } from '../content/repeat.js';
import type { Counts } from './counts.js';

/** The badge data for one block from a table and counts (`null`: no badge). */
export function countInfo(
  table: RepeatTable,
  counts: Counts | null,
  pageIndex: number,
  blockIndex: number,
): { count: number; total: number; verseNumber: number } | null {
  if (counts === null) return null;
  const k = table.ordinalOf(pageIndex, blockIndex);
  if (k === undefined) return null;
  const verse = table.verses[k]!;
  const count = counts[k];
  if (count === undefined) return null;
  return { count, total: verse.total, verseNumber: verse.verseNumber };
}

/**
 * What the page needs to draw the repeat counters (#124 architecture 6.2):
 * one object from `ReadingScreen` (solo) or the group code, passed down
 * through `PageView` and `ContentBlock` to `VerseBlock`.
 */
export interface RepeatView {
  /**
   * The verse's count, `N` and its order among the page's verses; `null` for
   * a verse without `repeat` or while the counts are unknown (no badge).
   */
  countFor(
    pageIndex: number,
    blockIndex: number,
  ): { readonly count: number; readonly total: number; readonly verseNumber: number } | null;
  readonly mode: 'interactive' | 'readonly';
  /** The leader has counts not yet handed to a connected client (design 5.1). */
  readonly pending: boolean;
  readonly onCount?: ((pageIndex: number, blockIndex: number) => void) | undefined;
  /** Gets the badge, so focus can go back to it (design 8.3). */
  readonly onReset?:
    ((pageIndex: number, blockIndex: number, badge: HTMLButtonElement | null) => void) | undefined;
}
