// #185: the finished button end to end on one server (ADR 0039, security
// C2-C6, Gate 2 F1).
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { InMemoryGroupStore } from '../src/groups/in-memory-group-store.js';
import {
  FINISHED_COUNT_INTERVAL_MS,
  FINISHED_GROUP_WINDOW_MS,
  FINISHED_SET_WINDOW_MS,
  FINISHED_SETS_PER_CONNECTION_PER_WINDOW,
  FINISHED_SETS_PER_GROUP_PER_WINDOW,
} from '../src/limits/constants.js';
import { createGroupWithMembers, resumeWith } from './helpers/groups.js';
import { ManualScheduler } from './helpers/manual-scheduler.js';
import type { TestClient } from './helpers/test-client.js';
import { KEY_A, type TestServer, startTestServer } from './helpers/test-server.js';

let ts: TestServer | undefined;
/** The clock of the server started by `start()`. */
let clock: ManualScheduler | undefined;

afterEach(async () => {
  await ts?.close();
  ts = undefined;
});

async function start(members: number, logLevel?: 'trace') {
  const scheduler = new ManualScheduler();
  clock = scheduler;
  const store = new InMemoryGroupStore();
  ts = await startTestServer({ scheduler, store, ...(logLevel ? { logLevel } : {}) });
  const group = await createGroupWithMembers(ts, members);
  return { scheduler, store, ts, group };
}

async function press(member: TestClient, finished: boolean, round = 0, reqId = 'f') {
  member.send({ type: 'finished.set', reqId, finished, round });
  return member.next();
}

/**
 * The leader's latest count, once a held-back count was sent (one interval
 * later) and the frames already sent have arrived.
 */
async function latestCount(leader: TestClient) {
  await leader.expectNoMessage(30);
  clock?.advance(FINISHED_COUNT_INTERVAL_MS);
  await leader.expectNoMessage(60);
  return leader.finishedCounts.at(-1);
}

describe('member press (#185)', () => {
  it('sets and clears the own flag, answered with the server values', async () => {
    const { group, store } = await start(2);
    const [a] = group.members;
    expect(await press(a!, true)).toEqual({
      type: 'finished.ack',
      reqId: 'f',
      groupId: group.groupId,
      finished: true,
      round: 0,
    });
    expect((await store.get('app-a', group.groupId))!.finished.pids).toEqual([group.memberIds[0]]);
    expect(await latestCount(group.leader)).toEqual({
      type: 'finished.count',
      groupId: group.groupId,
      finished: 1,
      total: 2,
    });
    expect(await press(a!, false)).toMatchObject({ type: 'finished.ack', finished: false });
    expect(await latestCount(group.leader)).toMatchObject({ finished: 0, total: 2 });
  });

  it('pressing the same value again changes nothing and sends no count', async () => {
    const { group } = await start(1);
    await press(group.members[0]!, true);
    await latestCount(group.leader);
    const before = group.leader.finishedCounts.length;
    expect(await press(group.members[0]!, true)).toMatchObject({ finished: true, round: 0 });
    await group.leader.expectNoMessage(60);
    expect(group.leader.finishedCounts).toHaveLength(before);
  });

  it('a press for another round changes nothing and gets the current round (C4)', async () => {
    const { group, store } = await start(1);
    for (const round of [1, 7]) {
      expect(await press(group.members[0]!, true, round)).toMatchObject({
        type: 'finished.ack',
        finished: false,
        round: 0,
      });
    }
    expect((await store.get('app-a', group.groupId))!.finished.pids).toEqual([]);
  });

  it('never shows a member a count, an ID or another member state (C6)', async () => {
    const { group } = await start(2);
    const [a, b] = group.members;
    await press(a!, true);
    await press(b!, true);
    await group.leader.expectNoMessage(60);
    for (const member of [a!, b!]) {
      expect(member.finishedCounts).toEqual([]);
      for (const frame of member.received) {
        const text = JSON.stringify(frame);
        expect(text).not.toContain(group.memberIds[member === a ? 1 : 0]);
      }
    }
    for (const frame of group.leader.received.filter((f) => f.type.startsWith('finished.'))) {
      expect(Object.keys(frame).sort()).toEqual(['finished', 'groupId', 'total', 'type']);
    }
  });
});

describe('who may press (#185, C2)', () => {
  it('the leader gets NOT_ALLOWED and no flag is set', async () => {
    const { group, store } = await start(1);
    expect(await press(group.leader, true)).toEqual({
      type: 'error',
      reqId: 'f',
      code: 'NOT_ALLOWED',
      message: 'The leader has no finished button',
    });
    expect((await store.get('app-a', group.groupId))!.finished.pids).toEqual([]);
  });

  it('a connection not in a group gets NOT_IN_GROUP', async () => {
    const { ts: server } = await start(0);
    const loner = await server.connectReady();
    expect(await press(loner, true)).toMatchObject({ code: 'NOT_IN_GROUP' });
  });

  it('a member who left gets NOT_IN_GROUP', async () => {
    const { group } = await start(1);
    group.members[0]!.send({ type: 'group.leave' });
    await group.members[0]!.next('group.left');
    expect(await press(group.members[0]!, true)).toMatchObject({ code: 'NOT_IN_GROUP' });
  });

  it('a member waiting for approval gets NOT_IN_GROUP; nothing changes (C2)', async () => {
    const store = new InMemoryGroupStore();
    clock = new ManualScheduler();
    ts = await startTestServer({
      scheduler: clock,
      store,
      apps: [{ namespace: 'app-a', apiKey: KEY_A, joinMethods: ['A', 'B', 'C', 'D'] }],
    });
    const group = await createGroupWithMembers(ts, 0, { joinMethods: ['B'] });
    const joiner = await ts.connectReady();
    joiner.send({ type: 'group.joinByCode', joinCode: group.join.joinCode });
    const pending = await joiner.next('join.pending');
    await group.leader.next('join.requested');
    await latestCount(group.leader);
    const counts = group.leader.finishedCounts.length;
    const before = await store.get('app-a', group.groupId);
    expect(await press(joiner, true)).toMatchObject({ type: 'error', code: 'NOT_IN_GROUP' });
    expect(await store.get('app-a', group.groupId)).toEqual(before);
    await latestCount(group.leader);
    expect(group.leader.finishedCounts).toHaveLength(counts);
    // Once approved, the same connection can press: the refusal was the wait.
    group.leader.send({ type: 'join.approve', requestId: pending.requestId });
    await joiner.next('group.joined');
    expect(await press(joiner, true)).toMatchObject({ type: 'finished.ack', finished: true });
  });

  it('a member waiting for its leader gets NOT_IN_GROUP; nothing changes (C2)', async () => {
    const tokenSecrets = { current: randomBytes(32), source: 'env' as const };
    ts = await startTestServer({ tokenSecrets });
    const group = await createGroupWithMembers(ts, 1);
    await ts.close();
    const store = new InMemoryGroupStore();
    ts = await startTestServer({ tokenSecrets, store });
    const { client: parked, reply } = await resumeWith(ts, group.memberTokens[0]);
    expect(reply).toMatchObject({ type: 'group.waiting', groupId: group.groupId });
    expect(await press(parked, true)).toMatchObject({ type: 'error', code: 'NOT_IN_GROUP' });
    // No record was created or written by the press.
    expect(await store.get('app-a', group.groupId)).toBeUndefined();
    const { client: leader } = await resumeWith(ts, group.leaderToken, { metadata: { m: 1 } });
    await parked.next('group.joined');
    expect((await store.get('app-a', group.groupId))!.finished.pids).toEqual([]);
    await leader.expectNoMessage(60);
    expect(leader.finishedCounts.every((c) => c.finished === 0)).toBe(true);
  });

  it('ignores a participant ID in the message: only the own flag changes', async () => {
    const { group, store } = await start(2);
    group.members[0]!.send({
      type: 'finished.set',
      finished: true,
      round: 0,
      participantId: group.memberIds[1],
    });
    await group.members[0]!.next('finished.ack');
    expect((await store.get('app-a', group.groupId))!.finished.pids).toEqual([group.memberIds[0]]);
  });
});

describe('press limits (#185, C3, Gate 2 F1)', () => {
  it('answers the 11th press in 10 s with RATE_LIMITED and only retryAfterMs', async () => {
    const { group, scheduler } = await start(1);
    const member = group.members[0]!;
    for (let i = 0; i < FINISHED_SETS_PER_CONNECTION_PER_WINDOW; i++) {
      expect(await press(member, i % 2 === 0)).toMatchObject({ type: 'finished.ack' });
    }
    const limited = await press(member, true);
    expect(limited).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });
    expect(limited.type === 'error' && Object.keys(limited.details ?? {})).toEqual([
      'retryAfterMs',
    ]);
    scheduler.advance(FINISHED_SET_WINDOW_MS);
    expect(await press(member, true)).toMatchObject({ type: 'finished.ack', finished: true });
  });

  it('caps presses per group per second before the lock', async () => {
    const { group, scheduler, store } = await start(3);
    const replies = [];
    for (let i = 0; i < 3; i++) {
      for (const member of group.members) {
        // 3 members x 7 presses = 21 within one second.
        for (let j = 0; j < (i === 2 ? 1 : 3); j++) replies.push(await press(member, j % 2 === 0));
      }
    }
    const acks = replies.filter((r) => r.type === 'finished.ack');
    const limited = replies.filter((r) => r.type === 'error');
    expect(acks).toHaveLength(FINISHED_SETS_PER_GROUP_PER_WINDOW);
    expect(limited).toHaveLength(replies.length - FINISHED_SETS_PER_GROUP_PER_WINDOW);
    for (const error of limited) {
      expect(error).toMatchObject({ code: 'RATE_LIMITED' });
      expect(error.type === 'error' && Object.keys(error.details ?? {})).toEqual(['retryAfterMs']);
    }
    scheduler.advance(FINISHED_GROUP_WINDOW_MS);
    expect(await press(group.members[0]!, true)).toMatchObject({ type: 'finished.ack' });
    expect((await store.get('app-a', group.groupId))!.finished.round).toBe(0);
  });

  it('a leader position.update is answered while every member presses at full rate', async () => {
    const { group } = await start(20);
    for (const member of group.members) {
      for (let i = 0; i < FINISHED_SETS_PER_CONNECTION_PER_WINDOW; i++) {
        member.send({ type: 'finished.set', finished: i % 2 === 0, round: 0 });
      }
    }
    group.leader.send({ type: 'position.update', reqId: 'p', position: 1 });
    expect(await group.leader.next('position.ack', 5000)).toMatchObject({ reqId: 'p' });
  });
});

describe('reset on page moves (#185, ADR 0039 B3)', () => {
  it('a position.update clears every flag, raises the round and shows 0/T', async () => {
    const { group, store } = await start(2);
    const [a, b] = group.members;
    await press(a!, true);
    await press(b!, true);
    expect(await latestCount(group.leader)).toMatchObject({ finished: 2, total: 2 });
    group.leader.send({ type: 'position.update', position: { page: 2 } });
    await group.leader.next('position.ack');
    for (const member of [a!, b!]) {
      expect(await member.next('position.updated')).toMatchObject({ finishedRound: 1 });
    }
    expect(await latestCount(group.leader)).toMatchObject({ finished: 0, total: 2 });
    expect((await store.get('app-a', group.groupId))!.finished).toEqual({
      enabled: true,
      round: 1,
      pids: [],
    });
    // The old round no longer counts; the new one does.
    expect(await press(a!, true, 0)).toMatchObject({ finished: false, round: 1 });
    expect(await press(a!, true, 1)).toMatchObject({ finished: true, round: 1 });
  });

  it('keepFinished: true keeps the flags and the round', async () => {
    const { group, store } = await start(1);
    await press(group.members[0]!, true);
    group.leader.send({ type: 'position.update', position: { page: 1, n: 2 }, keepFinished: true });
    await group.leader.next('position.ack');
    expect(await group.members[0]!.next('position.updated')).toMatchObject({ finishedRound: 0 });
    expect((await store.get('app-a', group.groupId))!.finished.pids).toEqual([group.memberIds[0]]);
  });

  it('returning to a page starts from 0 (a new round)', async () => {
    const { group, store } = await start(1);
    for (const page of [2, 1]) {
      await press(group.members[0]!, true, page === 2 ? 0 : 1);
      group.leader.send({ type: 'position.update', position: { page } });
      await group.leader.next('position.ack');
      await group.members[0]!.next('position.updated');
    }
    expect((await store.get('app-a', group.groupId))!.finished).toMatchObject({
      round: 2,
      pids: [],
    });
  });

  it('a press racing a page move is never carried over', async () => {
    const { group, store } = await start(1);
    const member = group.members[0]!;
    group.leader.send({ type: 'position.update', position: { page: 2 } });
    member.send({ type: 'finished.set', reqId: 'late', finished: true, round: 0 });
    await group.leader.next('position.ack');
    expect(await member.next('position.updated')).toMatchObject({ finishedRound: 1 });
    expect(await member.next('finished.ack')).toMatchObject({ finished: false, round: 1 });
    expect((await store.get('app-a', group.groupId))!.finished.pids).toEqual([]);
  });
});

describe('disconnect and reconnect (#185)', () => {
  it('a member who disconnects loses the flag; on resume it is unpressed', async () => {
    const { group, store, ts: server } = await start(2);
    await press(group.members[0]!, true);
    await group.members[0]!.close();
    await waitFor(
      async () => (await store.get('app-a', group.groupId))!.participantIds.length === 2,
    );
    expect((await store.get('app-a', group.groupId))!.finished.pids).toEqual([]);
    const resumed = await server.connectReady();
    resumed.send({ type: 'group.resume', token: group.memberTokens[0] });
    expect(await resumed.next('group.joined')).toMatchObject({
      finished: { enabled: true, round: 0 },
    });
    expect(await press(resumed, true)).toMatchObject({ finished: true });
  });

  it('a member that resumes on a new socket while attached starts unpressed', async () => {
    const { group, store, ts: server } = await start(1);
    await press(group.members[0]!, true);
    const again = await server.connectReady();
    again.send({ type: 'group.resume', token: group.memberTokens[0] });
    await again.next('group.joined');
    expect((await store.get('app-a', group.groupId))!.finished.pids).toEqual([]);
  });

  it('a late joiner starts unpressed and gets the current round', async () => {
    const { group, ts: server } = await start(1);
    group.leader.send({ type: 'position.update', position: { page: 3 } });
    await group.leader.next('position.ack');
    const late = await server.connectReady();
    late.send({ type: 'group.joinByCode', ...group.join });
    expect(await late.next('group.joined')).toMatchObject({
      finished: { enabled: true, round: 1 },
    });
  });
});

async function waitFor(check: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('condition not met');
}

async function toggle(leader: TestClient, on: boolean, reqId = 's') {
  leader.send({ type: on ? 'finished.enable' : 'finished.disable', reqId });
  return leader.next();
}

describe('the leader switch (#185, C5)', () => {
  it('is on by default and in the leader state', async () => {
    const { group, store } = await start(0);
    expect((await store.get('app-a', group.groupId))!.finished.enabled).toBe(true);
    group.leader.send({ type: 'finished.disable' });
    await group.leader.next('finished.changed');
    const created = group.leader.received.find((f) => f.type === 'group.created');
    expect(created?.type === 'group.created' && created.state.finishedEnabled).toBe(true);
  });

  it('off clears the flags, tells members, ignores presses; on starts from 0', async () => {
    const { group, store } = await start(2);
    const [a, b] = group.members;
    await press(a!, true);
    await latestCount(group.leader);
    expect(await toggle(group.leader, false)).toEqual({
      type: 'finished.changed',
      reqId: 's',
      groupId: group.groupId,
      enabled: false,
      round: 1,
    });
    for (const member of [a!, b!]) {
      expect(await member.next('finished.changed')).toEqual({
        type: 'finished.changed',
        groupId: group.groupId,
        enabled: false,
        round: 1,
      });
    }
    expect((await store.get('app-a', group.groupId))!.finished).toEqual({
      enabled: false,
      round: 1,
      pids: [],
    });
    const counts = group.leader.finishedCounts.length;
    expect(await press(a!, true, 1)).toMatchObject({ type: 'finished.ack', finished: false });
    await group.leader.expectNoMessage(60);
    expect(group.leader.finishedCounts).toHaveLength(counts);
    // A no-op still replies.
    expect(await toggle(group.leader, false)).toMatchObject({ enabled: false, round: 1 });
    expect(await toggle(group.leader, true)).toMatchObject({ enabled: true, round: 2 });
    expect(await a!.next('finished.changed')).toMatchObject({ enabled: true, round: 2 });
    expect(await latestCount(group.leader)).toMatchObject({ finished: 0, total: 2 });
  });

  it('a member gets NOT_LEADER; the switch is limited per group', async () => {
    const { group } = await start(1);
    expect(await toggle(group.members[0]!, false)).toMatchObject({
      code: 'NOT_LEADER',
      message: 'Only the leader can turn off the finished button',
    });
    const replies = [];
    for (let i = 0; i < 11; i++) replies.push(await toggle(group.leader, i % 2 === 1));
    expect(replies.slice(0, 10).every((r) => r.type === 'finished.changed')).toBe(true);
    expect(replies[10]).toMatchObject({ code: 'RATE_LIMITED' });
    expect(replies[10]!.type === 'error' && Object.keys(replies[10].details ?? {})).toEqual([
      'retryAfterMs',
    ]);
  });

  it('survives a handoff and a leader resume', async () => {
    const { group, scheduler, ts: server } = await start(1);
    await toggle(group.leader, false);
    await group.members[0]!.next('finished.changed');
    await group.leader.close();
    await group.members[0]!.next('leader.offline');
    scheduler.advance(30_000);
    const granted = await group.members[0]!.next('leader.granted');
    expect(granted.state.finishedEnabled).toBe(false);
    const back = await server.connectReady();
    back.send({ type: 'group.resume', token: granted.token });
    const resumed = await back.next('group.resumed');
    expect(resumed.state.finishedEnabled).toBe(false);
  });
});

describe('recreation keeps the switch (#185, C11)', () => {
  it('honours finishedEnabled only when a leader recreates a missing group', async () => {
    const secrets = { current: randomBytes(32), source: 'env' as const };
    const store = new InMemoryGroupStore();
    ts = await startTestServer({ tokenSecrets: secrets, store });
    const group = await createGroupWithMembers(ts, 1);
    // A live group: the field never overrides the live state.
    const live = await resumeWith(ts, group.leaderToken, { finishedEnabled: false });
    expect(live.reply).toMatchObject({ type: 'group.resumed', state: { finishedEnabled: true } });
    await ts.close();
    const fresh = new InMemoryGroupStore();
    ts = await startTestServer({ tokenSecrets: secrets, store: fresh });
    // A member's field is ignored: it only waits.
    const member = await resumeWith(ts, group.memberTokens[0], { finishedEnabled: true });
    expect(member.reply).toMatchObject({ type: 'group.waiting' });
    const { reply } = await resumeWith(ts, group.leaderToken, {
      metadata: {},
      finishedEnabled: false,
    });
    expect(reply).toMatchObject({
      type: 'group.resumed',
      recreated: true,
      state: { finishedEnabled: false },
    });
    expect((await fresh.get('app-a', group.groupId))!.finished).toEqual({
      enabled: false,
      round: 0,
      pids: [],
    });
    expect(await member.client.next('group.joined')).toMatchObject({
      finished: { enabled: false, round: 0 },
    });
  });
});

describe('counts to the leader (#185, C6, C10)', () => {
  it('a member who disconnects lowers both numbers; a late joiner raises the total', async () => {
    const { group, ts: server } = await start(2);
    await press(group.members[0]!, true);
    await press(group.members[1]!, true);
    expect(await latestCount(group.leader)).toMatchObject({ finished: 2, total: 2 });
    await group.members[0]!.close();
    expect(await latestCount(group.leader)).toMatchObject({ finished: 1, total: 1 });
    const late = await server.connectReady();
    late.send({ type: 'group.joinByCode', ...group.join });
    await late.next('group.joined');
    expect(await latestCount(group.leader)).toMatchObject({ finished: 1, total: 2 });
  });

  it('a burst of presses gives one count at once and one trailing count', async () => {
    const { group } = await start(3);
    await latestCount(group.leader);
    // The last count left over an interval ago: the next change goes at once.
    clock!.advance(FINISHED_COUNT_INTERVAL_MS);
    const before = group.leader.finishedCounts.length;
    for (const member of group.members) await press(member, true);
    await group.leader.expectNoMessage(30);
    expect(group.leader.finishedCounts.slice(before)).toHaveLength(1);
    clock!.advance(FINISHED_COUNT_INTERVAL_MS);
    await group.leader.expectNoMessage(30);
    const sent = group.leader.finishedCounts.slice(before);
    expect(sent).toHaveLength(2);
    expect(sent.at(-1)).toMatchObject({ finished: 3, total: 3 });
  });

  it('sends no count while off', async () => {
    const { group, ts: server } = await start(1);
    await toggle(group.leader, false);
    await latestCount(group.leader);
    const before = group.leader.finishedCounts.length;
    const late = await server.connectReady();
    late.send({ type: 'group.joinByCode', ...group.join });
    await late.next('group.joined');
    await latestCount(group.leader);
    expect(group.leader.finishedCounts).toHaveLength(before);
  });

  it('a resuming leader and a new leader get the current count', async () => {
    const { group, scheduler, ts: server } = await start(2);
    await press(group.members[1]!, true);
    await latestCount(group.leader);
    await group.leader.close();
    const back = await server.connectReady();
    back.send({ type: 'group.resume', token: group.leaderToken });
    await back.next('group.resumed');
    expect(await back.next('finished.count')).toMatchObject({ finished: 1, total: 2 });
    await back.close();
    await group.members[0]!.next('leader.offline');
    await group.members[0]!.next('leader.online');
    await group.members[0]!.next('leader.offline');
    scheduler.advance(30_000);
    await group.members[0]!.next('leader.granted');
    // The new leader is no longer counted; the other member's flag stays.
    expect(await group.members[0]!.next('finished.count')).toMatchObject({
      finished: 1,
      total: 1,
    });
  });

  it('logs no participant ID, flag, round or count (C9)', async () => {
    const { group, ts: server } = await start(2, 'trace');
    await press(group.members[0]!, true);
    group.leader.send({ type: 'position.update', position: 2 });
    await group.leader.next('position.ack');
    await press(group.members[1]!, true, 1);
    await toggle(group.leader, false);
    await toggle(group.leader, true);
    await group.members[0]!.close();
    await latestCount(group.leader);
    const text = server.logs.text;
    for (const id of [...group.memberIds, group.leaderId]) expect(text).not.toContain(id);
    for (const record of server.logs.records()) {
      for (const key of ['finished', 'round', 'pids', 'total', 'count']) {
        expect(Object.keys(record), String(record.event)).not.toContain(key);
      }
    }
    const switches = server.logs.records().filter((r) => String(r.event).startsWith('finished_'));
    expect(switches.map((r) => r.event)).toEqual(['finished_disabled', 'finished_enabled']);
    for (const record of switches) {
      expect(
        Object.keys(record)
          .filter((k) => !['level', 'time', 'msg', 'pid', 'hostname'].includes(k))
          .sort(),
      ).toEqual(['event', 'groupRef', 'namespace']);
    }
  });
});
