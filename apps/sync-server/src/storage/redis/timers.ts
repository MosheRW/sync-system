import { randomBytes } from 'node:crypto';
import {
  TIMER_KINDS,
  type TimerBackend,
  type TimerData,
  type TimerFire,
  type TimerKind,
} from '../../groups/group-timers.js';
import { TIMER_LEASE_MS, TIMER_POLL_MS } from '../../limits/constants.js';
import { safeErr } from '../../logging/logger.js';
import type { Cancel, Scheduler } from '../../time/scheduler.js';
import { StorageUnavailableError } from '../errors.js';
import { parseMember } from './keys.js';
import { CLAIM_DUE, RELEASE_CLAIM } from './scripts.js';
import type { CommitPlan, PlanGroups, RedisContext, RedisWorkSource } from './unit-of-work.js';

/**
 * Due timers claimed, and expired live-group members freed (#47), by one
 * CLAIM_DUE call at most. A full batch of either runs the poll again.
 */
const CLAIM_BATCH = 64;

/**
 * Claims whose reply was lost, remembered for their release (ADR 0030): at
 * most this many, the oldest dropped first (it then waits for its lease).
 */
const UNANSWERED_CAP = 16;

/** Members one RELEASE_CLAIM call looks at (#151 security L2), well above a batch. */
const RELEASE_SCAN = 4 * CLAIM_BATCH;

/** A claim whose reply never came: its token and the lease end it sent. */
interface Unanswered {
  readonly token: string;
  readonly leaseEnd: number;
}

/** The hash field holding the token of the claim that leased a timer (ADR 0030). */
const claimField = (kind: TimerKind): string => `claim:${kind}`;

type Fire = TimerFire;

/** `{at, data?}` of a stored timer; undefined when invalid (security C1). */
function parseTimer(raw: unknown): { data: TimerData | undefined } | undefined {
  if (typeof raw !== 'string') return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const { at, data } = value as { at?: unknown; data?: unknown };
  // Same range RELEASE_CLAIM accepts (0 <= at <= 2^53) (#164).
  if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0) return undefined;
  if (data === undefined) return { data: undefined };
  const { term, at: dataAt } = data as { term?: unknown; at?: unknown };
  if (
    typeof term !== 'number' ||
    !Number.isSafeInteger(term) ||
    typeof dataAt !== 'number' ||
    !Number.isSafeInteger(dataAt)
  ) {
    return undefined;
  }
  return { data: { term, at: dataAt } };
}

/**
 * Group timers in Redis (#35 ADR 0013, AC7, AC12): one hash per group
 * (kind -> `{at, data}`) and one due set (member `ns:gid:kind`, score = due
 * time, or lease end while claimed). Arms and clears are written with the
 * state they guard, in the task's commit. A poll runs at the earliest known
 * due time and at least every TIMER_POLL_MS; it claims due timers with a
 * lease (Lua) and fires them; the handler's commit removes the timer unless
 * it was armed again. A timer whose handler failed runs again after the
 * lease (also when it threw: a throwing handler does not stop the rest of
 * the batch). Each poll also drops members of groups that are gone (F13).
 *
 * A claim whose reply was lost (a command timeout: the connection is
 * dropped, so the reply is never delivered and nothing of it was fired) is
 * remembered with its token, and the next poll with the link connected
 * moves its leases back to their due times before it claims (#151 ADR
 * 0030), so those timers fire about one poll after the link is back
 * instead of after the lease. If the link never answers again within the
 * lease, the lease applies (ADR 0013).
 */
export class RedisTimerBackend implements TimerBackend {
  private fire: Fire | undefined;
  private interval: NodeJS.Timeout | undefined;
  private wake: { at: number; cancel: Cancel } | undefined;
  private polling: Promise<void> | undefined;
  private again = false;
  private stopped = false;
  /** Claims whose reply was lost, oldest first (ADR 0030); only `pollLoop` uses it. */
  private readonly unanswered: Unanswered[] = [];

  constructor(
    private readonly ctx: RedisContext,
    private readonly work: RedisWorkSource,
    private readonly scheduler: Scheduler,
    /** How long a claimed timer is leased (ADR 0013); tests shorten it. */
    private readonly leaseMs: number = TIMER_LEASE_MS,
  ) {}

  get size(): number {
    return this.wake === undefined ? 0 : 1;
  }

  start(fire: Fire): void {
    this.fire = fire;
  }

  /** Starts the safety poll (the server calls this once storage is ready). */
  startPolling(): void {
    if (this.interval !== undefined) return;
    this.stopped = false;
    this.interval = setInterval(() => void this.poll(), TIMER_POLL_MS);
    this.interval.unref();
  }

  arm(namespace: string, groupId: string, kind: TimerKind, at: number, data?: TimerData): void {
    const { keys } = this.ctx;
    const value = JSON.stringify(data === undefined ? { at } : { at, data });
    this.write((plan, groups) => {
      const end = groups.expiry(namespace, groupId);
      if (end === undefined) {
        this.ctx.logger.warn({ event: 'timer_without_group', kind }, 'timer for a missing group');
        return;
      }
      plan.hset(keys.timers(namespace, groupId), kind, value);
      // A token of an earlier claim of this kind is stale now (ADR 0030, security L1).
      plan.hdel(keys.timers(namespace, groupId), claimField(kind));
      plan.keep(keys.timers(namespace, groupId), end);
      plan.zadd(keys.due(), at, keys.dueMember(namespace, groupId, kind));
      plan.extend(keys.due(), end);
    }, at);
  }

  clear(namespace: string, groupId: string, kind: TimerKind): void {
    const { keys } = this.ctx;
    this.write((plan) => {
      plan.hdel(keys.timers(namespace, groupId), kind);
      plan.hdel(keys.timers(namespace, groupId), claimField(kind));
      plan.zrem(keys.due(), keys.dueMember(namespace, groupId, kind));
    });
  }

  clearGroup(namespace: string, groupId: string): void {
    const { keys } = this.ctx;
    this.write((plan) => {
      plan.del(keys.timers(namespace, groupId));
      for (const kind of TIMER_KINDS)
        plan.zrem(keys.due(), keys.dueMember(namespace, groupId, kind));
    });
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.interval);
    this.interval = undefined;
    this.wake?.cancel();
    this.wake = undefined;
  }

  /**
   * Runs every due timer once (startup: deadlines that passed while the
   * server was down, AC12). Resolves when the handlers were fired.
   */
  async runDue(): Promise<void> {
    await this.poll();
  }

  /** Buffers `step` in the running task's commit, or commits it now. */
  private write(step: (plan: CommitPlan, groups: PlanGroups) => void, wakeAt?: number): void {
    const running = this.work.current();
    if (running !== undefined) {
      running.addStep(step);
      if (wakeAt !== undefined) running.afterCommit(() => this.wakeAt(wakeAt));
      return;
    }
    // Outside a group task (tests): no group is known, so no expiry; commit
    // what does not need one.
    const plan = this.work.plan();
    step(plan, { expiry: () => this.ctx.now() + this.leaseMs });
    plan
      .run(this.ctx.link)
      .then(() => {
        if (wakeAt !== undefined) this.wakeAt(wakeAt);
      })
      .catch((err: unknown) => {
        this.ctx.logger.warn(
          { event: 'timer_write_failed', err: safeErr(err) },
          'timer write failed',
        );
      });
  }

  /** A local wake-up at the earliest known due time. */
  private wakeAt(at: number): void {
    if (this.stopped) return;
    if (this.wake !== undefined && this.wake.at <= at) return;
    this.wake?.cancel();
    const cancel = this.scheduler.at(at, () => {
      this.wake = undefined;
      void this.poll();
    });
    this.wake = { at, cancel };
  }

  private poll(): Promise<void> {
    if (this.polling !== undefined) {
      this.again = true;
      return this.polling;
    }
    this.polling = this.pollLoop().finally(() => {
      this.polling = undefined;
    });
    return this.polling;
  }

  private async pollLoop(): Promise<void> {
    do {
      this.again = false;
      if (this.stopped && this.interval === undefined && this.fire === undefined) return;
      if (this.ctx.link.state !== 'connected') return;
      if (!(await this.releaseUnanswered())) return;
      let result: { claimed: number; freed: number };
      try {
        result = await this.claimDue();
      } catch (err) {
        this.ctx.logger.warn(
          { event: 'timer_poll_failed', err: safeErr(err) },
          'timer poll failed',
        );
        return;
      }
      if (result.claimed >= CLAIM_BATCH || result.freed >= CLAIM_BATCH) this.again = true;
    } while (this.again);
  }

  /**
   * Moves the leases of claims whose reply was lost back to their due times
   * (ADR 0030), before this poll claims. An entry whose lease already ended
   * is dropped without a call (the lease made it due again). Returns false
   * when the link is down: the entry is kept, `timer_poll_failed` is logged
   * and the poll stops (the release is idempotent, the next poll retries).
   * Any other error drops the entry, so that claim waits for its lease and
   * this poll still claims (#151 security S1).
   */
  private async releaseUnanswered(): Promise<boolean> {
    if (this.unanswered.length === 0) return true;
    const { keys } = this.ctx;
    const now = this.ctx.now();
    let moved = 0;
    for (const entry of [...this.unanswered]) {
      if (entry.leaseEnd > now) {
        try {
          const reply = await this.ctx.link.script(
            RELEASE_CLAIM,
            [keys.due()],
            [`${keys.base}:t:`, String(entry.leaseEnd), entry.token, String(RELEASE_SCAN)],
          );
          const count = Number(reply);
          if (Number.isSafeInteger(count) && count > 0) moved += count;
        } catch (err) {
          if (err instanceof StorageUnavailableError) {
            this.ctx.logger.warn(
              { event: 'timer_poll_failed', err: safeErr(err) },
              'timer poll failed',
            );
            return false;
          }
          this.ctx.logger.warn(
            { event: 'timer_release_failed', err: safeErr(err) },
            'timer claim release failed',
          );
        }
      }
      this.unanswered.splice(this.unanswered.indexOf(entry), 1);
    }
    if (moved > 0) {
      this.ctx.logger.debug(
        { event: 'timer_claim_released', count: moved },
        'timer claim released',
      );
    }
    return true;
  }

  /** Remembers a claim whose reply was lost (ADR 0030), the oldest dropped beyond the cap. */
  private rememberUnanswered(entry: Unanswered): void {
    this.unanswered.push(entry);
    if (this.unanswered.length > UNANSWERED_CAP) this.unanswered.shift();
  }

  /**
   * Claims due timers with a lease and fires each. Returns how many were
   * claimed, and how many expired live-group members the call freed.
   */
  private async claimDue(): Promise<{ claimed: number; freed: number }> {
    const { keys } = this.ctx;
    const now = this.ctx.now();
    const leaseEnd = now + this.leaseMs;
    // Marks this call's leases as its own (ADR 0030); uniqueness only, not a secret.
    const token = randomBytes(6).toString('base64url');
    let reply: unknown;
    try {
      reply = await this.ctx.link.script(
        CLAIM_DUE,
        [keys.due(), keys.live()],
        [
          `${keys.base}:t:`,
          String(now),
          String(leaseEnd),
          String(CLAIM_BATCH),
          `${keys.base}:lg:`,
          token,
        ],
      );
    } catch (err) {
      // The reply, and so the claim, is unknown; none of it was fired.
      // Only this call is remembered, nothing after a reply (#151 RC1).
      this.rememberUnanswered({ token, leaseEnd });
      throw err;
    }
    const items = Array.isArray(reply) ? (reply as unknown[]) : [];
    // `{freed, member, timerJson, ...}`: anything else (a script text
    // mismatch) would shift every pair, so nothing of it is used (#47 L2).
    const freed = Number(items[0]);
    if (!Number.isSafeInteger(freed) || freed < 0 || items.length % 2 !== 1) {
      this.ctx.logger.error({ event: 'timer_claim_invalid' }, 'timer claim reply is invalid');
      return { claimed: 0, freed: 0 };
    }
    for (let i = 1; i + 1 < items.length; i += 2) {
      const member = String(items[i]);
      const parsed = parseMember(member);
      const timer = parseTimer(items[i + 1]);
      if (parsed?.kind === undefined || timer === undefined) {
        // Invalid timer data: drop the timer, keep the group (C1).
        this.ctx.logger.error({ event: 'store_document_invalid' }, 'stored timer is invalid');
        try {
          await this.ctx.link.send(['ZREM', keys.due(), member]);
        } catch (err) {
          // The rest of the batch still fires (#151); this member is
          // claimed and dropped again after its lease.
          this.ctx.logger.warn(
            { event: 'timer_drop_failed', err: safeErr(err) },
            'invalid timer drop failed',
          );
        }
        continue;
      }
      const { namespace, groupId, kind } = parsed;
      this.ctx.logger.debug({ event: 'timer_claimed', kind }, 'timer claimed');
      try {
        this.fire?.(namespace, groupId, kind, timer.data, () => this.consume(parsed, leaseEnd));
      } catch (err) {
        // A handler bug: the rest of the batch still fires (#164); this
        // timer stays leased and runs again after its lease (ADR 0013).
        this.ctx.logger.error(
          { event: 'timer_fire_failed', kind, err: safeErr(err) },
          'timer handler failed',
        );
      }
    }
    return { claimed: (items.length - 1) / 2, freed };
  }

  /** In the handler's task: the timer is done unless the handler arms it again. */
  private consume(
    timer: { namespace: string; groupId: string; kind?: TimerKind },
    leaseEnd: number,
  ): void {
    const { keys } = this.ctx;
    const { namespace, groupId, kind } = timer;
    if (kind === undefined) return;
    this.write((plan) => {
      plan.consume(
        keys.due(),
        keys.dueMember(namespace, groupId, kind),
        leaseEnd,
        keys.timers(namespace, groupId),
        kind,
      );
    });
  }
}
