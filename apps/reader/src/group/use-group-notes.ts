import type { GroupState, JsonObject, Position } from '@mosherw/sync-system-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type PageNoteTable, buildPageNoteTable } from '../content/notes.js';
import type { RepeatTable } from '../content/repeat.js';
import type { ContentDocument } from '../content/schema.js';
import type { I18n } from '../i18n/index.js';
import { type NoteAnnouncer, createNoteAnnouncer } from '../notes/announce.js';
import {
  type NotesState,
  type PageOpen,
  forGroup,
  forScreenPage,
  initialNotesState,
  memberIsLocal,
  memberShows,
  memberToggle,
  sameOpen,
  withLeaderState,
  withNote,
} from '../notes/state.js';
import type { NotesView } from '../notes/view.js';
import { decodeGroupPosition } from './position.js';
import { sendSamePage } from './same-page.js';

export interface GroupNotesOptions {
  doc: ContentDocument;
  /** Note count per page; `null`: a book without notes (nothing to sync). */
  noteCounts: readonly number[] | null;
  /** For the shared decoder (the counts are not used here). */
  table: RepeatTable;
  group: GroupState | null;
  position: Position;
  /** The leader previews (#25): toggles are local and nothing is sent (design D4). */
  previewing: boolean;
  /** The page on screen (0-based). */
  screenPage: number;
  /** The position of a page with the leader's counts and open notes (the composer). */
  leaderPosition: (page: number) => JsonObject;
  leaderActivity: () => void;
  announce: (text: string) => void;
  i18n: I18n;
  /**
   * The leader opened a note on the member's screen page: the banner may
   * show for it (#184 design 4.4). Returns true when it does, so the
   * banner's own announcement replaces this one (one per event).
   */
  onLeaderOpened?: (pageIndex: number, noteIndex: number) => boolean;
  /** The leader closed a note on the member's screen page (its banner goes). */
  onLeaderClosed?: (pageIndex: number, noteIndex: number) => void;
}

export interface GroupNotes {
  readonly view: NotesView;
  /** The banner's "Show": the page opens, scrolls to and focuses the note. */
  readonly reveal: (pageIndex: number, noteIndex: number) => void;
  /**
   * The leader's open notes for a page, read by every leader send (the
   * composer): `null` for a book without notes (it keeps v1/v2), `[]` for a
   * page other than the leader's own (a page move collapses everything).
   */
  readonly openFor: (page: number) => readonly number[] | null;
}

/** The row glows this long after a leader change (design 4.4). */
export const NOTE_GLOW_MS = 2000;

type Kind = 'solo' | 'leader' | 'member';

/**
 * Note open state with groups (#184 architecture 4.5, ADR 0038 E1).
 *
 * - Solo (also before a group is created): the reader's own set for the
 *   page on screen, reset on every page change; `group.create` sends it.
 * - Leader: its own set (tagged with its page) is the truth. Seeded from the
 *   group's decoded state on becoming leader (create, handoff, take back,
 *   resume), reset to empty when the leader moves to another page, sent at
 *   once with every toggle when it can (a same-page update, `keepFinished`),
 *   else by the reconcile effect, at most once per change of its inputs.
 * - Previewing leader: a separate local set, never sent, dropped on return.
 * - Member, vice and a demoted leader: the leader's last good state with
 *   per-note local overrides (the pure rules in `notes/state.ts`).
 *
 * Leader changes never move a member's focus or scroll (security N8).
 */
export function useGroupNotes(options: GroupNotesOptions): GroupNotes {
  const { doc, noteCounts, table, group, position, previewing, screenPage, i18n } = options;
  const { t, format } = i18n;

  const status = group?.status;
  const groupId =
    group !== null && (status === 'active' || status === 'rejoining' || status === 'waiting')
      ? group.groupId
      : null;
  const roleLeader =
    (status === 'active' || status === 'rejoining') && group !== null && 'role' in group
      ? group.role === 'leader'
      : false;
  const kind: Kind = groupId === null ? 'solo' : roleLeader ? 'leader' : 'member';

  // The group position, decoded once per value (N1, N2).
  const decoded = useMemo(
    () =>
      position.hasPosition
        ? decodeGroupPosition(position.position, doc.pages.length, table, noteCounts)
        : null,
    [position.hasPosition, position.position, doc.pages.length, table, noteCounts],
  );

  // The member-side state, updated in render so no frame shows a stale one.
  const [member, setMember] = useState<NotesState>(() => initialNotesState(groupId, screenPage));
  let state = forScreenPage(forGroup(member, groupId), screenPage);
  if (groupId !== null && decoded !== null && decoded.notes !== null) {
    state = withLeaderState(state, { pageIndex: decoded.pageIndex, open: decoded.notes });
  }
  if (state !== member) setMember(state);

  // The leader's (and solo reader's) own set, tagged with its page.
  const [own, setOwn] = useState<PageOpen>({ pageIndex: screenPage, open: [] });
  const [ownGroup, setOwnGroup] = useState<string | null>(groupId);
  const [ownScreen, setOwnScreen] = useState(screenPage);
  const [seededFor, setSeededFor] = useState<string | null>(null);
  let mine = own;
  let seeded = seededFor;
  if (ownGroup !== groupId) {
    // Joining, leaving or another group: the set does not carry over (N12);
    // a group this reader leads is seeded below from the group's position.
    setOwnGroup(groupId);
    mine = { pageIndex: screenPage, open: [] };
  }
  if (roleLeader && groupId !== null && seededFor !== groupId) {
    // Seeded from the group's state (ADR 0038 E1 "Leader").
    seeded = groupId;
    setSeededFor(groupId);
    const leader = state.leader;
    mine =
      leader !== null
        ? { pageIndex: leader.pageIndex, open: leader.open }
        : { pageIndex: screenPage, open: [] };
  } else if (!roleLeader && seededFor !== null) {
    seeded = null;
    setSeededFor(null);
  }
  if (ownScreen !== screenPage) {
    setOwnScreen(screenPage);
    // Moving to another page collapses everything (design F5); arriving on
    // the page the set belongs to (a resume's jump to the group page) keeps it.
    if (mine.pageIndex !== screenPage) mine = { pageIndex: screenPage, open: [] };
  }
  if (kind === 'member' && mine.open.length > 0) mine = { pageIndex: screenPage, open: [] };
  if (mine !== own) setOwn(mine);
  const ownRef = useRef(mine);
  ownRef.current = mine;

  // The previewing leader's local set (design D4), dropped on return.
  const [preview, setPreview] = useState<PageOpen>({ pageIndex: screenPage, open: [] });
  let previewSet = preview;
  if (!previewing && preview.open.length > 0) previewSet = { pageIndex: screenPage, open: [] };
  if (previewSet.pageIndex !== screenPage) previewSet = { pageIndex: screenPage, open: [] };
  if (previewSet !== preview) setPreview(previewSet);

  const leading = roleLeader && !previewing && seeded === groupId;
  const kindRef = useRef(kind);
  kindRef.current = kind;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const decodedRef = useRef(decoded);
  decodedRef.current = decoded;
  const leadingRef = useRef(leading);
  leadingRef.current = leading;
  const attempted = useRef<{ position: unknown; open: readonly number[] } | null>(null);

  /** One same-page update with the leader's open notes (ADR 0038 F1). */
  const send = useCallback(() => {
    const { position: current, leaderPosition, leaderActivity } = optionsRef.current;
    const groupPage = decodedRef.current?.pageIndex ?? null;
    const page = groupPage ?? ownRef.current.pageIndex;
    attempted.current = { position: current.position, open: ownRef.current.open };
    sendSamePage(current, leaderPosition(page), page, groupPage);
    leaderActivity();
  }, []);

  // Reconcile: offline toggles, or a change the server never stored. Only on
  // its inputs (C8 of #124), never on the open set itself.
  const canUpdate = position.canUpdate;
  const positionValue = position.position;
  useEffect(() => {
    if (!leading || !canUpdate || noteCounts === null) {
      attempted.current = null;
      return;
    }
    const current = decodedRef.current;
    const mineNow = ownRef.current;
    if (current === null || current.pageIndex !== mineNow.pageIndex) return;
    if (current.notes !== null && sameOpen(current.notes, mineNow.open)) return;
    const last = attempted.current;
    if (last !== null && last.position === positionValue && sameOpen(last.open, mineNow.open)) {
      return;
    }
    send();
  }, [leading, canUpdate, positionValue, seeded, noteCounts, send]);

  const changeOwn = useCallback(
    (page: number, index: number, to: 'toggle' | 'open') => {
      const before = ownRef.current;
      const base = before.pageIndex === page ? before.open : [];
      const on = to === 'open' ? true : !base.includes(index);
      const next: PageOpen = { pageIndex: page, open: withNote(base, index, on) };
      if (before.pageIndex === page && sameOpen(before.open, next.open)) return;
      ownRef.current = next;
      setOwn(next);
      // A leader toggle goes out at once when it can; otherwise it waits.
      if (leadingRef.current && optionsRef.current.position.canUpdate) send();
    },
    [send],
  );

  const change = useCallback(
    (page: number, index: number, to: 'toggle' | 'open') => {
      const current = optionsRef.current;
      if (page !== current.screenPage) return;
      const k = kindRef.current;
      if (k === 'member') {
        setMember((prev) => memberToggle(prev, index, to));
      } else if (k === 'leader' && current.previewing) {
        setPreview((prev) => {
          const base = prev.pageIndex === page ? prev.open : [];
          const on = to === 'open' ? true : !base.includes(index);
          return { pageIndex: page, open: withNote(base, index, on) };
        });
      } else {
        changeOwn(page, index, to);
      }
    },
    [changeOwn],
  );

  // Member feedback (design 4.4): glow, polite announcement, the banner.
  const tables = useMemo(() => new Map<number, PageNoteTable | null>(), [doc]);
  const tableFor = useCallback(
    (page: number) => {
      if (!tables.has(page)) {
        const p = doc.pages[page];
        tables.set(page, p === undefined || doc.schemaVersion < 3 ? null : buildPageNoteTable(p));
      }
      return tables.get(page) ?? null;
    },
    [tables, doc],
  );
  const [glow, setGlow] = useState<{ page: number; notes: ReadonlySet<number> }>({
    page: -1,
    notes: new Set(),
  });
  const glowTimers = useRef(new Map<number, () => void>());
  const clearGlow = useCallback(() => {
    for (const stop of glowTimers.current.values()) stop();
    glowTimers.current.clear();
    setGlow((prev) => (prev.notes.size === 0 ? prev : { page: -1, notes: new Set() }));
  }, []);
  const announcer = useRef<NoteAnnouncer | null>(null);
  useEffect(() => {
    const instance = createNoteAnnouncer(
      (run, ms) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      (text) => optionsRef.current.announce(text),
    );
    announcer.current = instance;
    const timers = glowTimers.current;
    return () => {
      instance.cancel();
      announcer.current = null;
      for (const stop of timers.values()) stop();
      timers.clear();
    };
  }, []);

  // Glow and announcements go with the page and the group (N10).
  const watching = kind === 'member' && status === 'active';
  useEffect(() => {
    announcer.current?.cancel();
    clearGlow();
  }, [screenPage, groupId, watching, clearGlow]);

  const changes = state.changes;
  const handled = useRef(changes.id);
  useEffect(() => {
    if (changes.id === handled.current) return;
    handled.current = changes.id;
    if (!watching || changes.items.length === 0) return;
    const page = optionsRef.current.screenPage;
    const pageTable = tableFor(page);
    if (pageTable === null) return;
    for (const item of changes.items) {
      const note = pageTable.byIndex[item.index];
      if (note === undefined) continue;
      // Glow: one timer per note, restarted by a newer change (N10).
      glowTimers.current.get(item.index)?.();
      const timer = setTimeout(() => {
        glowTimers.current.delete(item.index);
        setGlow((prev) => {
          if (!prev.notes.has(item.index)) return prev;
          const notes = new Set(prev.notes);
          notes.delete(item.index);
          return { page: prev.page, notes };
        });
      }, NOTE_GLOW_MS);
      glowTimers.current.set(item.index, () => clearTimeout(timer));
      setGlow((prev) => ({
        page,
        notes: new Set(prev.page === page ? [...prev.notes, item.index] : [item.index]),
      }));
      const { onLeaderOpened, onLeaderClosed } = optionsRef.current;
      if (item.open && onLeaderOpened?.(page, item.index) === true) {
        // The banner speaks for this event.
        announcer.current?.drop(item.index);
        continue;
      }
      if (!item.open) onLeaderClosed?.(page, item.index);
      announcer.current?.push({
        note: item.index,
        text: format(item.open ? t.notesAnnounceOpen : t.notesAnnounceClose, {
          n: note.number,
          title: note.title,
        }),
      });
    }
  }, [changes, watching, tableFor, format, t.notesAnnounceOpen, t.notesAnnounceClose]);

  const [revealRequest, setRevealRequest] = useState<{
    pageIndex: number;
    noteIndex: number;
    id: number;
  } | null>(null);
  const reveal = useCallback((pageIndex: number, noteIndex: number) => {
    setRevealRequest((prev) => ({ pageIndex, noteIndex, id: (prev?.id ?? 0) + 1 }));
  }, []);

  const view = useMemo((): NotesView => {
    const onScreen = (page: number) => page === screenPage;
    if (kind === 'member') {
      return {
        isOpen: (page, index) => onScreen(page) && memberShows(state, index),
        isLocal: (page, index) => onScreen(page) && memberIsLocal(state, index),
        glowing: (page, index) => glow.page === page && glow.notes.has(index),
        toggle: (page, index) => change(page, index, 'toggle'),
        open: (page, index) => change(page, index, 'open'),
        role: 'member',
        previewing: false,
        reveal: revealRequest,
      };
    }
    const set = kind === 'leader' && previewing ? previewSet : mine;
    return {
      isOpen: (page, index) => set.pageIndex === page && set.open.includes(index),
      isLocal: () => false,
      glowing: () => false,
      toggle: (page, index) => change(page, index, 'toggle'),
      open: (page, index) => change(page, index, 'open'),
      role: kind,
      previewing: kind === 'leader' && previewing,
      reveal: revealRequest,
    };
  }, [kind, state, glow, change, previewing, previewSet, mine, screenPage, revealRequest]);

  const openFor = useCallback(
    (page: number): readonly number[] | null => {
      if (noteCounts === null) return null;
      const mineNow = ownRef.current;
      return mineNow.pageIndex === page ? mineNow.open : [];
    },
    [noteCounts],
  );

  return { view, openFor, reveal };
}
