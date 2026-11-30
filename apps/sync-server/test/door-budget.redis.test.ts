import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { MemoryDoorBudget } from '../src/joins/door-budget.js';
import { createLogger } from '../src/logging/logger.js';
import type { RedisLink } from '../src/storage/redis/connect.js';
import { RedisDoorBudget } from '../src/storage/redis/door-budget.js';
import { redisContext } from '../src/storage/redis/redis-storage.js';
import { describeRedis, inspector, randomPrefix, testLink } from './helpers/redis.js';
import { TestClock } from './helpers/test-server.js';

const WINDOW = 1000;
const MEMBER = /^[0-9a-f]{16}$/;

/**
 * The Redis side of the per-app wrong-door budget (#99 AC1, AC3, security
 * DB2, DB4, DB5, DB7, DB9): the same answers as the memory budget, a
 * reservation before every compare, a refund for a correct code only, keys
 * that always expire, and nothing stored beyond the namespace.
 */
describeRedis('RedisDoorBudget (#99)', () => {
  const links: RedisLink[] = [];
  let inspect: Awaited<ReturnType<typeof inspector>>;
  let prefix: string;

  beforeAll(async () => {
    inspect = await inspector();
  });
  afterAll(() => {
    inspect.close();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const link of links.splice(0)) await link.close();
    await inspect.flush(prefix);
  });

  /** One instance on `prefix` with its own clock and link. */
  async function instance(
    now: () => number,
    windowMs = WINDOW,
  ): Promise<{ budget: RedisDoorBudget; link: RedisLink }> {
    const link = await testLink(prefix);
    links.push(link);
    const ctx = redisContext({
      link,
      keyPrefix: prefix,
      scheduler: { now, at: () => () => undefined },
      logger: createLogger({ level: 'silent' }),
      appOf: () => ({ maxSessionMinutes: 180 }) as never,
    });
    return { budget: new RedisDoorBudget(ctx, windowMs), link };
  }

  const key = (ns = 'app-a') => `${prefix}:v1:ld:${ns}`;

  it('answers exactly as the memory budget for one sequence (AC5 parity)', async () => {
    prefix = randomPrefix();
    const clock = new TestClock(1_800_000_000_000);
    const { budget } = await instance(clock.now);
    const memory = new MemoryDoorBudget(clock.now, WINDOW);
    // [ms since the last attempt, whether the code is right]: wrong codes
    // to the limit, refusals (right and wrong), the boundary, sliding, and
    // correct codes that are never charged.
    const steps: Array<[number, boolean]> = [
      [0, true],
      [0, false],
      [100, false],
      [50, true],
      [50, false],
      [100, true],
      [100, false],
      [399, true],
      [1, false],
      [100, true],
      [100, false],
      [1000, true],
      [0, false],
      [0, false],
      [0, true],
      [0, false],
      [250, true],
      [750, false],
    ];
    for (const [step, right] of steps) {
      clock.advance(step);
      const redisCompare = vi.fn(() => right);
      const memoryCompare = vi.fn(() => right);
      const redis = await budget.attempt('app-a', 3, redisCompare);
      const local = await memory.attempt('app-a', 3, memoryCompare);
      expect(redis).toEqual(local);
      expect(redisCompare.mock.calls.length).toBe(memoryCompare.mock.calls.length);
      expect(await inspect.client.zCard(key())).toBeLessThanOrEqual(3);
    }
  });

  it('refunds a correct code: the count is unchanged, an empty budget leaves no key (DB4)', async () => {
    prefix = randomPrefix();
    const { budget } = await instance(Date.now, 60_000);
    expect(await budget.attempt('app-a', 3, () => true)).toEqual({ status: 'match' });
    expect(await inspect.keys(prefix)).toEqual([]);
    expect(await budget.attempt('app-a', 3, () => false)).toEqual({ status: 'wrong' });
    expect(await inspect.client.zCard(key())).toBe(1);
    for (let i = 0; i < 5; i++) {
      expect(await budget.attempt('app-a', 3, () => true)).toEqual({ status: 'match' });
    }
    expect(await inspect.client.zCard(key())).toBe(1);
  });

  it('refunds with ZREM of its own member, after the compare and only on a match (DB2, DB4, DB5)', async () => {
    prefix = randomPrefix();
    const { budget, link } = await instance(Date.now, 60_000);
    const send = vi.spyOn(link, 'send');
    const order: string[] = [];
    const script = link.script.bind(link);
    vi.spyOn(link, 'script').mockImplementation(async (lua, keys, args) => {
      order.push('reserve');
      return script(lua, keys, args);
    });
    await budget.attempt('app-a', 3, () => {
      order.push('compare');
      return false;
    });
    expect(send).not.toHaveBeenCalled();
    await budget.attempt('app-a', 3, () => {
      order.push('compare');
      return true;
    });
    expect(order).toEqual(['reserve', 'compare', 'reserve', 'compare']);
    expect(send).toHaveBeenCalledTimes(1);
    const [command, target, member] = send.mock.calls[0]![0];
    expect([command, target]).toEqual(['ZREM', key()]);
    expect(member).toMatch(MEMBER);
    // The wrong code's member is the one left.
    const left = await inspect.client.zRange(key(), 0, -1);
    expect(left).toHaveLength(1);
    expect(left[0]).not.toBe(member);
  });

  it('keeps the slot charged when the compare throws (DB5)', async () => {
    prefix = randomPrefix();
    const { budget } = await instance(Date.now, 60_000);
    await expect(
      budget.attempt('app-a', 3, () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await inspect.client.zCard(key())).toBe(1);
  });

  it('refuses without comparing and without writing when the budget is used up (DB2)', async () => {
    prefix = randomPrefix();
    const { budget } = await instance(Date.now, 60_000);
    for (let i = 0; i < 2; i++) {
      expect(await budget.attempt('app-a', 2, () => false)).toEqual({ status: 'wrong' });
    }
    const right = vi.fn(() => true);
    const refused = await budget.attempt('app-a', 2, right);
    expect(refused).toMatchObject({ status: 'limited' });
    if (refused.status === 'limited') {
      expect(refused.retryAfterMs).toBeGreaterThan(0);
      expect(refused.retryAfterMs).toBeLessThanOrEqual(60_000);
    }
    expect(right).not.toHaveBeenCalled();
    expect(await inspect.client.zCard(key())).toBe(2);
  });

  it('expires the key a window after the last wrong code and repairs a lost TTL (AC3, DB9)', async () => {
    prefix = randomPrefix();
    const { budget } = await instance(Date.now, 300);
    for (let i = 0; i < 2; i++) {
      expect(await budget.attempt('app-a', 2, () => false)).toEqual({ status: 'wrong' });
      const ttl = await inspect.client.pTTL(key());
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(300);
    }
    // A key whose TTL was removed by hand gets one again on the next refusal.
    await inspect.client.persist(key());
    expect(await inspect.client.pTTL(key())).toBe(-1);
    expect(await budget.attempt('app-a', 2, () => true)).toMatchObject({ status: 'limited' });
    const repaired = await inspect.client.pTTL(key());
    expect(repaired).toBeGreaterThan(0);
    expect(repaired).toBeLessThanOrEqual(300);
    expect(await inspect.client.zCard(key())).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(await inspect.client.exists(key())).toBe(0);
  });

  it('a refund keeps the TTL of a set that still holds wrong codes (AC3, DB9)', async () => {
    prefix = randomPrefix();
    const { budget } = await instance(Date.now, 60_000);
    expect(await budget.attempt('app-a', 3, () => false)).toEqual({ status: 'wrong' });
    expect(await budget.attempt('app-a', 3, () => true)).toEqual({ status: 'match' });
    const ttl = await inspect.client.pTTL(key());
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });

  it('two instances on one prefix share one budget atomically (AC1, DB9)', async () => {
    prefix = randomPrefix();
    const a = await instance(Date.now, 60_000);
    const b = await instance(Date.now, 60_000);
    const compare = vi.fn(() => false);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        (i % 2 === 0 ? a : b).budget.attempt('app-a', 3, compare),
      ),
    );
    expect(results.filter((result) => result.status === 'wrong')).toHaveLength(3);
    expect(results.filter((result) => result.status === 'limited')).toHaveLength(7);
    expect(compare).toHaveBeenCalledTimes(3);
    expect(await inspect.client.zCard(key())).toBe(3);
    // Another app keeps its own budget.
    expect(await b.budget.attempt('app-b', 3, () => false)).toEqual({ status: 'wrong' });
  });

  it('a correct code in flight holds its slot until its refund (conservative)', async () => {
    prefix = randomPrefix();
    const a = await instance(Date.now, 60_000);
    const b = await instance(Date.now, 60_000);
    expect(await a.budget.attempt('app-a', 2, () => false)).toEqual({ status: 'wrong' });
    let seen: Awaited<ReturnType<RedisDoorBudget['attempt']>> | undefined;
    // While A compares a correct code, B finds the budget full.
    const right = await a.budget.attempt('app-a', 2, () => {
      void b.budget
        .attempt('app-a', 2, () => false)
        .then((result) => {
          seen = result;
        });
      return true;
    });
    expect(right).toEqual({ status: 'match' });
    await vi.waitFor(() => expect(seen).toBeDefined());
    // B's reserve ran either before or after A's refund; never more than the limit.
    expect(await inspect.client.zCard(key())).toBeLessThanOrEqual(2);
  });

  it('stores the namespace and random members only (DB7)', async () => {
    prefix = randomPrefix();
    const { budget } = await instance(Date.now, 60_000);
    const doorCode: string = '482913';
    for (let i = 0; i < 4; i++) await budget.attempt('app-a', 3, () => doorCode === '000000');
    await budget.attempt('app-a', 3, () => doorCode === '482913');
    expect(await inspect.keys(prefix)).toEqual([key()]);
    const entries = await inspect.client.zRangeWithScores(key(), 0, -1);
    expect(entries).toHaveLength(3);
    for (const { value, score } of entries) {
      expect(value).toMatch(MEMBER);
      expect(value).not.toContain(doorCode);
      expect(Number.isSafeInteger(score)).toBe(true);
    }
    expect(new Set(entries.map((entry) => entry.value)).size).toBe(3);
    expect(budget.size).toBe(0);
  });

  it('rejects a limit over the cap before calling Redis, without comparing (#41 security S6)', async () => {
    prefix = randomPrefix();
    const { budget } = await instance(Date.now);
    const compare = vi.fn(() => true);
    await expect(budget.attempt('app-a', 10_001, compare)).rejects.toThrow(RangeError);
    expect(compare).not.toHaveBeenCalled();
    expect(await inspect.keys(prefix)).toEqual([]);
  });
});
