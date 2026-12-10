// #185 across instances and in Redis (ADR 0039, security C6, C8).
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { STALL_TOLERANT, type TestCluster, startCluster } from './helpers/cluster.js';
import { codesOf } from './helpers/groups.js';
import { describeRedis, inspector } from './helpers/redis.js';
import type { TestClient } from './helpers/test-client.js';
import { waitUntil } from './helpers/wait.js';

describeRedis('finished flags across instances (#185)', () => {
  vi.setConfig({ testTimeout: 30_000 });
  let inspect: Awaited<ReturnType<typeof inspector>>;
  let cluster: TestCluster | undefined;

  beforeAll(async () => {
    inspect = await inspector();
  });
  afterAll(() => {
    inspect.close();
  });
  afterEach(async () => {
    const prefix = cluster?.prefix;
    await cluster?.close();
    cluster = undefined;
    if (prefix !== undefined) await inspect.flush(prefix);
  });

  async function positionKey(prefix: string): Promise<string> {
    const keys = await inspect.keys(`${prefix}:v1:p`);
    expect(keys).toHaveLength(1);
    return (await inspect.client.get(keys[0]!))!;
  }

  async function lastCount(leader: TestClient, finished: number, total: number): Promise<void> {
    await waitUntil(() => {
      const last = leader.finishedCounts.at(-1);
      return last?.finished === finished && last.total === total;
    }, 5_000);
  }

  it('a member on B presses; the leader on A gets the count; a page move resets it', async () => {
    cluster = await startCluster(STALL_TOLERANT);
    const [a, b] = cluster.nodes;
    const leader = await a!.ts.connectReady();
    leader.send({ type: 'group.create', metadata: {} });
    const created = await leader.next('group.created', 5_000);
    const member = await b!.ts.connectReady();
    member.send({ type: 'group.joinByCode', ...codesOf(created.codes) });
    const joined = await member.next('group.joined', 5_000);
    expect(joined.finished).toEqual({ enabled: true, round: 0 });
    await lastCount(leader, 0, 1);

    member.send({ type: 'finished.set', finished: true, round: 0 });
    expect(await member.next('finished.ack', 5_000)).toMatchObject({ finished: true, round: 0 });
    await lastCount(leader, 1, 1);
    // Only the position key holds the flag; the document holds only the switch.
    const stored = JSON.parse(await positionKey(cluster.prefix)) as { finished: unknown };
    expect(stored.finished).toEqual({ round: 0, pids: [joined.participantId] });
    const docs = await inspect.keys(`${cluster.prefix}:v1:g`);
    for (const key of docs) {
      const text = (await inspect.client.get(key)) ?? '';
      expect(text).not.toContain('"pids"');
    }
    const ttl = await inspect.client.pTTL((await inspect.keys(`${cluster.prefix}:v1:p`))[0]!);
    expect(ttl).toBeGreaterThan(0);

    leader.send({ type: 'position.update', position: 2 });
    await leader.next('position.ack', 5_000);
    expect(await member.next('position.updated', 5_000)).toMatchObject({ finishedRound: 1 });
    await lastCount(leader, 0, 1);

    // A detach on B removes the flag from Redis (C8).
    member.send({ type: 'finished.set', finished: true, round: 1 });
    await member.next('finished.ack', 5_000);
    await lastCount(leader, 1, 1);
    await member.close();
    await lastCount(leader, 0, 0);
    expect(JSON.parse(await positionKey(cluster.prefix))).toMatchObject({
      finished: { round: 1, pids: [] },
    });

    // The flags go with the group.
    leader.send({ type: 'group.end' });
    await leader.next('group.ended', 5_000);
    await waitUntil(async () => (await inspect.keys(`${cluster!.prefix}:v1:p`)).length === 0);
  });
});
