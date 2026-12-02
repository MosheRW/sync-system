import type { JoinMethod } from '@mosherw/sync-system-protocol';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import * as codesModule from '../src/joins/codes.js';
import { MemoryDoorBudget } from '../src/joins/door-budget.js';
import { parseRedisSettings } from '../src/config/redis.js';
import { createLogger } from '../src/logging/logger.js';
import { StorageReplyError, StorageUnavailableError } from '../src/storage/errors.js';
import { type RedisLink, connectRedis } from '../src/storage/redis/connect.js';
import { RedisDoorBudget } from '../src/storage/redis/door-budget.js';
import { RedisDoorStates } from '../src/storage/redis/doors.js';
import { redisContext } from '../src/storage/redis/redis-storage.js';
import { JOIN_BUDGET } from '../src/storage/redis/scripts.js';
import { STALL_TOLERANT } from './helpers/cluster.js';
import { type JoinFields, codesOf } from './helpers/groups.js';
import {
  TEST_REDIS_URL,
  describeRedis,
  inspector,
  randomPrefix,
  testLink,
} from './helpers/redis.js';
import { TcpProxy } from './helpers/tcp-proxy.js';
import type { TestClient } from './helpers/test-client.js';
import {
  KEY_A,
  KEY_B,
  type StartOptions,
  TestClock,
  type TestServer,
  startTestServer,
} from './helpers/test-server.js';

vi.mock('../src/joins/codes.js', async (importOriginal) => {
  const actual = await importOriginal<typeof codesModule>();
  return { ...actual, doorCodeMatches: vi.fn(actual.doorCodeMatches) };
});

const ALL: JoinMethod[] = ['A', 'B', 'C', 'D'];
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

/** A door code that is not `join`'s (and not its group code). */
function wrongDoor(join: JoinFields): string {
  for (const candidate of ['000000', '000001', '000002']) {
    if (candidate !== join.doorCode && candidate !== join.joinCode) return candidate;
  }
  throw new Error('unreachable');
}

/** Sends one join attempt and returns the reply. */
async function attempt(client: TestClient, fields: object) {
  client.send({ type: 'group.joinByCode', reqId: 'a', ...fields });
  // A generous wait: this suite runs many round trips next to other Redis suites.
  return client.next(undefined, 10_000);
}

/** A method A group created on `ts`. */
async function createDoorGroup(ts: TestServer, apiKey = KEY_A) {
  const leader = await ts.connectReady(apiKey);
  leader.send({ type: 'group.create', metadata: {}, joinMethods: ['A'] });
  const created = await leader.next('group.created', 10_000);
  return { leader, created, join: codesOf(created.codes) };
}

/**
 * Two servers on one prefix (#99 AC1, security D1, DB3, DB8): the 60 wrong
 * door codes per app per minute are spent once over both, whichever
 * instance gets them. Fails if Redis mode still used a per-instance budget.
 */
describeRedis('the per-app wrong-door budget across instances (#99)', () => {
  let inspect: Awaited<ReturnType<typeof inspector>>;
  let prefix: string;
  const servers: TestServer[] = [];

  beforeAll(async () => {
    inspect = await inspector();
  });
  afterAll(() => {
    inspect.close();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const ts of servers.splice(0)) await ts.close();
    await inspect.flush(prefix);
  });

  async function start(options: StartOptions = {}): Promise<TestServer> {
    const ts = await startTestServer({
      redisPrefix: prefix,
      apps: [
        { namespace: 'app-a', apiKey: KEY_A, joinMethods: ALL, maxGroupSize: 100 },
        { namespace: 'app-b', apiKey: KEY_B, joinMethods: ALL },
      ],
      ...options,
    });
    servers.push(ts);
    return ts;
  }

  const doorKey = () => `${prefix}:v1:ld:app-a`;

  it('60 wrong door codes over two instances, then both refuse without comparing (AC1)', async () => {
    prefix = randomPrefix();
    const [a, b] = [await start(), await start()];
    const groups = [];
    for (let i = 0; i < 13; i++) groups.push(await createDoorGroup(i % 2 === 0 ? a : b));
    const last = groups[12]!;
    const matches = vi.mocked(codesModule.doorCodeMatches);

    // A correct door code is admitted and charges nothing.
    const joiner = await b.connectReady();
    expect((await attempt(joiner, last.join)).type).toBe('group.joined');
    expect(await inspect.client.exists(doorKey())).toBe(0);

    matches.mockClear();
    for (const [index, group] of groups.slice(0, 12).entries()) {
      // Groups 1-6 on A, 7-12 on B; a fresh connection per group (10 per connection).
      const client = await (index < 6 ? a : b).connectReady();
      for (let i = 0; i < 5; i++) {
        const reply = await attempt(client, { ...group.join, doorCode: wrongDoor(group.join) });
        expect(reply).toMatchObject({ type: 'error', code: 'DOOR_CODE_WRONG' });
      }
    }
    expect(matches).toHaveBeenCalledTimes(60);
    expect(await inspect.client.zCard(doorKey())).toBe(60);

    for (const ts of [a, b]) {
      const client = await ts.connectReady();
      const refused = await attempt(client, { ...last.join, doorCode: wrongDoor(last.join) });
      expect(refused).toMatchObject({
        type: 'error',
        reqId: 'a',
        code: 'RATE_LIMITED',
        message: 'Too many join attempts',
      });
      const wait = Number(
        (refused as { details?: { retryAfterMs?: unknown } }).details?.retryAfterMs,
      );
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(60_000);
    }
    // Over budget even the correct door code is refused, and not compared.
    const late = await b.connectReady();
    expect(await attempt(late, last.join)).toMatchObject({ code: 'RATE_LIMITED' });
    expect(matches).toHaveBeenCalledTimes(60);
    expect(await inspect.client.zCard(doorKey())).toBe(60);

    for (const ts of [a, b]) {
      const warnings = ts.logs
        .records()
        .filter((record) => record.event === 'door_failures_app_budget_exhausted');
      expect(warnings).toEqual([expect.objectContaining({ namespace: 'app-a' })]);
      expect(Object.keys(warnings[0]!).sort()).toEqual(
        ['event', 'hostname', 'level', 'msg', 'namespace', 'pid', 'time'].sort(),
      );
      for (const record of ts.logs.records()) {
        expect(Object.values(record)).not.toContain(last.join.doorCode);
      }
    }

    // Another app keeps its own budget.
    const other = await createDoorGroup(a, KEY_B);
    const otherClient = await b.connectReady(KEY_B);
    expect(
      await attempt(otherClient, { ...other.join, doorCode: wrongDoor(other.join) }),
    ).toMatchObject({ code: 'DOOR_CODE_WRONG' });
  }, 60_000);
});

/**
 * ADR 0014 and ADR 0025 by extension (#99 AC4, security DB2, DB4): a door
 * attempt whose budget step (the reservation or the refund) cannot reach
 * Redis closes with `1001` like any storage failure. Nothing is compared
 * without a reservation, nobody is admitted without a refund, and a reply
 * error stays INTERNAL_ERROR.
 */
describeRedis('a door attempt while the door budget fails (#99 ADR 0014, 0025)', () => {
  let inspect: Awaited<ReturnType<typeof inspector>>;
  let proxy: TcpProxy;
  let prefix: string;
  let link: RedisLink;
  let ts: TestServer | undefined;

  beforeAll(async () => {
    inspect = await inspector();
  });
  afterAll(() => {
    inspect.close();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    proxy.restore();
    await ts?.close();
    ts = undefined;
    await proxy.close();
    await inspect.flush(prefix);
  });

  async function start(): Promise<TestServer> {
    const target = new URL(TEST_REDIS_URL!);
    proxy = await TcpProxy.start(target.hostname, Number(target.port || 6379));
    const url = new URL(TEST_REDIS_URL!);
    url.hostname = '127.0.0.1';
    url.port = String(proxy.port);
    prefix = randomPrefix();
    const connected = await connectRedis(
      parseRedisSettings({
        REDIS_URL: url.toString(),
        REDIS_KEY_PREFIX: prefix,
        // The production command timeout (#152): the start-up INFO checks and
        // every commit run on it, so a short one fails a loaded host before the
        // test starts. The stall under test is a full stall, which any timeout ends.
        REDIS_COMMAND_TIMEOUT_MS: String(STALL_TOLERANT.commandTimeoutMs),
        // The connect itself is not under test (the stall comes later): room for a loaded host.
        REDIS_CONNECT_TIMEOUT_SECONDS: '5',
      })!,
      { logger: createLogger({ level: 'silent' }), nodeEnv: 'test' },
    );
    if (!connected.ok) throw new Error(connected.message);
    link = connected.link;
    ts = await startTestServer({
      redisPrefix: prefix,
      redisLink: link,
      apps: [
        { namespace: 'app-a', apiKey: KEY_A, joinMethods: ALL },
        { namespace: 'app-b', apiKey: KEY_B, joinMethods: ALL },
      ],
    });
    return ts;
  }

  const doorKey = () => `${prefix}:v1:ld:app-a`;

  /** Runs `before` ahead of the door reservation (JOIN_BUDGET on `ld:`); every other script runs as is. */
  function onReserve(before: () => void): void {
    const script = link.script.bind(link);
    vi.spyOn(link, 'script').mockImplementation(async (lua, keys, args) => {
      if (lua === JOIN_BUDGET && keys[0] === doorKey()) before();
      return script(lua, keys, args);
    });
  }

  /** Makes the door refund (`ZREM` on `ld:`) fail with `error`; every other command runs. */
  function failRefund(error: () => Error): void {
    const send = link.send.bind(link);
    vi.spyOn(link, 'send').mockImplementation((args) =>
      args[0] === 'ZREM' && args[1] === doorKey() ? Promise.reject(error()) : send(args),
    );
  }

  function expectNoDoorCode(server: TestServer, doorCode: string): void {
    for (const record of server.logs.records()) {
      expect(Object.values(record)).not.toContain(doorCode);
    }
  }

  function expectClosedLog(server: TestServer, doorCode: string): void {
    const closed = server.logs
      .records()
      .filter((record) => record.event === 'storage_unavailable_closed');
    expect(closed).toEqual([expect.objectContaining({ type: 'group.joinByCode' })]);
    expect(Object.keys(closed[0]!).sort()).toEqual(
      ['event', 'hostname', 'level', 'msg', 'pid', 'time', 'type'].sort(),
    );
    expectNoDoorCode(server, doorCode);
  }

  it('closes with 1001 when the reservation fails, and compares nothing', async () => {
    const server = await start();
    const group = await createDoorGroup(server);
    const matches = vi.mocked(codesModule.doorCodeMatches);
    matches.mockClear();
    const failure = vi.spyOn(RedisDoorStates.prototype, 'recordFailure');
    onReserve(() => {
      throw new StorageUnavailableError();
    });
    const client = await server.connectReady();
    client.send({ type: 'group.joinByCode', reqId: 'j', ...group.join });
    expect(await client.closed()).toMatchObject({ code: 1001 });
    expect(matches).not.toHaveBeenCalled();
    expect(failure).not.toHaveBeenCalled();
    expect(await inspect.client.exists(doorKey())).toBe(0);
    expectClosedLog(server, group.join.doorCode!);
  });

  it('answers INTERNAL_ERROR on a reservation reply error and compares nothing (security C8)', async () => {
    const server = await start();
    const group = await createDoorGroup(server);
    const matches = vi.mocked(codesModule.doorCodeMatches);
    matches.mockClear();
    onReserve(() => {
      throw new StorageReplyError('ERR');
    });
    const client = await server.connectReady();
    client.send({ type: 'group.joinByCode', reqId: 'j', ...group.join });
    expect(await client.next('error', 10_000)).toMatchObject({
      reqId: 'j',
      code: 'INTERNAL_ERROR',
    });
    expect(client.isClosed).toBe(false);
    expect(matches).not.toHaveBeenCalled();
    expect(link.state).toBe('connected');
  });

  it('closes with 1001 and admits nobody when the refund of a correct code fails (DB4)', async () => {
    const server = await start();
    const group = await createDoorGroup(server);
    const rosterBefore = group.leader.rosterFrames.length;
    failRefund(() => new StorageUnavailableError());
    const client = await server.connectReady();
    client.send({ type: 'group.joinByCode', reqId: 'j', ...group.join });
    expect(await client.closed()).toMatchObject({ code: 1001 });
    expect(client.pending).toBe(0);
    await group.leader.expectNoMessage(200);
    expect(group.leader.rosterFrames.length).toBe(rosterBefore);
    // The slot stays charged (fails conservative) and still expires.
    expect(await inspect.client.zCard(doorKey())).toBe(1);
    const ttl = await inspect.client.pTTL(doorKey());
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60_000);
    expectClosedLog(server, group.join.doorCode!);
  });

  it('answers INTERNAL_ERROR and admits nobody on a refund reply error (DB4)', async () => {
    const server = await start();
    const group = await createDoorGroup(server);
    const rosterBefore = group.leader.rosterFrames.length;
    failRefund(() => new StorageReplyError('ERR'));
    const client = await server.connectReady();
    client.send({ type: 'group.joinByCode', reqId: 'j', ...group.join });
    expect(await client.next('error', 10_000)).toMatchObject({
      reqId: 'j',
      code: 'INTERNAL_ERROR',
    });
    expect(client.isClosed).toBe(false);
    await group.leader.expectNoMessage(200);
    expect(group.leader.rosterFrames.length).toBe(rosterBefore);
  });

  it('closes with 1001 when Redis stops answering at the reservation (a real timeout)', async () => {
    const server = await start();
    const group = await createDoorGroup(server);
    const matches = vi.mocked(codesModule.doorCodeMatches);
    matches.mockClear();
    onReserve(() => {
      proxy.stall();
    });
    const client = await server.connectReady();
    client.send({ type: 'group.joinByCode', reqId: 'j', ...group.join });
    expect(await client.closed()).toMatchObject({ code: 1001 });
    expect(matches).not.toHaveBeenCalled();
    expectNoDoorCode(server, group.join.doorCode!);
  }, 20_000);
});
