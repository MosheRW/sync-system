import { useCallback, useMemo, useState } from 'react';
import type { NotesView } from './view.js';

/**
 * The solo reader's notes (#184 architecture 4.4): the open notes of the
 * page on screen, in memory only. A page change resets every note to
 * collapsed (design F5): the set is tagged with its page and emptied as soon
 * as the page on screen changes.
 */
export function useSoloNotes(pageIndex: number): NotesView {
  const [state, setState] = useState<{ page: number; open: ReadonlySet<number> }>({
    page: pageIndex,
    open: new Set(),
  });
  let current: ReadonlySet<number> | null = state.open;
  if (state.page !== pageIndex) {
    // A page change, even back to an earlier page, starts collapsed.
    current = null;
    setState({ page: pageIndex, open: new Set() });
  }

  const change = useCallback((page: number, note: number, to: 'toggle' | 'open') => {
    setState((prev) => {
      const open = new Set(prev.page === page ? prev.open : []);
      if (to === 'open' || !open.has(note)) open.add(note);
      else open.delete(note);
      return { page, open };
    });
  }, []);

  return useMemo(
    (): NotesView => ({
      isOpen: (page, note) => page === pageIndex && current !== null && current.has(note),
      isLocal: () => false,
      glowing: () => false,
      toggle: (page, note) => change(page, note, 'toggle'),
      open: (page, note) => change(page, note, 'open'),
      role: 'solo',
      previewing: false,
    }),
    [pageIndex, current, change],
  );
}
