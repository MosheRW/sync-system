// Group note state (#184 architecture 4.5, ADR 0038 E1). Pure: the hook
// feeds it events and reads what to show. Note indexes only (security N11);
// the state never grows with the number of updates received (N10).

/** A set of open notes on one page. */
export interface PageOpen {
  readonly pageIndex: number;
  /** Sorted, no duplicates. */
  readonly open: readonly number[];
}

/** One note whose leader state changed, for glow and announcement. */
export interface LeaderChange {
  readonly index: number;
  readonly open: boolean;
}

export interface NotesState {
  /** The group this state belongs to (N12); `null` outside a group. */
  readonly groupId: string | null;
  /** The last good leader state of this group, kept across a reconnect. */
  readonly leader: PageOpen | null;
  /** The page on screen. */
  readonly screenPage: number;
  /** A member's local overrides for `screenPage` (F4). */
  readonly local: ReadonlyMap<number, boolean>;
  /**
   * The notes the last leader state changed on the screen page (`id`
   * increases per event; empty for a first state or another page).
   */
  readonly changes: { readonly id: number; readonly items: readonly LeaderChange[] };
}

const NO_LOCAL: ReadonlyMap<number, boolean> = new Map();
const NO_ITEMS: readonly LeaderChange[] = Object.freeze([]);
const NO_CHANGES = Object.freeze({ id: 0, items: NO_ITEMS });

export function initialNotesState(groupId: string | null, screenPage: number): NotesState {
  return { groupId, leader: null, screenPage, local: NO_LOCAL, changes: NO_CHANGES };
}

export function sameOpen(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** A sorted copy with `index` added or removed. */
export function withNote(open: readonly number[], index: number, on: boolean): number[] {
  const set = new Set(open);
  if (on) set.add(index);
  else set.delete(index);
  return [...set].sort((a, b) => a - b);
}

/** A group change (or leaving): everything resets (N12). */
export function forGroup(state: NotesState, groupId: string | null): NotesState {
  return state.groupId === groupId ? state : initialNotesState(groupId, state.screenPage);
}

/** A page change on screen clears every override (design F5). */
export function forScreenPage(state: NotesState, screenPage: number): NotesState {
  if (state.screenPage === screenPage) return state;
  return { ...state, screenPage, local: NO_LOCAL };
}

/**
 * A decoded leader state that fits the book (ADR 0038 E1). Same page as the
 * previous leader state: every note whose membership changed loses its
 * override and is reported (when that page is on screen). A different page
 * or no previous state replaces it silently (late join, reconnect to a new
 * page). Returns the same object when nothing changed.
 */
export function withLeaderState(state: NotesState, next: PageOpen): NotesState {
  const before = state.leader;
  if (before !== null && before.pageIndex === next.pageIndex && sameOpen(before.open, next.open)) {
    return state;
  }
  const leader: PageOpen = { pageIndex: next.pageIndex, open: Object.freeze([...next.open]) };
  if (before === null || before.pageIndex !== next.pageIndex) {
    return { ...state, leader };
  }
  const was = new Set(before.open);
  const now = new Set(next.open);
  const changed: LeaderChange[] = [];
  for (const index of new Set([...was, ...now])) {
    if (was.has(index) !== now.has(index)) changed.push({ index, open: now.has(index) });
  }
  changed.sort((a, b) => a.index - b.index);
  let local = state.local;
  if (state.screenPage === next.pageIndex && local.size > 0) {
    const kept = new Map(local);
    for (const change of changed) kept.delete(change.index);
    local = kept.size === local.size ? local : kept;
  }
  const items = state.screenPage === next.pageIndex ? changed : [];
  return { ...state, leader, local, changes: { id: state.changes.id + 1, items } };
}

/** The leader's state of a note on the screen page (closed for another page). */
export function leaderShows(state: NotesState, index: number): boolean {
  const leader = state.leader;
  return leader !== null && leader.pageIndex === state.screenPage && leader.open.includes(index);
}

/** What a member sees (ADR 0038 E1): the override if any, else the leader's state. */
export function memberShows(state: NotesState, index: number): boolean {
  return state.local.get(index) ?? leaderShows(state, index);
}

/** "Only on your screen": an override that differs from the leader's state. */
export function memberIsLocal(state: NotesState, index: number): boolean {
  const own = state.local.get(index);
  return own !== undefined && own !== leaderShows(state, index);
}

/** A member's own toggle (`open`: a marker or "Show", never closes). */
export function memberToggle(state: NotesState, index: number, to: 'toggle' | 'open'): NotesState {
  const shown = memberShows(state, index);
  const next = to === 'open' ? true : !shown;
  if (next === shown && state.local.has(index)) return state;
  const local = new Map(state.local);
  local.set(index, next);
  return { ...state, local };
}
