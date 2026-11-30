import { randomBytes } from 'node:crypto';
import type { DoorBudgetResult, DoorBudgetStore } from '../../joins/door-budget.js';
import { checkJoinBudget } from '../../joins/join-budget.js';
import { DOOR_FAILURES_APP_WINDOW_MS } from '../../limits/constants.js';
import { parseJoinBudgetReply } from './join-budget.js';
import { JOIN_BUDGET } from './scripts.js';
import type { RedisContext } from './unit-of-work.js';

/**
 * The reply of the refund's `ZREM` (#99 security D5): 1 (removed) or 0
 * (already pruned or expired; the refund still holds). Anything else
 * throws, so the attempt is never admitted on a reply it does not know.
 */
export function parseRefundReply(reply: unknown): void {
  if (reply === 0 || reply === 1) return;
  throw new Error('door budget: unexpected refund reply');
}

/**
 * The per-app wrong-door budget in Redis (#99): shared by every instance on
 * the prefix. One attempt is three steps:
 * 1. reserve one slot on `ld:<ns>` with the JOIN_BUDGET script (atomic:
 *    prune, count, add, expire); refused: `limited`, nothing compared;
 * 2. compare in process (`matches`, constant time; the door code never goes
 *    to Redis), once;
 * 3. a correct code: `ZREM` of this attempt's own member, awaited before
 *    `match` is returned (and so before admission). A wrong code keeps its
 *    slot: the reservation is the record.
 * At most `limit` wrong-or-in-flight attempts exist in any window, whichever
 * instance gets them. The time is the server clock (`ctx.now()`), as in the
 * memory budget. App-scoped: no lease and no fence of its own. Nothing is
 * caught here (ADR 0014, ADR 0025): a StorageUnavailableError closes the
 * connection with `1001`, a StorageReplyError is INTERNAL_ERROR; either one
 * from the refund means the joiner is not admitted and the slot stays
 * charged until it expires. Nothing is logged; the member is random and
 * carries nothing.
 */
export class RedisDoorBudget implements DoorBudgetStore {
  constructor(
    private readonly ctx: RedisContext,
    private readonly windowMs: number = DOOR_FAILURES_APP_WINDOW_MS,
  ) {}

  async attempt(
    namespace: string,
    limit: number,
    matches: () => boolean,
  ): Promise<DoorBudgetResult> {
    checkJoinBudget(limit, this.windowMs);
    const now = Math.floor(this.ctx.now());
    if (!Number.isSafeInteger(now) || now < 0) throw new RangeError('door budget: invalid time');
    const key = this.ctx.keys.appDoorBudget(namespace);
    const member = randomBytes(8).toString('hex');
    const reply = await this.ctx.link.script(
      JOIN_BUDGET,
      [key],
      [String(now), String(limit), String(this.windowMs), member],
    );
    const reserved = parseJoinBudgetReply(reply, this.windowMs);
    if (!reserved.ok) return { status: 'limited', retryAfterMs: reserved.retryAfterMs };
    if (!matches()) return { status: 'wrong' };
    parseRefundReply(await this.ctx.link.send(['ZREM', key, member]));
    return { status: 'match' };
  }

  /** Nothing local to forget: the counts live in Redis and expire by TTL. */
  clear(): void {
    return undefined;
  }

  /** Nothing is tracked locally. */
  get size(): number {
    return 0;
  }
}
