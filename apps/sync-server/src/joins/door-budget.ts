import { DOOR_FAILURES_APP_WINDOW_MS } from '../limits/constants.js';
import { SlidingWindowRateLimiter } from '../limits/rate-limiter.js';
import { checkJoinBudget } from './join-budget.js';

/** The verdict of one door-code attempt against the app's wrong-door budget. */
export type DoorBudgetResult =
  { status: 'limited'; retryAfterMs: number } | { status: 'match' } | { status: 'wrong' };

/**
 * The per-app wrong-door budget (#10 R1b, #99): at most `limit` wrong door
 * codes per app in any window. The store owns the whole check, compare and
 * record step (N2), so it cannot be split by its caller: over budget the
 * code is refused without being compared, a correct code is never charged,
 * a wrong one is. In memory for one instance, in Redis (shared by every
 * instance) with Redis.
 */
export interface DoorBudgetStore {
  /**
   * One door-code attempt of `namespace` against the app's wrong-door
   * budget: refuse without calling `matches` when `limit` wrong codes are in
   * the window; otherwise call `matches` once; only a wrong code stays
   * charged.
   */
  attempt(namespace: string, limit: number, matches: () => boolean): Promise<DoorBudgetResult>;
  /** Forgets every local count (server shutdown). */
  clear(): void;
  /** Number of locally tracked apps. For tests only. */
  readonly size: number;
}

/**
 * The process-local budget (one instance, no Redis): today's limiter and
 * block. Check, compare and record run synchronously before the promise is
 * returned (N2), so attempts on other groups of the same app can never
 * slip between them.
 */
export class MemoryDoorBudget implements DoorBudgetStore {
  private readonly limiter: SlidingWindowRateLimiter;

  constructor(
    now: () => number,
    private readonly windowMs: number = DOOR_FAILURES_APP_WINDOW_MS,
  ) {
    this.limiter = new SlidingWindowRateLimiter(now, windowMs);
  }

  attempt(namespace: string, limit: number, matches: () => boolean): Promise<DoorBudgetResult> {
    try {
      checkJoinBudget(limit, this.windowMs);
      // --- one synchronous block (N2): check, compare, record ---
      const budget = this.limiter.check(namespace, limit);
      if (!budget.ok) {
        return Promise.resolve({ status: 'limited', retryAfterMs: budget.retryAfterMs });
      }
      if (matches()) return Promise.resolve({ status: 'match' });
      this.limiter.record(namespace);
      // --- end of the synchronous block ---
      return Promise.resolve({ status: 'wrong' });
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  clear(): void {
    this.limiter.clear();
  }

  get size(): number {
    return this.limiter.size;
  }
}
