import { describe, expect, it, vi } from 'vitest';
import { MemoryDoorBudget } from '../src/joins/door-budget.js';
import { MAX_JOIN_BUDGET_LIMIT, MAX_JOIN_BUDGET_WINDOW_MS } from '../src/joins/join-budget.js';
import { parseRefundReply } from '../src/storage/redis/door-budget.js';
import { KeyPartError, RedisKeys } from '../src/storage/redis/keys.js';
import { TestClock } from './helpers/test-server.js';

const WINDOW = 60_000;

/**
 * The in-memory per-app wrong-door budget (#10 R1b, N2, #99 AC5): the
 * one-instance path keeps today's check, compare, record block.
 */
describe('MemoryDoorBudget (#99)', () => {
  it('charges wrong codes to the limit, then refuses without comparing', async () => {
    const clock = new TestClock();
    const budget = new MemoryDoorBudget(clock.now, WINDOW);
    const wrong = vi.fn(() => false);
    for (let i = 0; i < 3; i++) {
      expect(await budget.attempt('app-a', 3, wrong)).toEqual({ status: 'wrong' });
      clock.advance(1000);
    }
    expect(wrong).toHaveBeenCalledTimes(3);

    // Over budget: even a correct code is refused, and not compared.
    const right = vi.fn(() => true);
    expect(await budget.attempt('app-a', 3, right)).toEqual({
      status: 'limited',
      retryAfterMs: WINDOW - 3000,
    });
    expect(await budget.attempt('app-a', 3, wrong)).toEqual({
      status: 'limited',
      retryAfterMs: WINDOW - 3000,
    });
    expect(right).not.toHaveBeenCalled();
    expect(wrong).toHaveBeenCalledTimes(3);

    // Another app keeps its own budget.
    expect(await budget.attempt('app-b', 3, wrong)).toEqual({ status: 'wrong' });
  });

  it('charges nothing for a correct code', async () => {
    const clock = new TestClock();
    const budget = new MemoryDoorBudget(clock.now, WINDOW);
    const right = vi.fn(() => true);
    for (let i = 0; i < 10; i++) {
      expect(await budget.attempt('app-a', 3, right)).toEqual({ status: 'match' });
    }
    expect(right).toHaveBeenCalledTimes(10);
    expect(budget.size).toBe(0);
    for (let i = 0; i < 3; i++) {
      expect(await budget.attempt('app-a', 3, () => false)).toEqual({ status: 'wrong' });
    }
    expect(await budget.attempt('app-a', 3, right)).toMatchObject({ status: 'limited' });
  });

  it('slides: a wrong code leaves the window exactly a window later', async () => {
    const clock = new TestClock();
    const budget = new MemoryDoorBudget(clock.now, 1000);
    expect(await budget.attempt('app-a', 2, () => false)).toEqual({ status: 'wrong' });
    clock.advance(400);
    expect(await budget.attempt('app-a', 2, () => false)).toEqual({ status: 'wrong' });
    clock.advance(599);
    expect(await budget.attempt('app-a', 2, () => true)).toEqual({
      status: 'limited',
      retryAfterMs: 1,
    });
    clock.advance(1);
    // The first wrong code is out; the refusal was not recorded.
    expect(await budget.attempt('app-a', 2, () => true)).toEqual({ status: 'match' });
    expect(await budget.attempt('app-a', 2, () => false)).toEqual({ status: 'wrong' });
    expect(await budget.attempt('app-a', 2, () => true)).toEqual({
      status: 'limited',
      retryAfterMs: 400,
    });
  });

  it('runs check, compare and record before returning (N2)', async () => {
    const clock = new TestClock();
    const budget = new MemoryDoorBudget(clock.now, WINDOW);
    // Two attempts started before either promise is awaited: the first
    // one's charge is already visible to the second.
    const first = budget.attempt('app-a', 1, () => false);
    const second = vi.fn(() => true);
    const next = budget.attempt('app-a', 1, second);
    expect(second).not.toHaveBeenCalled();
    expect(await first).toEqual({ status: 'wrong' });
    expect(await next).toEqual({ status: 'limited', retryAfterMs: WINDOW });
  });

  it('leaves nothing charged when the compare throws', async () => {
    const clock = new TestClock();
    const budget = new MemoryDoorBudget(clock.now, WINDOW);
    await expect(
      budget.attempt('app-a', 1, () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(budget.size).toBe(0);
  });

  it('clear forgets every app; size counts them', async () => {
    const clock = new TestClock();
    const budget = new MemoryDoorBudget(clock.now, WINDOW);
    await budget.attempt('app-a', 3, () => false);
    await budget.attempt('app-b', 3, () => false);
    expect(budget.size).toBe(2);
    budget.clear();
    expect(budget.size).toBe(0);
  });

  it('rejects a limit or window outside the caps, without comparing (#41 security S6)', async () => {
    const clock = new TestClock();
    const matches = vi.fn(() => true);
    for (const limit of [0, -1, 1.5, Number.NaN, MAX_JOIN_BUDGET_LIMIT + 1]) {
      await expect(
        new MemoryDoorBudget(clock.now).attempt('app-a', limit, matches),
      ).rejects.toThrow(RangeError);
    }
    for (const windowMs of [0, 0.5, MAX_JOIN_BUDGET_WINDOW_MS + 1]) {
      await expect(
        new MemoryDoorBudget(clock.now, windowMs).attempt('app-a', 1, matches),
      ).rejects.toThrow(RangeError);
    }
    expect(matches).not.toHaveBeenCalled();
  });
});

/** The wrong-door budget's key (#99 security DB1): the namespace is checked like every key part. */
describe('RedisKeys.appDoorBudget (#99 security DB1)', () => {
  const keys = new RedisKeys('sync');

  it('builds `ld:<namespace>`', () => {
    expect(keys.appDoorBudget('app-a')).toBe('sync:v1:ld:app-a');
  });

  it.each([
    '',
    ':',
    '*',
    '?',
    '[',
    ' ',
    'a:b',
    'a*',
    'a b',
    'a\n',
    '{a}',
    'é',
    'App',
    '-a',
    'a'.repeat(64),
  ])('rejects the namespace %j', (ns) => {
    expect(() => keys.appDoorBudget(ns)).toThrow(KeyPartError);
  });
});

describe('parseRefundReply (#99 security D5)', () => {
  it('accepts only the integers 0 and 1', () => {
    expect(() => parseRefundReply(1)).not.toThrow();
    expect(() => parseRefundReply(0)).not.toThrow();
    for (const reply of [2, -1, '1', '0', null, undefined, [], ['ok'], {}, true, 1n]) {
      expect(() => parseRefundReply(reply)).toThrow('door budget: unexpected refund reply');
    }
  });
});
