import { useMemo, useState } from 'react';
import { type ContentDocument, hasV2Features } from '../content/schema.js';
import type { Flag } from '../content/schema-v2.js';
import type { FlagStore } from './flag-store.js';

export interface Flags {
  /** The book's flags, in the file's order (none for a v1 book). */
  declared: readonly Flag[];
  /** The flags turned on: blocks with `when` set to one of them are shown. */
  on: ReadonlySet<string>;
  toggle(id: string): void;
  /** Turns one flag on or off (the all-hidden notice's "Show" action). */
  set(id: string, on: boolean): void;
  hideAll(): void;
  /** False when choices can't be kept on this device (no storage, or a write failed). */
  persistent: boolean;
}

const NO_FLAGS: readonly Flag[] = [];

/** The flags a document declares. */
export function declaredFlags(doc: ContentDocument): readonly Flag[] {
  return hasV2Features(doc) ? (doc.flags ?? NO_FLAGS) : NO_FLAGS;
}

interface State {
  /** Which book `on` belongs to: content ID plus the declared IDs. */
  key: string;
  on: ReadonlySet<string>;
  saveFailed: boolean;
}

/**
 * The reader's flag choices for one book (ADR 0027, #123 AC14-AC16). Starts
 * from the store, keeping only IDs the book declares; every change is saved
 * at once. Nothing here goes to the sync layer (AC19). `store` `null`: no
 * storage at all, choices are kept in memory.
 */
export function useFlags(doc: ContentDocument, store: FlagStore | null): Flags {
  const declared = declaredFlags(doc);
  const ids = useMemo(() => declared.map((flag) => flag.id), [declared]);
  const key = `${doc.contentId}\n${ids.join(',')}`;

  const load = (): State => ({
    key,
    on: new Set(ids.length > 0 && store ? store.read(doc.contentId, ids) : []),
    saveFailed: false,
  });
  const [state, setState] = useState<State>(load);
  // Another book (or another flag list): start again from its stored choices.
  let current = state;
  if (state.key !== key) {
    current = load();
    setState(current);
  }

  // Saved at once, from a user action (never inside a state updater).
  const apply = (change: (on: ReadonlySet<string>) => ReadonlySet<string>) => {
    const next = change(current.on);
    // Keep the book's order and only declared IDs.
    const list = ids.filter((id) => next.has(id));
    const saved = store ? store.write(doc.contentId, list) : false;
    setState({ key, on: new Set(list), saveFailed: !saved });
  };

  const set = (id: string, on: boolean) =>
    apply((previous) => {
      const next = new Set(previous);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const toggle = (id: string) => set(id, !current.on.has(id));
  const hideAll = () => apply(() => new Set());

  return {
    declared,
    on: current.on,
    toggle,
    set,
    hideAll,
    persistent: store !== null && store.persistent && !current.saveFailed,
  };
}
