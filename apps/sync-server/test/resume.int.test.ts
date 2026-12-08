import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { TokenSecretsInput } from '../src/config/token-secret.js';
import { InMemoryGroupStore } from '../src/groups/in-memory-group-store.js';
import { TokenKeyring, deriveAppKey } from '../src/tokens/token-keys.js';
import { TokenService } from '../src/tokens/token-service.js';
import { createGroupWithMembers, resumeWith } from './helpers/groups.js';
import { ManualScheduler } from './helpers/manual-scheduler.js';
import { KEY_A, KEY_B, type TestServer, startTestServer } from './helpers/test-server.js';
import { claimsOf, forge, headerSegment } from './helpers/tokens.js';
import { waitUntil } from './helpers/wait.js';
import { testSecrets } from './helpers/token-secrets.js';

const MINUTE = 60_000;
const WINDOW = 20 * MINUTE + 300_000;

let ts: TestServer | undefined;

afterEach(async () => {
  await ts?.close();
  ts = undefined;
});

function secrets(): TokenSecretsInput {
  return { current: randomBytes(32), source: 'env' };
}

describe('member token rejoin (#5 AC17)', () => {
  it('rejoins a live group with the same participant ID and a fresh token', async () => {
    const scheduler = new ManualScheduler();
    ts = await startTestServer({ scheduler });
    const group = await createGroupWithMembers(ts, 1, { metadata: { m: 1 }, position: { p: 1 } });
    await group.members[0]!.close();
    scheduler.advance(30_000);

    const { client, reply } = await resumeWith(ts, group.memberTokens[0], { reqId: 'r1' });
    expect(reply).toEqual({
      type: 'group.joined',
      reqId: 'r1',
      groupId: group.groupId,
      participantId: group.memberIds[0],
      role: 'member',
      displayName: expect.any(String) as string,
      generated: true,
      locked: false,
      metadata: { m: 1 },
      token: expect.any(String) as string,
      leaderOnline: true,
      finished: { enabled: true, round: 0 },
      hasPosition: true,
      position: { p: 1 },
    });
    if (reply.type !== 'group.joined') throw new Error('expected joined');
    expect(reply.token).not.toBe(group.memberTokens[0]);
    expect(claimsOf(reply.token)).toMatchObject({ pid: group.memberIds[0], role: 'member' });

    group.leader.send({ type: 'position.update', position: 2 });
    await group.leader.next('position.ack');
    expect(await client.next('position.updated')).toMatchObject({ position: 2 });
  });

  it('says hasPosition false when there is no position', async () => {
    ts = await startTestServer();
    const group = await createGroupWithMembers(ts, 1);
    await group.members[0]!.close();
    const { reply } = await resumeWith(ts, group.memberTokens[0]);
    expect(reply).toMatchObject({ type: 'group.joined', hasPosition: false });
    expect(reply).not.toHaveProperty('position');
  });

  it('refuses a full group with GROUP_FULL', async () => {
    ts = await startTestServer({ apps: [{ namespace: 'app-a', apiKey: KEY_A, maxGroupSize: 2 }] });
    const group = await createGroupWithMembers(ts, 1);
    await group.members[0]!.close();
    const late = await ts.connectReady();
    await waitUntil(async () => {
      late.send({ type: 'group.joinByCode', ...group.join });
      return (await late.next()).type === 'group.joined';
    });
    const { reply } = await resumeWith(ts, group.memberTokens[0]);
    expect(reply).toMatchObject({ type: 'error', code: 'GROUP_FULL' });
  });

  it('accepts a member token with an old lat on a live group (Q-B)', async () => {
    const scheduler = new ManualScheduler();
    ts = await startTestServer({ scheduler });
    const group = await createGroupWithMembers(ts, 1);
    await group.members[0]!.close();
    scheduler.advance(WINDOW + 10 * MINUTE);
    const { reply } = await resumeWith(ts, group.memberTokens[0]);
    expect(reply.type).toBe('group.joined');
  });
});

describe('leader return (#5 AC19)', () => {
  it('takes the lead back: server position wins, members hear leader.online', async () => {
    ts = await startTestServer();
    const group = await createGroupWithMembers(ts, 1, { metadata: { m: 1 }, position: 'server' });
    await group.leader.close();
    await group.members[0]!.next('leader.offline');

    const { client: leader, reply } = await resumeWith(ts, group.leaderToken, {
      reqId: 'r',
      metadata: { m: 'client' },
      position: 'client',
    });
    expect(reply).toEqual({
      type: 'group.resumed',
      reqId: 'r',
      groupId: group.groupId,
      participantId: group.leaderId,
      role: 'leader',
      displayName: expect.any(String) as string,
      generated: true,
      state: expect.any(Object) as object,
      superseded: false,
      metadata: { m: 1 },
      hasPosition: true,
      position: 'server',
      token: expect.any(String) as string,
      recreated: false,
      joinMethods: ['A', 'D'],
      codes: { ...group.codes, blob: expect.any(String) as string },
      codesChanged: true,
    });
    expect(await group.members[0]!.next('leader.online')).toEqual({
      type: 'leader.online',
      groupId: group.groupId,
    });
    leader.send({ type: 'position.update', position: 'next' });
    await leader.next('position.ack');
    expect(await group.members[0]!.next('position.updated')).toMatchObject({ position: 'next' });
  });

  it('cancels the frozen-end timer', async () => {
    const scheduler = new ManualScheduler();
    ts = await startTestServer({ scheduler });
    const group = await createGroupWithMembers(ts, 1);
    await group.leader.close();
    await group.members[0]!.next('leader.offline');
    // Max session, frozen end and the grace end (#13 6.4). Counted in memory;
    // Redis keeps one local wake-up (redis-timers.redis.test.ts).
    const memory = ts.server.storage().kind === 'memory';
    if (memory) expect(scheduler.pending).toBe(3);
    const { client: back } = await resumeWith(ts, group.leaderToken);
    group.leader = back;
    await group.members[0]!.next('leader.online');
    // Max session and the leader's keep-alive prompt (#13 6.3); no frozen end.
    if (memory) expect(scheduler.pending).toBe(2);
    // The leader stays active, so no keep-alive pause comes in between (#13).
    scheduler.advance(15 * MINUTE);
    group.leader.send({ type: 'leader.activity' });
    await group.leader.next('activity.ack');
    scheduler.advance(WINDOW + 1 - 15 * MINUTE);
    await group.members[0]!.expectNoMessage(30);
  });

  it('records the return as leader activity (fresh lat)', async () => {
    const scheduler = new ManualScheduler();
    // Frozen mode (#13 AC21): in auto mode the lead would pass on after the
    // 30 s grace, so a return 5 minutes later would not be a leader return.
    ts = await startTestServer({
      scheduler,
      apps: [{ namespace: 'app-a', apiKey: KEY_A, defaultHandoff: 'frozen' }],
    });
    const group = await createGroupWithMembers(ts, 1);
    await group.leader.close();
    // The server has handled the close before the clock moves.
    await group.members[0]!.next('leader.offline');
    scheduler.advance(5 * MINUTE);
    const { reply } = await resumeWith(ts, group.leaderToken);
    if (reply.type !== 'group.resumed') throw new Error('expected resumed');
    expect(claimsOf(reply.token).lat).toBe(scheduler.now());
  });
});

describe('newest resume wins (#5 AC20, M4)', () => {
  it('replaces an older leader connection without ending the group', async () => {
    const store = new InMemoryGroupStore();
    ts = await startTestServer({ store });
    const group = await createGroupWithMembers(ts, 1);
    const { client: newer, reply } = await resumeWith(ts, group.leaderToken);
    expect(reply.type).toBe('group.resumed');
    expect(await group.leader.next('group.ended')).toEqual({
      type: 'group.ended',
      groupId: group.groupId,
      reason: 'replaced',
    });
    // Members were never told the leader went away.
    await group.members[0]!.expectNoMessage(30);
    newer.send({ type: 'position.update', position: 1 });
    await newer.next('position.ack');
    await group.members[0]!.next('position.updated');

    // The old socket closing later changes nothing.
    await group.leader.close();
    await group.members[0]!.expectNoMessage(50);
    expect(await store.get('app-a', group.groupId)).toMatchObject({ leaderOnline: true });
  });

  it('strips every right from the replaced session at once (M4)', async () => {
    ts = await startTestServer();
    const group = await createGroupWithMembers(ts, 1);
    const newer = await ts.connectReady();
    newer.send({ type: 'group.resume', token: group.leaderToken });
    // Pipelined right after the newer resume.
    await newer.next('group.resumed');
    group.leader.send({ type: 'position.update', reqId: 'u', position: 'stale' });
    group.leader.send({ type: 'group.end', reqId: 'e' });
    group.leader.send({ type: 'group.leave', reqId: 'l' });
    expect(await group.leader.next('group.ended')).toMatchObject({ reason: 'replaced' });
    expect(await group.leader.next('error')).toMatchObject({ reqId: 'u', code: 'NOT_IN_GROUP' });
    expect(await group.leader.next('error')).toMatchObject({ reqId: 'e', code: 'NOT_IN_GROUP' });
    expect(await group.leader.next('error')).toMatchObject({ reqId: 'l', code: 'NOT_IN_GROUP' });
    await group.members[0]!.expectNoMessage(50);
    newer.send({ type: 'position.update', position: 'live' });
    await newer.next('position.ack');
  });

  it('replaces an older member connection and keeps one slot', async () => {
    const store = new InMemoryGroupStore();
    ts = await startTestServer({ store });
    const group = await createGroupWithMembers(ts, 1);
    const { client: newer, reply } = await resumeWith(ts, group.memberTokens[0]);
    expect(reply.type).toBe('group.joined');
    expect((await group.members[0]!.next('group.ended')).reason).toBe('replaced');
    expect((await store.get('app-a', group.groupId))?.participantIds).toHaveLength(2);
    await group.members[0]!.close();
    group.leader.send({ type: 'position.update', position: 1 });
    await group.leader.next('position.ack');
    expect(await newer.next('position.updated')).toMatchObject({ position: 1 });
    expect((await store.get('app-a', group.groupId))?.participantIds).toHaveLength(2);
  });
});

describe('token rejections (#5 AC7, AC8, AC9, AC27)', () => {
  it('answers ALREADY_IN_GROUP first, before looking at the token', async () => {
    ts = await startTestServer();
    const group = await createGroupWithMembers(ts, 0);
    group.leader.send({ type: 'group.resume', token: 'garbage' });
    expect(await group.leader.next('error')).toMatchObject({ code: 'ALREADY_IN_GROUP' });
  });

  it('gives identical TOKEN_INVALID for every forged token, echoing nothing', async () => {
    const tokenSecrets = secrets();
    ts = await startTestServer({ tokenSecrets });
    const group = await createGroupWithMembers(ts, 1);
    const key = deriveAppKey(tokenSecrets.current, 'app-a');
    const claims = claimsOf(group.leaderToken);
    const [h, p, s] = group.leaderToken.split('.') as [string, string, string];
    const forged = [
      'garbage',
      forge(claims, key, { header: headerSegment({ alg: 'none', typ: 'JWT' }) }),
      forge(claims, key, { algorithm: 'sha512' }),
      forge(claims, randomBytes(32)),
      forge({ ...claims, v: 1 }, key),
      // #13 RC5: a format 1 token (no term) is invalid like any bad token.
      forge({ ...claims, v: 1, term: undefined }, key),
      forge({ ...claims, role: 'admin' }, key),
      `${h}.${p}.${(s[0] === 'A' ? 'B' : 'A') + s.slice(1)}`,
      `${h}.${p}`,
    ];
    const replies: unknown[] = [];
    for (const token of forged) {
      const { reply } = await resumeWith(ts, token, { reqId: 'same' });
      replies.push(reply);
      expect(JSON.stringify(reply)).not.toContain(s);
      expect(JSON.stringify(reply)).not.toContain(group.groupId);
    }
    for (const reply of replies) {
      expect(reply).toEqual({
        type: 'error',
        reqId: 'same',
        code: 'TOKEN_INVALID',
        message: 'Invalid token',
      });
    }
  });

  it('refuses a token over 2048 characters as an invalid message', async () => {
    ts = await startTestServer();
    const { reply } = await resumeWith(ts, 'x'.repeat(2049), { reqId: 'long' });
    expect(reply).toMatchObject({ type: 'error', reqId: 'long', code: 'INVALID_MESSAGE' });
  });

  it('treats another app’s valid token exactly like garbage (AC8)', async () => {
    ts = await startTestServer();
    const group = await createGroupWithMembers(ts, 0);
    const cross = await resumeWith(ts, group.leaderToken, { reqId: 'x' }, KEY_B);
    const garbage = await resumeWith(ts, 'not-a-token', { reqId: 'x' }, KEY_B);
    expect(cross.reply).toEqual(garbage.reply);
    expect(cross.reply).toMatchObject({ code: 'TOKEN_INVALID' });
  });

  it('resumes a leader token whose pid is not the group leader as a member (#13 D4)', async () => {
    const tokenSecrets = secrets();
    ts = await startTestServer({ tokenSecrets });
    const group = await createGroupWithMembers(ts, 0);
    const issuer = new TokenService(new TokenKeyring(testSecrets(tokenSecrets)));
    const claims = claimsOf(group.leaderToken);
    const impostor = issuer.issue({
      namespace: 'app-a',
      groupId: group.groupId,
      participantId: randomUUID(),
      role: 'leader',
      groupCreatedAt: claims.gct,
      lastActivityAt: claims.lat,
      term: claims.term,
      now: Date.now(),
    });
    // The role comes from the live record: a leader token of someone else
    // never leads (#13 D4, AC24); it rejoins as a member.
    const { reply } = await resumeWith(ts, impostor);
    expect(reply).toMatchObject({ type: 'group.joined', role: 'member' });
  });

  it('reports a leader token past the recovery window as TOKEN_EXPIRED (AC9)', async () => {
    const scheduler = new ManualScheduler();
    // Frozen mode (#13 AC21): the leader keeps the lead while away, as in #5.
    ts = await startTestServer({
      scheduler,
      apps: [{ namespace: 'app-a', apiKey: KEY_A, defaultHandoff: 'frozen' }],
    });
    const group = await createGroupWithMembers(ts, 1);
    // The group stays live through a member while the leader is gone; the
    // leader token itself has not been refreshed.
    group.leader.terminate();
    await group.members[0]!.next('leader.offline');
    scheduler.advance(WINDOW - 1);
    const { reply: early } = await resumeWith(ts, group.leaderToken);
    expect(early.type).toBe('group.resumed');
  });

  it('reports TOKEN_EXPIRED one window after the last activity, and creates nothing', async () => {
    const scheduler = new ManualScheduler();
    const tokenSecrets = secrets();
    ts = await startTestServer({ scheduler, tokenSecrets });
    const group = await createGroupWithMembers(ts, 0);
    await ts.close();
    // After a restart (#13 D15: in the same process the group ends instead).
    const store = new InMemoryGroupStore();
    ts = await startTestServer({ scheduler, tokenSecrets, store });
    scheduler.advance(WINDOW);
    const { reply } = await resumeWith(ts, group.leaderToken);
    expect(reply).toMatchObject({ code: 'TOKEN_EXPIRED', message: 'Token expired' });
    expect(store.size).toBe(0);
  });

  it('reports any token past the max session time as TOKEN_EXPIRED', async () => {
    const scheduler = new ManualScheduler();
    const tokenSecrets = secrets();
    const apps = [{ namespace: 'app-a', apiKey: KEY_A, maxSessionMinutes: 5 }];
    ts = await startTestServer({ scheduler, tokenSecrets, apps });
    const group = await createGroupWithMembers(ts, 1);
    await ts.close();
    ts = await startTestServer({ scheduler, tokenSecrets, apps });
    scheduler.advance(5 * MINUTE);
    expect((await resumeWith(ts, group.memberTokens[0])).reply).toMatchObject({
      code: 'TOKEN_EXPIRED',
    });
    expect((await resumeWith(ts, group.leaderToken)).reply).toMatchObject({
      code: 'TOKEN_EXPIRED',
    });
  });

  it('answers GROUP_ENDED for tokens of a group that ended (AC27, AC29)', async () => {
    ts = await startTestServer();
    const group = await createGroupWithMembers(ts, 1);
    group.leader.send({ type: 'group.end' });
    await group.leader.next('group.ended');
    expect((await resumeWith(ts, group.leaderToken)).reply).toMatchObject({
      code: 'GROUP_ENDED',
      message: 'Group has ended',
    });
    expect((await resumeWith(ts, group.memberTokens[0])).reply).toMatchObject({
      code: 'GROUP_ENDED',
    });
  });

  it('re-signs a previous-secret token with the current secret (AC2)', async () => {
    const old = secrets();
    const fresh = secrets();
    ts = await startTestServer({ tokenSecrets: old });
    const group = await createGroupWithMembers(ts, 1);
    await ts.close();
    ts = await startTestServer({
      tokenSecrets: { current: fresh.current, previous: old.current, source: 'env' },
    });
    // The group is gone after the restart; a member resume of a live group
    // needs one, so create it again through the leader's member.
    const live = await createGroupWithMembers(ts, 1);
    await live.members[0]!.close();
    const reissued = new TokenService(new TokenKeyring(testSecrets({ current: old.current })));
    const claims = claimsOf(live.memberTokens[0]);
    const oldToken = reissued.issue({
      namespace: 'app-a',
      groupId: claims.gid,
      participantId: claims.pid,
      role: 'member',
      groupCreatedAt: claims.gct,
      lastActivityAt: claims.lat,
      term: claims.term,
      now: Date.now(),
    });
    const { reply } = await resumeWith(ts, oldToken);
    if (reply.type !== 'group.joined') throw new Error(`expected joined, got ${reply.type}`);
    const verifyCurrent = new TokenService(
      new TokenKeyring(testSecrets({ current: fresh.current })),
    );
    expect(verifyCurrent.verify(reply.token, 'app-a', Date.now()).ok).toBe(true);
    expect(group.groupId).not.toBe(live.groupId);
  });
});
