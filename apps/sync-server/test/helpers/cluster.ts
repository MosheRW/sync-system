import { randomBytes } from 'node:crypto';
import { parseRedisSettings } from '../../src/config/redis.js';
import type { TokenSecrets, TokenSecretsInput } from '../../src/config/token-secret.js';
import { createLogger } from '../../src/logging/logger.js';
import { type RedisLink, connectRedis } from '../../src/storage/redis/connect.js';
import type { ClusterTimings } from '../../src/storage/redis/redis-storage.js';
import { TEST_REDIS_URL, randomPrefix } from './redis.js';
import { TcpProxy } from './tcp-proxy.js';
import { waitUntil } from './wait.js';
import { type StartOptions, type TestServer, startTestServer } from './test-server.js';

/**
 * Short several-instance timings for tests (#35 architecture 12.13): the
 * same ratios as the fixed ones (liveness > self-fence > heartbeat).
 */
export const FAST_TIMINGS: Partial<ClusterTimings> = {
  livenessMs: 1_500,
  heartbeatMs: 150,
  selfFenceMs: 1_000,
  leaseMs: 1_000,
  renewMs: 300,
  maxHoldMs: 3_000,
  waitMs: 1_000,
  sweepMs: 300,
};

/**
 * Timings that survive a load stall of up to ~2 s without closing the
 * sessions (#103, #112, #110, #150, #152). Production command timeout (2 s);
 * real-time windows 3x FAST_TIMINGS, same ratios. For the tests that do not
 * assert on the short windows themselves: multi-cluster AC6, AC16, AC18
 * take-back and last slot, AC18 create-if-absent, AC19, C11, C14 (AC24 takes
 * only the command timeout); multi-timers; multi-parking; all of
 * multi-delivery (C15 since #110, the rest since #150); all of
 * multi-approvals; multi-sweep clean stop, AC21 and C12 (#152). With their
 * own asserted windows on top (#152): multi-cluster AC18 fence (lease),
 * multi-sweep C13 (liveness, self-fence). Only the command timeout:
 * door-budget's failure describe and outage (#152).
 */
export const STALL_TOLERANT = {
  commandTimeoutMs: 2_000,
  redisTimings: {
    ...FAST_TIMINGS,
    livenessMs: 4_500,
    heartbeatMs: 500,
    selfFenceMs: 3_000,
    leaseMs: 3_000,
    renewMs: 900,
    maxHoldMs: 9_000,
    waitMs: 3_000,
  },
} satisfies ClusterOptions;

/** One instance of a test cluster, with its own TCP proxy to Redis (to partition it). */
export interface ClusterNode {
  ts: TestServer;
  proxy: TcpProxy;
  link: RedisLink;
}

export interface TestCluster {
  prefix: string;
  secrets: TokenSecrets | TokenSecretsInput;
  nodes: ClusterNode[];
  /** Starts one more instance on the same prefix. */
  add(): Promise<ClusterNode>;
  /**
   * Waits until every live instance's live-instance cache lists every
   * other one: each one renewed twice after this call (its first renewal's
   * reply, which holds the cache, is applied before the second starts).
   * Right after a start, a peer is not in the others' caches until their
   * next heartbeat, so its participants look disconnected to them.
   */
  converged(): Promise<void>;
  /** A clean stop of one instance (its stored attachments stay for the sweep). */
  stop(node: ClusterNode): Promise<void>;
  close(): Promise<void>;
}

export interface ClusterOptions extends Omit<StartOptions, 'redisPrefix' | 'redisLink'> {
  /** Instances to start (default 2). */
  size?: number;
  /** Options for the instance with this index only (e.g. a test hook). */
  perNode?: (index: number) => Partial<StartOptions>;
  /** Redis command timeout of every link (default 500 ms). */
  commandTimeoutMs?: number;
}

/**
 * N in-process servers on one random prefix (#35 architecture 12.17): one
 * token secret and apps config, each with its own Redis links through its
 * own TCP proxy and short timings. Clocks are real and not offset, like
 * several hosts with NTP.
 */
export async function startCluster(options: ClusterOptions = {}): Promise<TestCluster> {
  const { size = 2, perNode, commandTimeoutMs = 500, ...rest } = options;
  let started = 0;
  const prefix = randomPrefix();
  const secrets: TokenSecrets | TokenSecretsInput = rest.tokenSecrets ?? {
    current: randomBytes(32),
    source: 'env',
  };
  const nodes: ClusterNode[] = [];

  async function add(): Promise<ClusterNode> {
    const target = new URL(TEST_REDIS_URL!);
    const proxy = await TcpProxy.start(target.hostname, Number(target.port || 6379));
    const url = new URL(TEST_REDIS_URL!);
    url.hostname = '127.0.0.1';
    url.port = String(proxy.port);
    const connected = await connectRedis(
      parseRedisSettings({
        REDIS_URL: url.toString(),
        REDIS_KEY_PREFIX: prefix,
        REDIS_COMMAND_TIMEOUT_MS: String(commandTimeoutMs),
        // The production default: a healthy Redis under load can take over
        // 2 s to connect (#110). Only a deadline on a reachable Redis. The
        // start-up INFO checks after the connect run on the command timeout
        // above, so only a longer command timeout covers a stall there (#150).
        REDIS_CONNECT_TIMEOUT_SECONDS: '10',
      })!,
      { logger: createLogger({ level: 'silent' }), nodeEnv: 'test' },
    );
    if (!connected.ok) throw new Error(connected.message);
    const index = started++;
    const ts = await startTestServer({
      now: Date.now,
      redisTimings: FAST_TIMINGS,
      ...rest,
      ...perNode?.(index),
      tokenSecrets: secrets,
      redisPrefix: prefix,
      redisLink: connected.link,
    });
    const node = { ts, proxy, link: connected.link };
    nodes.push(node);
    return node;
  }

  for (let i = 0; i < size; i++) await add();

  return {
    prefix,
    secrets,
    nodes,
    add,
    async converged() {
      const link = nodes[0]!.link;
      const key = `${prefix}:v1:insts`;
      const [seconds, micros] = (await link.send(['TIME'])) as [string, string];
      const livenessMs = { ...FAST_TIMINGS, ...rest.redisTimings }.livenessMs!;
      const base = Number(seconds) * 1000 + Math.floor(Number(micros) / 1000) + livenessMs;
      // The live instances (deadline not passed).
      const ids = (await link.send([
        'ZRANGE',
        key,
        String(base - livenessMs),
        '+inf',
        'BYSCORE',
      ])) as string[];
      const seen = new Map<string, number[]>(ids.map((id) => [id, []]));
      await waitUntil(
        async () => {
          for (const [id, scores] of seen) {
            const score = Number(await link.send(['ZSCORE', key, id]));
            if (score > base && !scores.includes(score)) scores.push(score);
          }
          return [...seen.values()].every((scores) => scores.length >= 2);
        },
        10_000,
        'every instance cache',
      );
    },
    async stop(node) {
      nodes.splice(nodes.indexOf(node), 1);
      // The server closes its sockets with 1001 itself (no disconnect rules).
      await node.ts.server.close();
      await node.proxy.close();
    },
    async close() {
      for (const node of nodes.splice(0)) {
        node.proxy.restore();
        await node.ts.close();
        await node.proxy.close();
      }
    },
  };
}
