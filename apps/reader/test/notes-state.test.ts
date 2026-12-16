import { describe, expect, it } from 'vitest';
import {
  forGroup,
  forScreenPage,
  initialNotesState,
  memberIsLocal,
  memberShows,
  memberToggle,
  withLeaderState,
  withNote,
} from '../src/notes/state.js';

// The member override rule (#184 ADR 0038 E1, design F3-F6).

const at = (pageIndex: number, open: number[]) => ({ pageIndex, open });
const shows = (state: ReturnType<typeof initialNotesState>, n = 4) =>
  Array.from({ length: n }, (_, i) => memberShows(state, i));

describe('notes state: leader states', () => {
  it('applies a first state silently (late join)', () => {
    const state = withLeaderState(initialNotesState('g', 0), at(0, [1]));
    expect(shows(state)).toEqual([false, true, false, false]);
    expect(state.changes.items).toEqual([]);
  });

  it('reports the notes a same-page state changed', () => {
    let state = withLeaderState(initialNotesState('g', 0), at(0, [1]));
    state = withLeaderState(state, at(0, [0, 3]));
    expect(state.changes.items).toEqual([
      { index: 0, open: true },
      { index: 1, open: false },
      { index: 3, open: true },
    ]);
    expect(state.changes.id).toBe(1);
  });

  it('returns the same state for an identical leader state', () => {
    const state = withLeaderState(initialNotesState('g', 0), at(0, [1]));
    expect(withLeaderState(state, at(0, [1]))).toBe(state);
  });

  it('replaces silently on another page (a page move)', () => {
    let state = withLeaderState(initialNotesState('g', 0), at(0, [1]));
    state = withLeaderState(state, at(1, []));
    expect(state.changes.items).toEqual([]);
    expect(state.leader).toEqual(at(1, []));
  });

  it('reports nothing for changes on a page not on screen', () => {
    let state = withLeaderState(initialNotesState('g', 2), at(0, []));
    state = withLeaderState(state, at(0, [1]));
    expect(state.changes.items).toEqual([]);
    expect(shows(state)).toEqual([false, false, false, false]);
  });
});

describe('notes state: member overrides', () => {
  it('keeps an override through a change of another note, clears it on that note', () => {
    let state = withLeaderState(initialNotesState('g', 0), at(0, [0, 1]));
    state = memberToggle(state, 0, 'toggle'); // member closes note 0
    expect(memberShows(state, 0)).toBe(false);
    expect(memberIsLocal(state, 0)).toBe(true);
    state = withLeaderState(state, at(0, [0, 1, 2])); // leader opens note 2
    expect(memberShows(state, 0)).toBe(false);
    expect(memberIsLocal(state, 0)).toBe(true);
    state = withLeaderState(state, at(0, [1, 2])); // leader closes note 0
    expect(memberShows(state, 0)).toBe(false);
    expect(memberIsLocal(state, 0)).toBe(false);
    expect(state.local.has(0)).toBe(false);
  });

  it('the leader forces the state of the note it changed', () => {
    let state = withLeaderState(initialNotesState('g', 0), at(0, []));
    state = memberToggle(state, 1, 'toggle'); // opened locally
    state = withLeaderState(state, at(0, [1])); // the leader opens it too
    expect(memberShows(state, 1)).toBe(true);
    state = withLeaderState(state, at(0, [])); // and closes it
    expect(memberShows(state, 1)).toBe(false);
  });

  it('an override equal to the leader state is not "local"', () => {
    let state = withLeaderState(initialNotesState('g', 0), at(0, [1]));
    state = memberToggle(state, 1, 'toggle');
    state = memberToggle(state, 1, 'toggle');
    expect(memberShows(state, 1)).toBe(true);
    expect(memberIsLocal(state, 1)).toBe(false);
  });

  it('open never closes', () => {
    let state = withLeaderState(initialNotesState('g', 0), at(0, [1]));
    state = memberToggle(state, 1, 'open');
    expect(memberShows(state, 1)).toBe(true);
  });

  it('a page change clears every override and starts collapsed', () => {
    let state = withLeaderState(initialNotesState('g', 0), at(0, []));
    state = memberToggle(state, 2, 'toggle');
    state = forScreenPage(state, 1);
    state = forScreenPage(state, 0);
    expect(state.local.size).toBe(0);
    expect(memberShows(state, 2)).toBe(false);
  });

  it('a reconnect diff keeps untouched overrides and clears changed ones (design D3)', () => {
    let state = withLeaderState(initialNotesState('g', 0), at(0, []));
    state = memberToggle(state, 0, 'toggle'); // note 0 open locally
    state = memberToggle(state, 1, 'toggle'); // note 1 open locally
    // Away; the leader opened 1 and 3 meanwhile: one new state on return.
    state = withLeaderState(state, at(0, [1, 3]));
    expect(memberIsLocal(state, 0)).toBe(true);
    expect(state.local.has(1)).toBe(false);
    expect(shows(state)).toEqual([true, true, false, true]);
  });

  it('a group change resets everything (N12)', () => {
    let state = withLeaderState(initialNotesState('g', 0), at(0, [1]));
    state = memberToggle(state, 0, 'toggle');
    state = forGroup(state, 'other');
    expect(state.leader).toBeNull();
    expect(state.local.size).toBe(0);
    expect(forGroup(state, 'other')).toBe(state);
  });
});

describe('withNote', () => {
  it('adds and removes keeping the order', () => {
    expect(withNote([3, 1], 2, true)).toEqual([1, 2, 3]);
    expect(withNote([1, 2], 1, false)).toEqual([2]);
    expect(withNote([1], 1, true)).toEqual([1]);
  });
});
