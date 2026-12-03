import { useCallback, useState } from 'react';
import type { RepeatTable } from '../content/repeat.js';
import { type Counts, reset as resetCount, tap, zeros } from './counts.js';

export interface RepeatCounts {
  /** `null` for a book without counted verses. */
  readonly counts: Counts | null;
  readonly count: (ordinal: number) => void;
  readonly reset: (ordinal: number) => void;
  /** Replace every count (a group's counts kept after it ends, #124 A2). */
  readonly replace: (counts: Counts | null) => void;
}

/**
 * The reader's own counts (#124 F1, D3): in memory only, 0 on every load
 * (AC5), never stored. They live above the page, so page turns keep them
 * (AC7). A new book starts from 0.
 */
export function useRepeatCounts(table: RepeatTable): RepeatCounts {
  const [state, setState] = useState(() => ({ table, counts: zeros(table) }));
  // Another book: start again from 0 (state derived from props, no effect).
  let current = state;
  if (state.table !== table) {
    current = { table, counts: zeros(table) };
    setState(current);
  }
  const count = useCallback(
    (ordinal: number) =>
      setState((s) =>
        s.counts === null ? s : { table: s.table, counts: tap(s.counts, ordinal, s.table) },
      ),
    [],
  );
  const reset = useCallback(
    (ordinal: number) =>
      setState((s) =>
        s.counts === null ? s : { table: s.table, counts: resetCount(s.counts, ordinal) },
      ),
    [],
  );
  const replace = useCallback(
    (counts: Counts | null) =>
      setState((s) =>
        counts !== null && counts.length === s.table.verses.length ? { table: s.table, counts } : s,
      ),
    [],
  );
  return { counts: current.counts, count, reset, replace };
}
