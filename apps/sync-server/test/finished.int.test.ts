// #185: the finished button end to end on one server (ADR 0039, security
// C2-C6, Gate 2 F1).
import { afterEach, describe, expect, it } from 'vitest';
import { InMemoryGroupStore } from '../src/groups/in-memory-group-store.js';
import {
  FINISHED_GROUP_WINDOW_MS,
  FINISHED_SET_WINDOW_MS,
  FINISHED_SETS_PER_CONNECTION_PER_WINDOW,
  FINISHED_SETS_PER_GROUP_PER_WINDOW,
} from '../src/limits/constants.js';
import { createGroupWithMembers } from './helpers/groups.js';
import { ManualScheduler } from './helpers/manual-scheduler.js';
import type { TestClient } from './helpers/test-client.js';
import { type TestServer, startTestServer } from './helpers/test-server.js';

let ts: TestServer | undefined;

afterEach(async () => {
  await ts?.close();
  ts = undefined;
});

async function start(members: number) {
  const scheduler = new ManualScheduler();
  const store = new InMemoryGroupStore();
  ts = await startTestServer({ scheduler, store });
  const group = await createGroupWithMembers(ts, members);
  return { scheduler, store, ts, group };
}

async function press(member: TestClient, finished: boolean, round = 0, reqId = 'f') {
  member.send({ type: 'finished.set', reqId, finished, round });
  return member.next();
}

/** The leader's latest count, after the frames already sent have arrived. */
async function latestCount(leader: TestClient) {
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
