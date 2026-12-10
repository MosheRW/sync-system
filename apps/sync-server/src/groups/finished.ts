import {
  ErrorCode,
  type FinishedSetMessage,
  type ServerMessage,
} from '@mosherw/sync-system-protocol';
import {
  FINISHED_COUNT_INTERVAL_MS,
  FINISHED_GROUP_WINDOW_MS,
  FINISHED_SET_WINDOW_MS,
  FINISHED_SETS_PER_CONNECTION_PER_WINDOW,
  FINISHED_SETS_PER_GROUP_PER_WINDOW,
} from '../limits/constants.js';
import { SlidingWindowRateLimiter } from '../limits/rate-limiter.js';
import { actionErrorMessage, errorMessage } from '../ws/error-messages.js';
import { type GroupPatch, type GroupRecord, finishedCount, withFinished } from './group-store.js';
import type { Target } from './recipients.js';
import type { Membership, Session } from './session.js';
import type { Cancel } from '../time/scheduler.js';

/** What the finished button needs from GroupService (the facade). */
export interface FinishedHost {
  /** The session's membership if it still owns it (M4; registry under the lease). */
  owned(session: Session): Membership | undefined;
  /** Runs `task` under the group lock, as one unit of work. */
  runLocked<T>(namespace: string, groupId: string, task: () => Promise<T>): Promise<T>;
  /** The record, read in the current task. */
  get(namespace: string, groupId: string): Promise<GroupRecord | undefined>;
  /** Sets fields of the record in one step; returns the updated record. */
  patch(record: GroupRecord, patch: GroupPatch): Promise<GroupRecord>;
  /** Sends `message` to the group's attached leader, after its pending replies. */
  toLeader(record: GroupRecord, message: ServerMessage): void;
  /** Sends `message` to `to` after the replies it is already owed. */
  deliverLater(to: Target, message: ServerMessage): void;
  /** Runs `task` once at or after `timeMs` (an unref'd timer). */
  at(timeMs: number, task: () => void): Cancel;
  /** A trailing count task failed (logged without record data, C9). */
  countFailed(err: unknown): void;
  now(): number;
}

/** The count coalescer's state for one group on this instance (C10). */
interface CountState {
  /** When the last count left this instance for the group. */
  sentAt: number;
  /** The one pending trailing timer, if any. */
  cancel: Cancel | undefined;
}

function groupKey(namespace: string, groupId: string): string {
  return `${namespace}:${groupId}`;
}

/**
 * The finished button (#185, ADR 0039). Members set their own flag with
 * `finished.set`; the leader gets only `(finished, total)`.
 *
 * Guard order for a press (security C2, C3): a groupless, parked or pending
 * session is answered without the lock; then the per-connection limit, then
 * the per-group limit (both before the lock and before any store read);
 * then, under the lock, the session must still own a membership of that
 * group, be attached, and not be the leader; then the round rule (C4).
 */
export class FinishedService {
  /** finished.set per connection; forgotten on disconnect (F4). */
  private readonly connectionLimiter: SlidingWindowRateLimiter;
  /** finished.set per group, per instance (Gate 2, F1); forgotten on group end. */
  private readonly groupLimiter: SlidingWindowRateLimiter;
  /** At most one timer per group (C10), keyed by namespace and group. */
  private readonly counts = new Map<string, CountState>();
  /** Set on server shutdown: no new count task starts. */
  private closed = false;

  constructor(private readonly host: FinishedHost) {
    const now = (): number => host.now();
    this.connectionLimiter = new SlidingWindowRateLimiter(now, FINISHED_SET_WINDOW_MS);
    this.groupLimiter = new SlidingWindowRateLimiter(now, FINISHED_GROUP_WINDOW_MS);
  }

  /** finished.set: always answered with `finished.ack` or an error, never left hanging. */
  async set(session: Session, message: FinishedSetMessage): Promise<ServerMessage> {
    if (session.parked !== undefined || session.pendingJoin !== undefined) {
      return errorMessage(ErrorCode.NOT_IN_GROUP);
    }
    const membership = this.host.owned(session);
    if (membership === undefined) return errorMessage(ErrorCode.NOT_IN_GROUP);
    const namespace = session.app.namespace;
    const { groupId } = membership;
    const own = this.connectionLimiter.check(
      session.connectionId,
      FINISHED_SETS_PER_CONNECTION_PER_WINDOW,
    );
    if (!own.ok) return rateLimited(own.retryAfterMs);
    const group = this.groupLimiter.tryAcquire(
      groupKey(namespace, groupId),
      FINISHED_SETS_PER_GROUP_PER_WINDOW,
    );
    if (!group.ok) return rateLimited(group.retryAfterMs);
    // Charged for every request that takes the lock, no-ops included (C3).
    this.connectionLimiter.record(session.connectionId);
    return this.host.runLocked(namespace, groupId, async () => {
      const current = this.host.owned(session);
      if (current === undefined || current.groupId !== groupId) {
        return errorMessage(ErrorCode.NOT_IN_GROUP);
      }
      const record = await this.host.get(namespace, groupId);
      if (record === undefined) return errorMessage(ErrorCode.NOT_IN_GROUP);
      const pid = current.participantId;
      // Under the lock, so a press racing a handoff never flags the new leader.
      if (pid === record.leaderId) return actionErrorMessage(ErrorCode.NOT_ALLOWED, 'finished.set');
      if (!record.participantIds.includes(pid)) return errorMessage(ErrorCode.NOT_IN_GROUP);
      const flags = record.finished;
      const pressed = flags.pids.includes(pid);
      // Off, an older or a future round, or no change: the server's values,
      // and no write, no count (C4; "silently ignore" while off).
      if (!flags.enabled || message.round !== flags.round || message.finished === pressed) {
        return ack(record, pressed && flags.enabled, flags.round);
      }
      const updated = await this.host.patch(record, {
        finished: withFinished(flags, pid, message.finished),
      });
      this.countChanged(updated);
      return ack(updated, message.finished, updated.finished.round);
    });
  }

  /**
   * The leader's count may have changed in the current task (#185 C2,
   * security C10): a member pressed, joined, left or was removed, or the
   * page moved. `record` is the record as this task leaves it. When the
   * last count left at least FINISHED_COUNT_INTERVAL_MS ago, the count
   * goes out with this task's commit; otherwise one timer per group sends
   * it at the end of that interval, from a locked task that reads the
   * record again, whatever the number of changes meanwhile. Nothing is sent
   * while the feature is off, the group is gone or no leader is attached.
   */
  countChanged(record: GroupRecord): void {
    if (this.closed) return;
    const namespace = record.appNamespace;
    const groupId = record.id;
    const key = groupKey(namespace, groupId);
    const state = this.counts.get(key) ?? { sentAt: -Infinity, cancel: undefined };
    this.counts.set(key, state);
    if (state.cancel !== undefined) return;
    const dueAt = state.sentAt + FINISHED_COUNT_INTERVAL_MS;
    if (dueAt <= this.host.now()) {
      // Leading edge: with this task's other effects.
      this.send(record, state);
      return;
    }
    state.cancel = this.host.at(dueAt, () => {
      state.cancel = undefined;
      if (this.closed) return;
      this.host
        .runLocked(namespace, groupId, async () => {
          const current = await this.host.get(namespace, groupId);
          if (current !== undefined) this.send(current, state);
        })
        .catch((err: unknown) => this.host.countFailed(err));
    });
  }

  private send(record: GroupRecord, state: CountState): void {
    if (!record.finished.enabled) return;
    state.sentAt = this.host.now();
    this.host.toLeader(record, countMessage(record));
  }

  /**
   * A leader got the lead (create, resume, grant, take-back): it gets the
   * current count after its reply, while the feature is on. Under the lock.
   */
  leadGained(leader: Target, record: GroupRecord): void {
    if (!record.finished.enabled) return;
    this.host.deliverLater(leader, countMessage(record));
  }

  /** The connection closed: its press budget goes (F4). */
  forgetConnection(connectionId: string): void {
    this.connectionLimiter.forget(connectionId);
  }

  /** The group ended: its budget and its count timer go (C10). */
  forgetGroup(namespace: string, groupId: string): void {
    const key = groupKey(namespace, groupId);
    this.groupLimiter.forget(key);
    this.counts.get(key)?.cancel?.();
    this.counts.delete(key);
  }

  /** Server shutdown: every budget and timer goes. */
  close(): void {
    this.closed = true;
    this.connectionLimiter.clear();
    this.groupLimiter.clear();
    for (const state of this.counts.values()) state.cancel?.();
    this.counts.clear();
  }

  /** Number of groups with coalescer state. For tests only. */
  get countStates(): number {
    return this.counts.size;
  }

  /** Number of tracked limiter keys. For tests only. */
  get limiterSize(): number {
    return this.connectionLimiter.size + this.groupLimiter.size;
  }
}

/** `finished.count`: two numbers, fields picked one by one (security C6). */
export function countMessage(record: GroupRecord): ServerMessage {
  const { finished, total } = finishedCount(record);
  return { type: 'finished.count', groupId: record.id, finished, total };
}

function ack(record: GroupRecord, finished: boolean, round: number): ServerMessage {
  return { type: 'finished.ack', groupId: record.id, finished, round };
}

function rateLimited(retryAfterMs: number): ServerMessage {
  // Only the wait: nothing about the group or other members (C3).
  return actionErrorMessage(ErrorCode.RATE_LIMITED, 'finished.set', {
    details: { retryAfterMs },
  });
}
