import {
  ErrorCode,
  type FinishedSetMessage,
  type ServerMessage,
} from '@mosherw/sync-system-protocol';
import {
  FINISHED_GROUP_WINDOW_MS,
  FINISHED_SET_WINDOW_MS,
  FINISHED_SETS_PER_CONNECTION_PER_WINDOW,
  FINISHED_SETS_PER_GROUP_PER_WINDOW,
} from '../limits/constants.js';
import { SlidingWindowRateLimiter } from '../limits/rate-limiter.js';
import { actionErrorMessage, errorMessage } from '../ws/error-messages.js';
import { type GroupPatch, type GroupRecord, finishedCount, withFinished } from './group-store.js';
import type { Membership, Session } from './session.js';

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
  now(): number;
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
   * The leader's count may have changed in the current task: tell the
   * leader, while the feature is on. Under the group lock.
   */
  countChanged(record: GroupRecord): void {
    if (!record.finished.enabled) return;
    this.host.toLeader(record, countMessage(record));
  }

  /** The connection closed: its press budget goes (F4). */
  forgetConnection(connectionId: string): void {
    this.connectionLimiter.forget(connectionId);
  }

  /** The group ended: its budget goes. */
  forgetGroup(namespace: string, groupId: string): void {
    this.groupLimiter.forget(groupKey(namespace, groupId));
  }

  /** Server shutdown. */
  close(): void {
    this.connectionLimiter.clear();
    this.groupLimiter.clear();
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
