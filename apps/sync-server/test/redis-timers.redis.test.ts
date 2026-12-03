import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { GroupLock } from '../src/groups/group-lock.js';
import { GroupTimers } from '../src/groups/group-timers.js';
import { type Logger, createLogger } from '../src/logging/logger.js';
import { StorageReplyError } from '../src/storage/errors.js';
import { LuaScript, type RedisLink, connectRedis } from '../src/storage/redis/connect.js';
import { RedisGroupStore } from '../src/storage/redis/group-store.js';
import { redisContext } from '../src/storage/redis/redis-storage.js';
import { CLAIM_DUE, RELEASE_CLAIM } from '../src/storage/redis/scripts.js';
import { RedisTimerBackend } from '../src/storage/redis/timers.js';
import { RedisWorkSource } from '../src/storage/redis/unit-of-work.js';
import { record } from './contracts/group-store.js';
import { timerBackendContract } from './contracts/timers.js';
import { faultyLink } from './helpers/faulty-link.js';
import { LogCapture } from './helpers/log-capture.js';
import { ManualScheduler } from './helpers/manual-scheduler.js';
import {
  describeRedis,
  inspector,
  randomPrefix,
  testLink,
  testRedisSettings,
} from './helpers/redis.js';
import { waitUntil } from './helpers/wait.js';

const G = 'T'.repeat(43);
const NOW = 1_767_225_600_000;
/** The lease end of a claim at NOW + 10 (TIMER_LEASE_MS). */
const LEASE_END = NOW + 10 + 30_000;

/** CLAIM_DUE as released before #151 (no claim token): an older instance during an upgrade. */
const OLD_CLAIM_DUE = new LuaScript(`
local due, live = KEYS[1], KEYS[2]
local tp, now, lease, limit, lgp = ARGV[1], ARGV[2], ARGV[3], tonumber(ARGV[4]), ARGV[5]
local expired = redis.call('ZRANGEBYSCORE', live, '-inf', '(' .. now, 'LIMIT', 0, limit)
for _, m in ipairs(expired) do
  local i = string.find(m, ':', 1, true)
  if i ~= nil then redis.call('ZREM', lgp .. string.sub(m, 1, i - 1), string.sub(m, i + 1)) end
  redis.call('ZREM', live, m)
end
local out = {#expired}
for _, m in ipairs(redis.call('ZRANGEBYSCORE', due, '-inf', now, 'LIMIT', 0, limit)) do
  local i = string.find(m, ':[^:]*$')
  if i == nil then
    redis.call('ZREM', due, m)
  else
    local data = redis.call('HGET', tp .. string.sub(m, 1, i - 1), string.sub(m, i + 1))
    if not data then
      redis.call('ZREM', due, m)
    else
      redis.call('ZADD', due, 'XX', lease, m)
      table.insert(out, m)
      table.insert(out, data)
    end
  end
end
return out
`);

const silent = (): Logger => createLogger({ level: 'silent' });

describeRedis('Redis timers (#35 AC7, AC12, ADR 0013, F13)', () => {
  let link: RedisLink;
  let inspect: Awaited<ReturnType<typeof inspector>>;
  /** Only the contract harness below uses this; every other test has its own local prefix. */
  let contractPrefix = randomPrefix();
  beforeAll(async () => {
    link = await testLink(randomPrefix());
    inspect = await inspector();
  });
  afterAll(async () => {
    inspect.close();
    await link.close();
  });
  // A spy left by a failed or timed-out test must not reach the next one.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function setup(
    logger = createLogger({ level: 'silent' }),
    options: {
      /** Another link for this backend (a faulty wrapper, a short timeout). */
      link?: RedisLink;
      /** A second instance on the same prefix, clock and group (ADR 0030 tests). */
      shared?: { prefix: string; scheduler: ManualScheduler };
    } = {},
  ) {
    const prefix = options.shared?.prefix ?? randomPrefix();
    const scheduler = options.shared?.scheduler ?? new ManualScheduler(NOW);
    const ctx = redisContext({
      link: options.link ?? link,
      keyPrefix: prefix,
      scheduler,
      logger,
      appOf: () => ({ maxSessionMinutes: 60 }) as never,
    });
    const work = new RedisWorkSource(ctx);
    const store = new RedisGroupStore(ctx, work);
    if (options.shared === undefined) await store.create(record({ id: G, createdAt: NOW }));
    const backend = new RedisTimerBackend(ctx, work, scheduler);
    const timers = new GroupTimers(backend);
    const lock = new GroupLock(work);
    const pending = new Set<Promise<unknown>>();
    const inTask = (step: () => void | Promise<void>): Promise<void> => {
      const run = lock.run('app-a', G, async () => {
        await store.get('app-a', G);
        await step();
      });
      pending.add(run);
      void run.finally(() => pending.delete(run));
      return run;
    };
    const settle = async () => {
      await backend.runDue();
      while (pending.size > 0) await Promise.all([...pending]);
    };
    return { prefix, scheduler, store, backend, timers, inTask, settle };
  }

  timerBackendContract('redis', {
    make: async () => {
      const { prefix, scheduler, timers, inTask, settle } = await setup();
      contractPrefix = prefix;
      return {
        timers,
        inTask,
        advance: async (ms: number) => {
          scheduler.advance(ms);
          await settle();
        },
        now: () => scheduler.now(),
      };
    },
    cleanup: () => inspect.flush(contractPrefix),
  });

  it('fires deadlines that passed while nothing ran, once (AC12)', async () => {
    const { prefix, scheduler, timers, inTask, backend, settle } = await setup();
    const fired: string[] = [];
    timers.on('frozenEnd', (_ns, _id, _data, claim) => {
      void inTask(() => {
        claim?.();
        fired.push('frozenEnd');
      });
    });
    await inTask(() => timers.arm('app-a', G, 'frozenEnd', NOW + 1000));
    backend.stop();
    // The server is "down": time passes with no wake-up.
    scheduler.time = NOW + 60_000;
    await settle();
    expect(fired).toEqual(['frozenEnd']);
    await settle();
    expect(fired).toEqual(['frozenEnd']);
    expect(await inspect.client.zCard(`${prefix}:v1:due`)).toBe(0);
    await inspect.flush(prefix);
  });

  it('runs a timer again after its lease when the handler failed', async () => {
    const { prefix, scheduler, timers, inTask, settle } = await setup();
    let calls = 0;
    timers.on('grace', (_ns, _id, _data, claim) => {
      calls += 1;
      if (calls === 1) return; // the handler never committed (crash)
      void inTask(() => claim?.());
    });
    await inTask(() => timers.arm('app-a', G, 'grace', NOW + 10, { term: 1, at: NOW + 10 }));
    scheduler.advance(10);
    await settle();
    expect(calls).toBe(1);
    scheduler.time += 29_000;
    await settle();
    expect(calls).toBe(1);
    scheduler.time += 2_000;
    await settle();
    expect(calls).toBe(2);
    expect(await inspect.client.zCard(`${prefix}:v1:due`)).toBe(0);
    await inspect.flush(prefix);
  });

  it('drops invalid timer data and keeps the group (C1)', async () => {
    const { prefix, scheduler, timers, inTask, store, settle } = await setup();
    const fired: string[] = [];
    timers.on('frozenEnd', () => fired.push('frozenEnd'));
    await inTask(() => timers.arm('app-a', G, 'frozenEnd', NOW + 10));
    await inspect.client.hSet(`${prefix}:v1:t:app-a:${G}`, 'frozenEnd', '{"at":"NaN"}');
    scheduler.advance(10);
    await settle();
    expect(fired).toEqual([]);
    expect(await inspect.client.zCard(`${prefix}:v1:due`)).toBe(0);
    expect(await store.get('app-a', G)).toBeDefined();
    await inspect.flush(prefix);
  });

  it('drops a timer with a negative at and keeps the group (C1, #164)', async () => {
    const { prefix, scheduler, timers, inTask, store, settle } = await setup();
    const fired: string[] = [];
    timers.on('frozenEnd', () => fired.push('frozenEnd'));
    await inTask(() => timers.arm('app-a', G, 'frozenEnd', NOW + 10));
    await inspect.client.hSet(`${prefix}:v1:t:app-a:${G}`, 'frozenEnd', '{"at":-5}');
    scheduler.advance(10);
    await settle();
    expect(fired).toEqual([]);
    expect(await inspect.client.zCard(`${prefix}:v1:due`)).toBe(0);
    expect(await store.get('app-a', G)).toBeDefined();
    await inspect.flush(prefix);
  });

  it('prunes due members of gone groups and live members past their end (F13)', async () => {
    const { prefix, scheduler, timers, inTask, settle } = await setup();
    await inTask(() => timers.arm('app-a', G, 'maxSession', NOW + 10));
    // The group's keys expired while the server was down.
    await inspect.client.del([`${prefix}:v1:t:app-a:${G}`, `${prefix}:v1:g:app-a:${G}`]);
    scheduler.time = NOW + 2 * 60 * 60_000;
    await settle();
    expect(await inspect.client.zCard(`${prefix}:v1:due`)).toBe(0);
    expect(await inspect.client.zCard(`${prefix}:v1:live`)).toBe(0);
    await inspect.flush(prefix);
  });

  it('keeps the timer hash and the due set no longer than the group (AC24)', async () => {
    const { prefix, timers, inTask } = await setup();
    await inTask(() => timers.arm('app-a', G, 'maxSession', NOW + 60 * 60_000));
    for (const key of [`${prefix}:v1:t:app-a:${G}`, `${prefix}:v1:due`]) {
      const ttl = await inspect.client.pTTL(key);
      expect(ttl, key).toBeGreaterThan(0);
      expect(ttl, key).toBeLessThanOrEqual(60 * 60_000 + 5000);
    }
    await inspect.flush(prefix);
  });
  /** `n` group IDs, distinct and of a group ID's length. */
  const ids = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) => String(from + i).padStart(43, '0'));

  /**
   * Seeds expired members of app-a in `live` and `lg:app-a` (end bound before NOW),
   * in one round trip whatever the size.
   */
  async function seedExpired(prefix: string, groupIds: string[]): Promise<void> {
    const replies = await inspect.client
      .multi()
      .zAdd(
        `${prefix}:v1:live`,
        groupIds.map((id, i) => ({ score: NOW - 1000 - i, value: `app-a:${id}` })),
      )
      .zAdd(
        `${prefix}:v1:lg:app-a`,
        groupIds.map((id, i) => ({ score: NOW - 1000 - i, value: id })),
      )
      .exec();
    expect(replies).toEqual([groupIds.length, groupIds.length]);
  }

  it('frees expired live members in bounded batches, whatever their shape (#47 AC2)', async () => {
    const prefix = randomPrefix();
    const live = `${prefix}:v1:live`;
    const lg = `${prefix}:v1:lg:app-a`;
    const expired = ids(5);
    await seedExpired(prefix, expired);
    // A member without ':' (removed from live only) and one still live.
    const [kept] = ids(1, 100);
    expect(
      await inspect.client
        .multi()
        .zAdd(live, [
          { score: NOW - 10, value: 'malformed' },
          { score: NOW + 60_000, value: `app-a:${kept}` },
        ])
        .zAdd(lg, { score: NOW + 60_000, value: kept! })
        .exec(),
    ).toEqual([2, 1]);
    const claim = () =>
      link.script(
        CLAIM_DUE,
        [`${prefix}:v1:due`, live],
        [`${prefix}:v1:t:`, String(NOW), String(NOW + 30_000), '2', `${prefix}:v1:lg:`],
      );
    const freed: number[] = [];
    for (;;) {
      const before = await inspect.client.zCard(live);
      const reply = (await claim()) as unknown[];
      expect(reply).toHaveLength(1);
      const count = Number(reply[0]);
      expect(count).toBeLessThanOrEqual(2);
      expect(await inspect.client.zCard(live)).toBe(before - count);
      freed.push(count);
      if (count === 0) break;
    }
    expect(freed).toEqual([2, 2, 2, 0]);
    expect(await inspect.client.zRange(live, 0, -1)).toEqual([`app-a:${kept}`]);
    expect(await inspect.client.zRange(lg, 0, -1)).toEqual([kept]);
    await inspect.flush(prefix);
  });

  for (const [count, calls] of [
    [2 * 64 + 1, 3],
    [64, 2],
  ] as const) {
    it(`frees a backlog of ${count} expired live members in one runDue (#47 AC2)`, async () => {
      // A command timeout is swallowed as `timer_poll_failed` (degraded mode, ADR 0014);
      // capture warnings so such a failure is named instead of showing a wrong call count.
      const capture = new LogCapture();
      const { prefix, backend } = await setup(
        createLogger({ level: 'warn', destination: capture }),
      );
      const live = `${prefix}:v1:live`;
      const lg = `${prefix}:v1:lg:app-a`;
      const liveBefore = await inspect.client.zRange(live, 0, -1);
      const lgBefore = await inspect.client.zRange(lg, 0, -1);
      await seedExpired(prefix, ids(count));
      const script = vi.spyOn(link, 'script');
      try {
        await backend.runDue();
        expect(capture.events()).toEqual([]);
        // One call per full batch, then one that frees less than a batch.
        expect(script.mock.calls.filter(([s]) => s === CLAIM_DUE)).toHaveLength(calls);
      } finally {
        script.mockRestore();
      }
      expect(await inspect.client.zRange(live, 0, -1)).toEqual(liveBefore);
      expect(await inspect.client.zRange(lg, 0, -1)).toEqual(lgBefore);
      await inspect.flush(prefix);
    });
  }

  it('tags each claimed timer with its claim token and deletes it with the timer (ADR 0030)', async () => {
    const { prefix, scheduler, timers, inTask, settle } = await setup();
    const hash = `${prefix}:v1:t:app-a:${G}`;
    let calls = 0;
    timers.on('grace', (_ns, _id, _data, claim) => {
      calls += 1;
      if (calls === 2) void inTask(() => claim?.());
    });
    timers.on('frozenEnd', (_ns, _id, _data, claim) => void inTask(() => claim?.()));
    await inTask(() => {
      timers.arm('app-a', G, 'grace', NOW + 10, { term: 1, at: NOW + 10 });
      timers.arm('app-a', G, 'frozenEnd', NOW + 10);
    });
    scheduler.advance(10);
    await settle();
    // Consumed: the timer and its token are gone.
    expect(await inspect.client.hExists(hash, 'frozenEnd')).toBeFalsy();
    expect(await inspect.client.hExists(hash, 'claim:frozenEnd')).toBeFalsy();
    // Not consumed (the handler never committed): still leased, with a token.
    expect(calls).toBe(1);
    const first = await inspect.client.hGet(hash, 'claim:grace');
    expect(first).toMatch(/^[A-Za-z0-9_-]{8}$/);
    expect(await inspect.client.zScore(`${prefix}:v1:due`, `app-a:${G}:grace`)).toBe(
      NOW + 10 + 30_000,
    );
    // Claimed again after the lease: a new token, then consumed with the timer.
    scheduler.time += 30_000;
    await settle();
    expect(calls).toBe(2);
    expect(await inspect.client.hGetAll(hash)).toEqual({});
    expect(await inspect.client.zCard(`${prefix}:v1:due`)).toBe(0);
    await inspect.flush(prefix);
  });

  it('deletes the claim token on clear and on a new arm (ADR 0030, security L1)', async () => {
    const { prefix, scheduler, timers, inTask, settle } = await setup();
    const hash = `${prefix}:v1:t:app-a:${G}`;
    timers.on('grace', () => undefined); // never commits: the lease stays
    timers.on('frozenEnd', () => undefined);
    await inTask(() => {
      timers.arm('app-a', G, 'grace', NOW + 10, { term: 1, at: NOW + 10 });
      timers.arm('app-a', G, 'frozenEnd', NOW + 10);
    });
    scheduler.advance(10);
    await settle();
    expect(await inspect.client.hExists(hash, 'claim:grace')).toBeTruthy();
    expect(await inspect.client.hExists(hash, 'claim:frozenEnd')).toBeTruthy();
    await inTask(() => {
      timers.clear('app-a', G, 'grace');
      timers.arm('app-a', G, 'frozenEnd', NOW + 60_000);
    });
    expect(await inspect.client.hKeys(hash)).toEqual(['frozenEnd']);
    expect(await inspect.client.zScore(`${prefix}:v1:due`, `app-a:${G}:frozenEnd`)).toBe(
      NOW + 60_000,
    );
    await inspect.flush(prefix);
  });

  describe('a claim whose reply was lost (#151 ADR 0030)', () => {
    const member = (kind: string) => `app-a:${G}:${kind}`;

    /**
     * A backend on a faulty link with a grace timer due at NOW + 10 (and
     * the `also` kinds at the same time) whose first claim reply is lost.
     */
    async function lostClaim(
      options: { also?: Array<'frozenEnd' | 'keepAlivePrompt'>; level?: 'warn' | 'debug' } = {},
    ) {
      const faulty = faultyLink(link);
      const capture = new LogCapture();
      const logger = createLogger({ level: options.level ?? 'warn', destination: capture });
      const s = await setup(logger, { link: faulty.link });
      const fired: Array<{ kind: string; at: number }> = [];
      for (const kind of ['grace', 'frozenEnd', 'keepAlivePrompt'] as const) {
        s.timers.on(kind, (_ns, _id, _data, claim) => {
          fired.push({ kind, at: s.scheduler.now() });
          void s.inTask(() => claim?.());
        });
      }
      await s.inTask(() => {
        s.timers.arm('app-a', G, 'grace', NOW + 10, { term: 1, at: NOW + 10 });
        for (const kind of options.also ?? []) s.timers.arm('app-a', G, kind, NOW + 10);
      });
      faulty.lose(CLAIM_DUE);
      s.scheduler.time = NOW + 10;
      await s.backend.runDue();
      const due = `${s.prefix}:v1:due`;
      const hash = `${s.prefix}:v1:t:app-a:${G}`;
      const token = faulty.calls.find((c) => c.script === CLAIM_DUE)!.args[5]!;
      // The claim ran, its reply was lost: nothing fired, the timer leased and tagged.
      expect(fired).toEqual([]);
      const warnings = capture.records().filter((r) => Number(r.level) >= 40);
      expect(warnings.map((r) => r.event)).toEqual(['timer_poll_failed']);
      expect(await inspect.client.zScore(due, member('grace'))).toBe(LEASE_END);
      expect(await inspect.client.hGet(hash, 'claim:grace')).toBe(token);
      return { ...s, faulty, capture, fired, due, hash, token };
    }

    it('fires the timer at the next poll, not after the lease, and once (AC2)', async () => {
      const s = await lostClaim({ level: 'debug' });
      // The link answers again: the next poll, at the same time, releases and fires.
      await s.settle();
      expect(s.fired).toEqual([{ kind: 'grace', at: NOW + 10 }]);
      expect(s.faulty.count(RELEASE_CLAIM)).toBe(1);
      expect(await inspect.client.zCard(s.due)).toBe(0);
      expect(await inspect.client.hGetAll(s.hash)).toEqual({});
      expect(s.capture.find('timer_claim_released')).toMatchObject({ count: 1 });
      // Logs carry counts only (#151 RC9).
      for (const secret of [s.token, G, String(LEASE_END)]) {
        expect(s.capture.text).not.toContain(secret);
      }
      // Nothing is left to release, and nothing fires again.
      s.scheduler.time += 60_000;
      await s.settle();
      expect(s.fired).toHaveLength(1);
      expect(s.faulty.count(RELEASE_CLAIM)).toBe(1);
      await inspect.flush(s.prefix);
    });

    it('releases only its own claim when another instance claimed in the same ms (AC2, AC19)', async () => {
      const a = await lostClaim();
      const b = await setup(silent(), { shared: { prefix: a.prefix, scheduler: a.scheduler } });
      const fired: string[] = [];
      let held: (() => void) | undefined;
      b.timers.on('frozenEnd', (_ns, _id, _data, claim) => {
        fired.push('b:frozenEnd');
        held = claim; // B's handler is still running
      });
      b.timers.on('grace', () => fired.push('b:grace'));
      // Y, due now, is claimed by B in the same ms as A's lost claim: the same lease end.
      await b.inTask(() => b.timers.arm('app-a', G, 'frozenEnd', NOW + 10));
      await b.backend.runDue();
      expect(fired).toEqual(['b:frozenEnd']);
      expect(await inspect.client.zScore(a.due, member('frozenEnd'))).toBe(LEASE_END);
      const tokenB = await inspect.client.hGet(a.hash, 'claim:frozenEnd');
      expect(tokenB).toBeTruthy();
      expect(tokenB).not.toBe(a.token);
      // A's link answers again: its poll releases X only, and fires it.
      await a.backend.runDue();
      expect(a.fired).toEqual([{ kind: 'grace', at: NOW + 10 }]);
      expect(await inspect.client.zScore(a.due, member('frozenEnd'))).toBe(LEASE_END);
      expect(await inspect.client.hGet(a.hash, 'claim:frozenEnd')).toBe(tokenB);
      await a.settle();
      await b.settle();
      // B's handler ends; nothing runs twice, even after the lease.
      await b.inTask(() => held?.());
      a.scheduler.time = LEASE_END + 1000;
      await a.settle();
      await b.settle();
      expect(fired).toEqual(['b:frozenEnd']);
      expect(a.fired).toEqual([{ kind: 'grace', at: NOW + 10 }]);
      expect(await inspect.client.zCard(a.due)).toBe(0);
      expect(await inspect.client.hGetAll(a.hash)).toEqual({});
      await inspect.flush(a.prefix);
    });

    for (const [name, at] of [
      ['later', NOW + 60_000],
      ['to the lease end', LEASE_END],
    ] as const) {
      it(`keeps a timer re-armed ${name} meanwhile, and fires it once then`, async () => {
        const s = await lostClaim();
        await s.inTask(() => s.timers.arm('app-a', G, 'grace', at, { term: 2, at }));
        await s.settle();
        expect(await inspect.client.zScore(s.due, member('grace'))).toBe(at);
        expect(s.fired).toEqual([]);
        s.scheduler.time = at - 1;
        await s.settle();
        expect(s.fired).toEqual([]);
        s.scheduler.time = at;
        await s.settle();
        s.scheduler.time = at + 60_000;
        await s.settle();
        expect(s.fired).toEqual([{ kind: 'grace', at }]);
        expect(await inspect.client.zCard(s.due)).toBe(0);
        await inspect.flush(s.prefix);
      });
    }

    for (const how of ['clear', 'clearGroup'] as const) {
      it(`moves nothing for a timer cleared meanwhile (${how})`, async () => {
        const s = await lostClaim();
        await s.inTask(() => {
          if (how === 'clear') s.timers.clear('app-a', G, 'grace');
          else s.timers.clearGroup('app-a', G);
        });
        await s.settle();
        expect(s.faulty.count(RELEASE_CLAIM)).toBe(1);
        expect(await inspect.client.zCard(s.due)).toBe(0);
        expect(await inspect.client.hGetAll(s.hash)).toEqual({});
        s.scheduler.time = LEASE_END + 1000;
        await s.settle();
        expect(s.fired).toEqual([]);
        await inspect.flush(s.prefix);
      });
    }

    it('retries a release that failed with the link down, then fires once', async () => {
      const s = await lostClaim();
      s.faulty.fail(RELEASE_CLAIM);
      await s.backend.runDue();
      expect(s.fired).toEqual([]);
      expect(s.capture.events()).toEqual(['timer_poll_failed', 'timer_poll_failed']);
      // The poll stopped before claiming.
      expect(s.faulty.count(CLAIM_DUE)).toBe(1);
      expect(await inspect.client.zScore(s.due, member('grace'))).toBe(LEASE_END);
      await s.settle();
      expect(s.fired).toEqual([{ kind: 'grace', at: NOW + 10 }]);
      expect(s.faulty.count(RELEASE_CLAIM)).toBe(2);
      s.scheduler.time = LEASE_END + 1000;
      await s.settle();
      expect(s.fired).toHaveLength(1);
      await inspect.flush(s.prefix);
    });

    it('drops the entry once the lease ended while the link stayed down (ADR 0013 path)', async () => {
      const s = await lostClaim();
      for (const step of [0, 1000, 15_000]) {
        s.faulty.fail(RELEASE_CLAIM);
        s.scheduler.time = NOW + 10 + step;
        await s.backend.runDue();
      }
      expect(s.fired).toEqual([]);
      expect(s.faulty.count(RELEASE_CLAIM)).toBe(3);
      s.scheduler.time = LEASE_END;
      await s.settle();
      expect(s.fired).toEqual([{ kind: 'grace', at: LEASE_END }]);
      // No release call for an entry whose lease ended.
      expect(s.faulty.count(RELEASE_CLAIM)).toBe(3);
      s.scheduler.time = LEASE_END + 60_000;
      await s.settle();
      expect(s.fired).toHaveLength(1);
      await inspect.flush(s.prefix);
    });

    it('drops the entry on a release reply error and still claims in that poll (security S1)', async () => {
      const s = await lostClaim();
      // Due now, armed after the lost claim: this poll must still claim it.
      await s.inTask(() => s.timers.arm('app-a', G, 'frozenEnd', NOW + 10));
      s.faulty.fail(RELEASE_CLAIM, new StorageReplyError('ERR'));
      await s.backend.runDue();
      expect(s.fired).toEqual([{ kind: 'frozenEnd', at: NOW + 10 }]);
      expect(s.capture.events()).toEqual(['timer_poll_failed', 'timer_release_failed']);
      expect(s.capture.text).not.toContain(s.token);
      await s.settle();
      expect(s.faulty.count(RELEASE_CLAIM)).toBe(1);
      expect(await inspect.client.zScore(s.due, member('grace'))).toBe(LEASE_END);
      // That claim waits for its lease, then fires once.
      s.scheduler.time = LEASE_END;
      await s.settle();
      s.scheduler.time = LEASE_END + 60_000;
      await s.settle();
      expect(s.fired).toEqual([
        { kind: 'frozenEnd', at: NOW + 10 },
        { kind: 'grace', at: LEASE_END },
      ]);
      await inspect.flush(s.prefix);
    });

    for (const value of [
      '{"at":"NaN"}',
      '{"at":NaN}',
      '{"at":Infinity}',
      '{"at":-Infinity}',
      '{"at":1e400}',
      '{"at":1.5}',
      '{"at":-5}',
      '{"at":9007199254740992}',
      '{"at":9007199254740994}',
      '{"at":{}}',
      '{}',
      '5',
      '[1]',
      'not json',
      undefined,
    ]) {
      it(`leaves an invalid stored timer (${value ?? 'missing'}) alone, without an error (security S2)`, async () => {
        const s = await lostClaim({ also: ['frozenEnd'] });
        if (value === undefined) await inspect.client.hDel(s.hash, 'grace');
        else await inspect.client.hSet(s.hash, 'grace', value);
        await s.backend.runDue();
        // The valid timer of the same claim is released and fired in this poll.
        expect(s.fired).toEqual([{ kind: 'frozenEnd', at: NOW + 10 }]);
        expect(s.capture.events()).toEqual(['timer_poll_failed']);
        expect(await inspect.client.zScore(s.due, member('grace'))).toBe(LEASE_END);
        expect(await inspect.client.hGet(s.hash, 'claim:grace')).toBe(s.token);
        // The script itself answers 0 for it.
        expect(
          await link.script(
            RELEASE_CLAIM,
            [s.due],
            [`${s.prefix}:v1:t:`, String(LEASE_END), s.token, '256'],
          ),
        ).toBe(0);
        // After its lease it is dropped (C1), never fired (a negative `at`
        // included, #164).
        s.scheduler.time = LEASE_END + 1000;
        await s.settle();
        await s.settle();
        expect(s.fired).toEqual([{ kind: 'frozenEnd', at: NOW + 10 }]);
        expect(await inspect.client.zCard(s.due)).toBe(0);
        await inspect.flush(s.prefix);
      });
    }

    it('fires once, after the lease, when the lost claim only ran after its release', async () => {
      // The claim did not run in time; it runs late, after the release
      // found nothing (the platform-dependent queued-command case).
      const faulty = faultyLink(link);
      const s = await setup(silent(), { link: faulty.link });
      const fired: number[] = [];
      s.timers.on('grace', (_ns, _id, _data, claim) => {
        fired.push(s.scheduler.now());
        void s.inTask(() => claim?.());
      });
      await s.inTask(() => s.timers.arm('app-a', G, 'grace', NOW + 10, { term: 1, at: NOW + 10 }));
      faulty.fail(CLAIM_DUE);
      s.scheduler.time = NOW + 10;
      await s.backend.runDue();
      const stale = faulty.calls.find((c) => c.script === CLAIM_DUE)!;
      faulty.after(RELEASE_CLAIM, async () => {
        // The same token and time: as if Redis ran the dropped command only now.
        await link.script(CLAIM_DUE, stale.keys, stale.args);
      });
      await s.settle();
      expect(faulty.count(RELEASE_CLAIM)).toBe(1);
      expect(fired).toEqual([]);
      expect(await inspect.client.zScore(`${s.prefix}:v1:due`, member('grace'))).toBe(LEASE_END);
      s.scheduler.time = LEASE_END - 1;
      await s.settle();
      expect(fired).toEqual([]);
      s.scheduler.time = LEASE_END;
      await s.settle();
      s.scheduler.time = LEASE_END + 60_000;
      await s.settle();
      expect(fired).toEqual([LEASE_END]);
      expect(faulty.count(RELEASE_CLAIM)).toBe(1);
      await inspect.flush(s.prefix);
    });

    it('leaves a same-ms claim of an older instance (no token) alone (mixed versions)', async () => {
      const s = await lostClaim();
      await s.inTask(() => s.timers.arm('app-a', G, 'frozenEnd', NOW + 10));
      const reply = (await link.script(
        OLD_CLAIM_DUE,
        [s.due, `${s.prefix}:v1:live`],
        [`${s.prefix}:v1:t:`, String(NOW + 10), String(LEASE_END), '64', `${s.prefix}:v1:lg:`],
      )) as unknown[];
      expect(reply[1]).toBe(member('frozenEnd'));
      const before = await inspect.client.hGetAll(s.hash);
      await s.backend.runDue();
      expect(s.fired).toEqual([{ kind: 'grace', at: NOW + 10 }]);
      expect(await inspect.client.zScore(s.due, member('frozenEnd'))).toBe(LEASE_END);
      const after = await inspect.client.hGetAll(s.hash);
      expect(after.frozenEnd).toBe(before.frozenEnd);
      expect(after['claim:frozenEnd']).toBeUndefined();
      await s.settle();
      expect(s.fired).toHaveLength(1);
      await inspect.flush(s.prefix);
    });

    it('leaves nothing of the group after it ends with a claim unanswered (AC24)', async () => {
      const s = await lostClaim({ also: ['frozenEnd'] });
      await s.inTask(() => s.timers.clearGroup('app-a', G));
      await s.store.delete('app-a', G);
      await s.settle();
      expect(s.fired).toEqual([]);
      for (const key of await inspect.keys(s.prefix)) {
        expect(key).not.toContain(G);
        const type = await inspect.client.type(key);
        let text = '';
        if (type === 'hash') text = JSON.stringify(await inspect.client.hGetAll(key));
        else if (type === 'zset') text = JSON.stringify(await inspect.client.zRange(key, 0, -1));
        else if (type === 'string') text = (await inspect.client.get(key)) ?? '';
        expect(text, key).not.toContain(G);
        expect(text, key).not.toContain('claim:');
      }
      await inspect.flush(s.prefix);
    });

    it('fires the rest of a claimed batch when an invalid timer cannot be dropped', async () => {
      const faulty = faultyLink(link);
      const capture = new LogCapture();
      const logger = createLogger({ level: 'warn', destination: capture });
      const s = await setup(logger, { link: faulty.link });
      const hash = `${s.prefix}:v1:t:app-a:${G}`;
      const fired: string[] = [];
      s.timers.on('grace', (_ns, _id, _data, claim) => {
        fired.push(`grace@${s.scheduler.now() - NOW}`);
        void s.inTask(() => claim?.());
      });
      s.timers.on('frozenEnd', () => fired.push('frozenEnd'));
      await s.inTask(() => {
        s.timers.arm('app-a', G, 'grace', NOW + 10, { term: 1, at: NOW + 10 });
        s.timers.arm('app-a', G, 'frozenEnd', NOW + 10);
      });
      // frozenEnd comes first in the claimed batch; its data is invalid and its drop fails.
      await inspect.client.hSet(hash, 'frozenEnd', '{"at":"NaN"}');
      faulty.failSend('ZREM');
      s.scheduler.time = NOW + 10;
      await s.backend.runDue();
      expect(fired).toEqual(['grace@10']);
      expect(capture.events()).toEqual(['store_document_invalid', 'timer_drop_failed']);
      // A reply was received: nothing to release, and nothing fires again.
      await s.settle();
      expect(faulty.count(RELEASE_CLAIM)).toBe(0);
      s.scheduler.time = LEASE_END + 1000;
      await s.settle();
      await s.settle();
      expect(fired).toEqual(['grace@10']);
      expect(await inspect.client.zCard(`${s.prefix}:v1:due`)).toBe(0);
      expect(faulty.count(RELEASE_CLAIM)).toBe(0);
      await inspect.flush(s.prefix);
    });

    it('fires the rest of the batch when a handler throws, and retries it after the lease (#151 RC1, #164)', async () => {
      const faulty = faultyLink(link);
      const capture = new LogCapture();
      const logger = createLogger({ level: 'warn', destination: capture });
      const s = await setup(logger, { link: faulty.link });
      const fired: string[] = [];
      let throws = true;
      s.timers.on('frozenEnd', (_ns, _id, _data, claim) => {
        fired.push(`frozenEnd@${s.scheduler.now() - NOW}`);
        if (throws) {
          throws = false;
          throw new Error('handler bug');
        }
        void s.inTask(() => claim?.());
      });
      s.timers.on('grace', (_ns, _id, _data, claim) => {
        fired.push(`grace@${s.scheduler.now() - NOW}`);
        void s.inTask(() => claim?.());
      });
      await s.inTask(() => {
        s.timers.arm('app-a', G, 'grace', NOW + 10, { term: 1, at: NOW + 10 });
        s.timers.arm('app-a', G, 'frozenEnd', NOW + 10);
      });
      s.scheduler.time = NOW + 10;
      await s.backend.runDue();
      // The throwing handler does not stop the batch: grace still fires.
      expect(fired).toEqual(['frozenEnd@10', 'grace@10']);
      expect(capture.events()).toEqual(['timer_fire_failed']);
      // The line names the kind only: no handler message, group id or token.
      const token = faulty.calls.find((c) => c.script === CLAIM_DUE)!.args[5]!;
      expect(capture.find('timer_fire_failed')).toMatchObject({ kind: 'frozenEnd' });
      expect(capture.text).not.toContain('handler bug');
      expect(capture.text).not.toContain(G);
      expect(capture.text).not.toContain(token);
      // The throwing timer is neither released nor acked: it stays leased
      // until the lease end (ADR 0013).
      await s.settle();
      s.scheduler.time = LEASE_END - 1;
      await s.settle();
      expect(faulty.count(RELEASE_CLAIM)).toBe(0);
      expect(fired).toEqual(['frozenEnd@10', 'grace@10']);
      s.scheduler.time = LEASE_END;
      await s.settle();
      s.scheduler.time = LEASE_END + 60_000;
      await s.settle();
      expect(fired).toEqual(['frozenEnd@10', 'grace@10', 'frozenEnd@30010']);
      expect(faulty.count(RELEASE_CLAIM)).toBe(0);
      expect(await inspect.client.zCard(`${s.prefix}:v1:due`)).toBe(0);
      await inspect.flush(s.prefix);
    });

    it('fires a timer once at the next poll after a real stall dropped its claim reply (C4)', async () => {
      // A real link with a 500 ms command timeout; this process stalls for
      // 900 ms right after the claim was written (architecture "Evidence" B).
      const prefix = randomPrefix();
      const capture = new LogCapture();
      const logger = createLogger({ level: 'warn', destination: capture });
      const connected = await connectRedis(
        testRedisSettings(prefix, { REDIS_COMMAND_TIMEOUT_MS: '500' }),
        { logger, nodeEnv: 'test' },
      );
      if (!connected.ok) throw new Error(connected.message);
      const real = connected.link;
      // The script is cached, so the claim is one command (no NOSCRIPT round trip).
      await inspect.client.scriptLoad(CLAIM_DUE.source);
      let stall = false;
      const stalling: RedisLink = {
        send: (args) => real.send(args),
        script(script, keys, args) {
          const reply = real.script(script, keys, args);
          if (stall && script === CLAIM_DUE) {
            stall = false;
            process.nextTick(() => {
              const end = Date.now() + 900;
              while (Date.now() < end) {
                // the event loop is blocked
              }
            });
          }
          return reply;
        },
        get state() {
          return real.state;
        },
        onState: (listener) => real.onState(listener),
        close: () => real.close(),
      };
      try {
        const s = await setup(logger, { link: stalling });
        const due = `${s.prefix}:v1:due`;
        const fired: number[] = [];
        s.timers.on('grace', (_ns, _id, _data, claim) => {
          fired.push(s.scheduler.now());
          void s.inTask(() => claim?.());
        });
        await s.inTask(() =>
          s.timers.arm('app-a', G, 'grace', NOW + 10, { term: 1, at: NOW + 10 }),
        );
        stall = true;
        s.scheduler.time = NOW + 10;
        await s.backend.runDue();
        expect(fired).toEqual([]);
        expect(capture.events()).toEqual(['redis_unreachable', 'timer_poll_failed']);
        // The claim ran in Redis: the timer is leased.
        expect(await inspect.client.zScore(due, `app-a:${G}:grace`)).toBe(LEASE_END);
        await waitUntil(() => real.state === 'connected', 10_000, 'the link to answer again');
        // One poll after the link is back, at the same (manual) time.
        await s.settle();
        expect(fired).toEqual([NOW + 10]);
        expect(await inspect.client.zCard(due)).toBe(0);
        s.scheduler.time = LEASE_END + 60_000;
        await s.settle();
        expect(fired).toEqual([NOW + 10]);
        await inspect.flush(s.prefix);
      } finally {
        await real.close();
      }
    }, 20_000);
  });
});
