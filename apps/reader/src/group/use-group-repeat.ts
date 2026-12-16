import type { GroupState, JsonObject, Position } from '@mosherw/sync-system-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { countedName } from '../repeat/name.js';
import type { RepeatTable } from '../content/repeat.js';
import type { I18n } from '../i18n/index.js';
import { type RemoteAnnouncer, createRemoteAnnouncer } from '../repeat/announce-throttle.js';
import { type Counts, reset as resetCount, sameCounts, tap, zeros } from '../repeat/counts.js';
import { useRepeatCounts } from '../repeat/use-repeat-counts.js';
import { type RepeatView, countInfo, itemAt } from '../repeat/view.js';
import { decodeGroupPosition } from './position.js';
import { sendSamePage } from './same-page.js';

export interface GroupRepeatOptions {
  table: RepeatTable;
  pageCount: number;
  group: GroupState | null;
  position: Position;
  /** The leader previews (#25): badges are read-only and nothing is sent (A1). */
  previewing: boolean;
  /** The page this reader views (0-based). */
  ownIndex: () => number;
  /**
   * Whether this device shows the top-level block at this page and index
   * (its own flags, #123): a counted item it hides is never announced
   * (#190 security S10).
   */
  isShown: (pageIndex: number, blockIndex: number) => boolean;
  leaderActivity: () => void;
  announce: (text: string) => void;
  i18n: I18n;
  /**
   * The leader position for a page with these counts (#184): adds the
   * leader's open notes in a notes book (v3), so a count never drops them.
   */
  compose: (page: number, counts: readonly number[]) => JsonObject;
}

/** A group reset waiting for its confirmation (D1). */
export interface ResetRequest {
  readonly ordinal: number;
  readonly badge: HTMLButtonElement | null;
}

export interface GroupRepeat {
  readonly view: RepeatView;
  /**
   * The counts every leader send carries (page moves, `group.create`, the
   * preview): `null` for a book without counted verses, so it stays v1.
   */
  readonly counts: () => Counts | null;
  readonly resetRequest: ResetRequest | null;
  readonly confirmReset: () => void;
  readonly cancelReset: () => void;
}

type View = 'solo' | 'leader' | 'member';

/**
 * The repeat counts with groups (#124 architecture 3.5). One local counts
 * state: the reader's own counts when not in a group, the leader's counts
 * (the only truth, Q4) while leading, and a copy of the group's counts while
 * a member, so leaving keeps the last shown counts (A2).
 *
 * - Member, vice and a previewing leader: the last good decoded counts of
 *   the group position, read-only; none (no badge) until valid ones arrive.
 * - Leader: seeded once from the group's counts on becoming leader of a
 *   group (create, handoff, take back, resume), cleared as soon as the role
 *   is not leader (C7). A tap sends when the client can (C6); otherwise it
 *   stays local and is sent by the reconcile effect when it can (Q4).
 * - Reconcile (C8): an effect on the send inputs only (`canUpdate`, the
 *   group position's identity, the seeded group), never on the counts or on
 *   the hook's error state, so it sends at most once per change of them; a
 *   failed send is not retried until they change again.
 */
export function useGroupRepeat(options: GroupRepeatOptions): GroupRepeat {
  const { table, pageCount, group, position, previewing, i18n } = options;
  const { t, format } = i18n;
  const local = useRepeatCounts(table);
  const { replace } = local;

  const status = group?.status;
  const groupId =
    group !== null && (status === 'active' || status === 'rejoining' || status === 'waiting')
      ? group.groupId
      : null;
  const roleLeader =
    (status === 'active' || status === 'rejoining') && group !== null && 'role' in group
      ? group.role === 'leader'
      : false;
  const kind: View = groupId === null ? 'solo' : roleLeader ? 'leader' : 'member';

  // The group position, decoded once per value (C1-C3).
  const decoded = useMemo(
    () => (position.hasPosition ? decodeGroupPosition(position.position, pageCount, table) : null),
    [position.hasPosition, position.position, pageCount, table],
  );

  // The last good counts of this group (AC10): an invalid position keeps them.
  const [lastGood, setLastGood] = useState<{ groupId: string | null; counts: Counts | null }>({
    groupId: null,
    counts: null,
  });
  let good = lastGood;
  if (lastGood.groupId !== groupId) {
    good = { groupId, counts: groupId === null ? null : (decoded?.counts ?? null) };
    setLastGood(good);
  } else if (
    groupId !== null &&
    decoded !== null &&
    decoded.counts !== null &&
    !sameCounts(decoded.counts, lastGood.counts)
  ) {
    good = { groupId, counts: decoded.counts };
    setLastGood(good);
  }
  const groupCounts = good.counts;

  // Leader seeding and demotion, decided in render so no effect ever sees a
  // leader that isn't seeded or a member that still is (C7).
  const [seededFor, setSeededFor] = useState<string | null>(null);
  let seeded = seededFor;
  if (roleLeader && groupId !== null && seededFor !== groupId) {
    seeded = groupId;
    setSeededFor(groupId);
    replace(groupCounts ?? zeros(table));
  } else if (!roleLeader && seededFor !== null) {
    seeded = null;
    setSeededFor(null);
  }
  const leading = roleLeader && !previewing && seeded === groupId;

  // A member keeps a copy of the group's counts: they stay after leaving (A2).
  // A demoted leader's unsent taps are dropped here: the group's counts win.
  useEffect(() => {
    if (kind === 'member' && groupCounts !== null) replace(groupCounts);
  }, [kind, groupCounts, replace]);

  const localCounts = local.counts;
  const localRef = useRef(localCounts);
  localRef.current = localCounts;
  const decodedRef = useRef(decoded);
  decodedRef.current = decoded;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const leadingRef = useRef(leading);
  leadingRef.current = leading;

  /**
   * One position update with these counts on the group's page (C5, C6): a
   * same-page update, so it keeps members' finished flags (ADR 0038 F1).
   */
  const send = useCallback((counts: Counts) => {
    const { position: current, ownIndex, leaderActivity, compose } = optionsRef.current;
    const groupPage = decodedRef.current?.pageIndex ?? null;
    const page = groupPage ?? ownIndex();
    sendSamePage(current, compose(page, counts), page, groupPage);
    leaderActivity();
  }, []);

  // Reconcile (C8): offline taps, and an update the server never stored
  // before a resume (the server's position wins in `group.resumed`).
  const canUpdate = position.canUpdate;
  const positionValue = position.position;
  const attempted = useRef<{ position: unknown; counts: Counts | null } | null>(null);
  useEffect(() => {
    if (!leading || !canUpdate) {
      // A reconnect or a new lead may try again, once.
      attempted.current = null;
      return;
    }
    const counts = localRef.current;
    if (counts === null) return;
    if (sameCounts(counts, decodedRef.current?.counts ?? null)) return;
    const last = attempted.current;
    if (last !== null && last.position === positionValue && last.counts === counts) return;
    attempted.current = { position: positionValue, counts };
    send(counts);
  }, [leading, canUpdate, positionValue, seeded, send]);

  // A previewing leader sees the group's counts (A1); a member none until known (F3.3).
  const shown: Counts | null =
    kind === 'solo' || leading ? localCounts : (groupCounts ?? (roleLeader ? localCounts : null));
  const interactive = kind === 'solo' || leading;
  const pending = leading && !sameCounts(localCounts, decoded?.counts ?? null);

  const name = useCallback(
    (ordinal: number) => countedName(table.items[ordinal]!, t, format),
    [table, t, format],
  );
  const announceReset = useCallback(
    (ordinal: number) => {
      optionsRef.current.announce(
        format(t.repeatAnnounceReset, {
          verse: name(ordinal),
          total: table.items[ordinal]!.total,
        }),
      );
    },
    [format, t.repeatAnnounceReset, name, table],
  );

  const onCount = useCallback(
    (pageIndex: number, blockIndex: number) => {
      const k = table.ordinalOf(pageIndex, blockIndex);
      const current = localRef.current;
      if (k === undefined || current === null) return;
      const next = tap(current, k, table);
      if (next === current) return;
      localRef.current = next;
      replace(next);
      // A leader tap goes out at once when it can; otherwise it waits (Q4).
      if (leadingRef.current && optionsRef.current.position.canUpdate) {
        attempted.current = { position: optionsRef.current.position.position, counts: next };
        send(next);
      }
    },
    [table, replace, send],
  );

  const [resetRequest, setResetRequest] = useState<ResetRequest | null>(null);
  const resetNow = useCallback(
    (ordinal: number) => {
      const current = localRef.current;
      if (current === null) return;
      const next = resetCount(current, ordinal);
      if (next === current) return;
      localRef.current = next;
      replace(next);
      if (leadingRef.current && optionsRef.current.position.canUpdate) {
        attempted.current = { position: optionsRef.current.position.position, counts: next };
        send(next);
      }
      announceReset(ordinal);
    },
    [replace, send, announceReset],
  );
  const onReset = useCallback(
    (pageIndex: number, blockIndex: number, badge: HTMLButtonElement | null) => {
      const k = table.ordinalOf(pageIndex, blockIndex);
      if (k === undefined) return;
      if (leadingRef.current) {
        // In a group, Reset asks first: it changes everyone's screen (D1).
        setResetRequest({ ordinal: k, badge });
        return;
      }
      resetNow(k);
      badge?.focus();
    },
    [table, resetNow],
  );
  const confirmReset = useCallback(() => {
    const request = resetRequest;
    setResetRequest(null);
    if (request === null || !leadingRef.current) return;
    resetNow(request.ordinal);
  }, [resetRequest, resetNow]);
  const cancelReset = useCallback(() => setResetRequest(null), []);
  // The confirmation goes with the lead.
  useEffect(() => {
    if (!leading) setResetRequest(null);
  }, [leading]);

  // Remote changes, announced politely and throttled (design 8.2, C10).
  const announcer = useRef<RemoteAnnouncer | null>(null);
  useEffect(() => {
    const instance = createRemoteAnnouncer(
      () => Date.now(),
      (run, ms) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      (text) => optionsRef.current.announce(text),
    );
    announcer.current = instance;
    return () => {
      instance.cancel();
      announcer.current = null;
    };
  }, []);
  // The counts the last announcement compared against; `undefined`: none yet
  // (the first counts after a join, resume or reconnect are not announced).
  const baseline = useRef<Counts | null | undefined>(undefined);
  const watching = kind === 'member' && status === 'active';
  useEffect(() => {
    if (!watching) {
      baseline.current = undefined;
      announcer.current?.cancel();
      return;
    }
    const before = baseline.current;
    if (groupCounts === null) return;
    baseline.current = groupCounts;
    if (before === undefined || before === null || before.length !== groupCounts.length) return;
    const { ownIndex, isShown } = optionsRef.current;
    const page = ownIndex();
    for (let k = 0; k < groupCounts.length; k++) {
      const verse = table.items[k]!;
      // Only items on the page being viewed: "verse n" is page-relative (A5).
      if (before[k] === groupCounts[k] || verse.pageIndex !== page) continue;
      // Never one this device hides by its own flags (S10).
      if (!isShown(verse.pageIndex, verse.blockIndex)) continue;
      const count = groupCounts[k]!;
      const done = count >= verse.total;
      const template =
        count === 0 ? t.repeatAnnounceReset : done ? t.repeatAnnounceDone : t.repeatAnnounceCount;
      announcer.current?.push({
        text: format(template, { verse: name(k), count, total: verse.total }),
        done,
      });
    }
  }, [watching, groupCounts, table, t, format, name]);

  const view = useMemo(
    (): RepeatView => ({
      countFor: (pageIndex, blockIndex) => countInfo(table, shown, pageIndex, blockIndex),
      itemAt: (pageIndex, blockIndex) => itemAt(table, pageIndex, blockIndex),
      mode: interactive ? 'interactive' : 'readonly',
      pending,
      onCount: interactive ? onCount : undefined,
      onReset: interactive ? onReset : undefined,
    }),
    [table, shown, interactive, pending, onCount, onReset],
  );

  const counts = useCallback(() => localRef.current, []);
  return { view, counts, resetRequest, confirmReset, cancelReset };
}
