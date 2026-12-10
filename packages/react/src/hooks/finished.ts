'use client';
import { useMemo } from 'react';
import { useStoreAction } from '../action.js';
import { useSyncStore } from '../context.js';
import { useStoreSelector } from '../selector.js';
import { currentGroupId, leadingGroupId } from '../store.js';
import type { ActionState, SyncState } from '../types.js';
import type { GroupState } from '@mosherw/sync-system-client';

export interface Finished {
  /** The server supports the finished button (#185); false outside an active group. */
  readonly supported: boolean;
  /** The leader's switch is on. */
  readonly enabled: boolean;
  /** Member: this client's own flag (confirmed, or the pending optimistic value). */
  readonly pressed: boolean;
  /**
   * Leader: how many members finished the current page, out of `total`;
   * null until a count arrives, while off, and for members.
   */
  readonly count: { readonly finished: number; readonly total: number } | null;
  /** Member: press (`true`) or release (`false`) the button (core `setFinished`). */
  readonly setFinished: ActionState<[finished: boolean], void>;
  /** Leader: turn the button on or off for the group (core `setFinishedEnabled`). */
  readonly setEnabled: ActionState<[enabled: boolean], void>;
}

interface FinishedView {
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly pressed: boolean;
  readonly count: { readonly finished: number; readonly total: number } | null;
}

const NO_FINISHED: FinishedView = Object.freeze({
  supported: false,
  enabled: false,
  pressed: false,
  count: null,
});

const pickGroup = (state: SyncState): GroupState | null => state.snapshot.group;
const same = <T>(value: T): T => value;
const pickGroupId = (state: SyncState): string | null => currentGroupId(state.snapshot);
const pickLead = (state: SyncState): string | null => leadingGroupId(state.snapshot);

const selectFinished = (group: GroupState | null): FinishedView => {
  if (group?.status !== 'active' || group.finished === null) return NO_FINISHED;
  const { enabled, pressed, count } = group.finished;
  return Object.freeze({ supported: true, enabled, pressed, count });
};

const sameFinished = (a: FinishedView, b: FinishedView): boolean =>
  a.supported === b.supported &&
  a.enabled === b.enabled &&
  a.pressed === b.pressed &&
  (a.count === b.count ||
    (a.count !== null &&
      b.count !== null &&
      a.count.finished === b.count.finished &&
      a.count.total === b.count.total));

/**
 * The finished button (#185): the member's own flag and press action, the
 * leader's count and on/off switch. Re-renders only when one of these
 * values changes. The count is two numbers: never who finished.
 */
export function useFinished(): Finished {
  const store = useSyncStore('useFinished');
  const view = useStoreSelector(store, pickGroup, selectFinished, sameFinished);
  const groupId = useStoreSelector(store, pickGroupId, same);
  const lead = useStoreSelector(store, pickLead, same);
  // Values belong to the group (member) or the lead (leader): dropped when it changes (R3).
  const setFinished = useStoreAction(
    store,
    (client, finished: boolean) => client.setFinished(finished),
    groupId,
  );
  const setEnabled = useStoreAction(
    store,
    async (client, enabled: boolean) => {
      try {
        await client.setFinishedEnabled(enabled);
      } finally {
        // The leader state (recovery) changes without an event of its own.
        store.changed();
      }
    },
    lead,
  );
  return useMemo(
    () => Object.freeze({ ...view, setFinished, setEnabled }),
    [view, setFinished, setEnabled],
  );
}
