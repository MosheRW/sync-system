// #185: the finished button in the client (ADR 0039, security C12, F6).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSyncClientError } from '../src/errors.js';
import type { FinishedEnabledChangedEvent } from '../src/state.js';
import { memoryStorage } from '../src/storage.js';
import { TokenStore } from '../src/token-store.js';
import { CREATED_FIELDS, connectedClient, joinTestGroup } from './helpers/client.js';
import { FakeWebSocket } from './helpers/fake-websocket.js';
import { fakeToken } from './helpers/tokens.js';

const GROUP_ID = 'G'.repeat(43);
const LEADER_PID = '0b6a3f5e-8c1d-4e2f-9a7b-1c2d3e4f5a6b';
const MEMBER_PID = '1b6a3f5e-8c1d-4e2f-9a7b-1c2d3e4f5a6b';
const STATE = { blockList: [], locked: false, handoff: 'auto', finishedEnabled: true } as const;

beforeEach(() => {
  vi.useFakeTimers();
  FakeWebSocket.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected a rejection');
}

async function member(
  finished: { enabled: boolean; round: number } | null = {
    enabled: true,
    round: 3,
  },
) {
  const { client, socket } = await connectedClient();
  const joining = joinTestGroup(client);
  socket.receive({
    type: 'group.joined',
    displayName: 'Guest 1',
    generated: true,
    locked: false,
    token: 'h.p.s',
    leaderOnline: true,
    reqId: socket.lastMessage().reqId,
    groupId: GROUP_ID,
    participantId: MEMBER_PID,
    role: 'member',
    metadata: {},
    hasPosition: false,
    ...(finished === null ? {} : { finished }),
  });
  await joining;
  return { client, socket };
}

async function leader(state: Record<string, unknown> = STATE) {
  const { client, socket } = await connectedClient();
  const creating = client.createGroup({ m: 1 });
  socket.receive({
    type: 'group.created',
    handoff: 'auto',
    displayName: 'Dana',
    generated: false,
    state,
    ...CREATED_FIELDS,
    reqId: socket.lastMessage().reqId,
    groupId: GROUP_ID,
    participantId: LEADER_PID,
    role: 'leader',
    token: fakeToken({ gid: GROUP_ID, pid: LEADER_PID }),
  });
  await creating;
  return { client, socket };
}

function finishedOf(client: { getSnapshot(): { group: unknown } }) {
  return (client.getSnapshot().group as { finished: unknown }).finished;
}

describe('member press (#185)', () => {
  it('is optimistic, sends the known round, and takes the ack as truth', async () => {
    const { client, socket } = await member();
    expect(finishedOf(client)).toEqual({ enabled: true, pressed: false, count: null });
    const pressing = client.setFinished(true);
    expect(finishedOf(client)).toMatchObject({ pressed: true });
    const sent = socket.lastMessage();
    expect(sent).toEqual({ type: 'finished.set', reqId: sent.reqId, finished: true, round: 3 });
    socket.receive({
      type: 'finished.ack',
      reqId: sent.reqId,
      groupId: GROUP_ID,
      finished: false,
      round: 4,
    });
    await pressing;
    expect(finishedOf(client)).toMatchObject({ pressed: false });
    // The server's round is used next.
    void client.setFinished(true).catch(() => {});
    expect(socket.lastMessage()).toMatchObject({ round: 4 });
    client.close();
  });

  it('reverts on RATE_LIMITED and exposes retryAfterMs', async () => {
    const { client, socket } = await member();
    const pressing = client.setFinished(true);
    socket.receive({
      type: 'error',
      reqId: socket.lastMessage().reqId,
      code: 'RATE_LIMITED',
      message: 'Too many finished presses; try again in a moment',
      details: { retryAfterMs: 900 },
    });
    const error = await rejection(pressing);
    expect(isSyncClientError(error, 'RATE_LIMITED')).toBe(true);
    expect((error as { details: unknown }).details).toEqual({ retryAfterMs: 900 });
    expect(finishedOf(client)).toMatchObject({ pressed: false });
    client.close();
  });

  it('refuses locally, sending nothing', async () => {
    const { client, socket } = await member();
    void client.setFinished(true).catch(() => {});
    const sent = socket.sent.length;
    expect(
      isSyncClientError(await rejection(client.setFinished(false)), 'REQUEST_IN_PROGRESS'),
    ).toBe(true);
    expect(socket.sent.length).toBe(sent);
    client.close();

    const off = await member({ enabled: false, round: 0 });
    expect(isSyncClientError(await rejection(off.client.setFinished(true)), 'NOT_ALLOWED')).toBe(
      true,
    );
    off.client.close();
    const old = await member(null);
    expect(finishedOf(old.client)).toBeNull();
    expect(isSyncClientError(await rejection(old.client.setFinished(true)), 'NOT_ALLOWED')).toBe(
      true,
    );
    old.client.close();
    const led = await leader();
    expect(isSyncClientError(await rejection(led.client.setFinished(true)), 'NOT_ALLOWED')).toBe(
      true,
    );
    led.client.close();
    const { client: loner } = await connectedClient();
    expect(isSyncClientError(await rejection(loner.setFinished(true)), 'NOT_IN_GROUP')).toBe(true);
    loner.close();
  });

  it('clears the own flag on a new round and follows finished.changed', async () => {
    const { client, socket } = await member();
    const events: FinishedEnabledChangedEvent[] = [];
    client.on('finishedEnabledChanged', (e) => events.push(e));
    const pressing = client.setFinished(true);
    const reqId = socket.lastMessage().reqId;
    socket.receive({ type: 'finished.ack', reqId, groupId: GROUP_ID, finished: true, round: 3 });
    await pressing;
    socket.receive({ type: 'position.updated', groupId: GROUP_ID, position: 1, finishedRound: 3 });
    expect(finishedOf(client)).toMatchObject({ pressed: true });
    socket.receive({ type: 'position.updated', groupId: GROUP_ID, position: 2, finishedRound: 4 });
    expect(finishedOf(client)).toMatchObject({ pressed: false });
    socket.receive({ type: 'finished.changed', groupId: GROUP_ID, enabled: false, round: 5 });
    expect(finishedOf(client)).toEqual({ enabled: false, pressed: false, count: null });
    expect(events).toEqual([{ groupId: GROUP_ID, enabled: false }]);
    // A member never takes a count.
    socket.receive({ type: 'finished.count', groupId: GROUP_ID, finished: 1, total: 2 });
    expect(finishedOf(client)).toMatchObject({ count: null });
    client.close();
  });
});

describe('leader count and switch (#185)', () => {
  it('shows the count while on and drops it when switched off', async () => {
    const { client, socket } = await leader();
    expect(finishedOf(client)).toEqual({ enabled: true, pressed: false, count: null });
    socket.receive({ type: 'finished.count', groupId: GROUP_ID, finished: 2, total: 5 });
    expect(finishedOf(client)).toMatchObject({ count: { finished: 2, total: 5 } });
    const events: FinishedEnabledChangedEvent[] = [];
    client.on('finishedEnabledChanged', (e) => events.push(e));
    const off = client.setFinishedEnabled(false);
    const sent = socket.lastMessage();
    expect(sent).toEqual({ type: 'finished.disable', reqId: sent.reqId });
    socket.receive({
      type: 'finished.changed',
      reqId: sent.reqId,
      groupId: GROUP_ID,
      enabled: false,
      round: 1,
    });
    await off;
    expect(finishedOf(client)).toEqual({ enabled: false, pressed: false, count: null });
    expect(client.getLeaderState()).toMatchObject({ finishedEnabled: false });
    expect(events).toEqual([{ groupId: GROUP_ID, enabled: false }]);
    socket.receive({ type: 'finished.count', groupId: GROUP_ID, finished: 0, total: 5 });
    expect(finishedOf(client)).toMatchObject({ count: null });
    client.close();
  });

  it('a server without the feature gives null and refuses the switch', async () => {
    const { client } = await leader({ blockList: [], locked: false, handoff: 'auto' });
    expect(finishedOf(client)).toBeNull();
    expect(
      isSyncClientError(await rejection(client.setFinishedEnabled(false)), 'NOT_ALLOWED'),
    ).toBe(true);
    client.close();
  });

  it('drops the count on demotion (F6)', async () => {
    const { client, socket } = await leader();
    socket.receive({ type: 'finished.count', groupId: GROUP_ID, finished: 2, total: 5 });
    socket.receive({
      type: 'leader.lost',
      groupId: GROUP_ID,
      reason: 'take_back',
      token: fakeToken({ gid: GROUP_ID, pid: LEADER_PID, role: 'member' }),
      takeBackAvailable: false,
    });
    expect(finishedOf(client)).toEqual({ enabled: true, pressed: false, count: null });
    socket.receive({ type: 'finished.count', groupId: GROUP_ID, finished: 3, total: 5 });
    expect(finishedOf(client)).toMatchObject({ count: null });
    // The round is unknown: one retry on the server's round.
    const pressing = client.setFinished(true);
    const first = socket.lastMessage();
    expect(first).toMatchObject({ round: 0 });
    socket.receive({
      type: 'finished.ack',
      reqId: first.reqId,
      groupId: GROUP_ID,
      finished: false,
      round: 6,
    });
    const second = socket.lastMessage();
    expect(second).toMatchObject({ type: 'finished.set', finished: true, round: 6 });
    socket.receive({
      type: 'finished.ack',
      reqId: second.reqId,
      groupId: GROUP_ID,
      finished: true,
      round: 6,
    });
    await pressing;
    expect(finishedOf(client)).toMatchObject({ pressed: true });
    client.close();
  });

  it('sends keepFinished only when asked', async () => {
    const { client, socket } = await leader();
    client.updatePosition({ page: 1 }, { keepFinished: true });
    expect(socket.lastMessage()).toMatchObject({ type: 'position.update', keepFinished: true });
    vi.advanceTimersByTime(2_000);
    client.updatePosition({ page: 2 });
    expect(socket.lastMessage()).not.toHaveProperty('keepFinished');
    client.close();
  });

  it('keeps finishedEnabled in the recovery state', async () => {
    const { client, socket } = await leader();
    const off = client.setFinishedEnabled(false);
    socket.receive({
      type: 'finished.changed',
      reqId: socket.lastMessage().reqId,
      groupId: GROUP_ID,
      enabled: false,
      round: 1,
    });
    await off;
    expect(client.getLeaderState()).toEqual({ ...STATE, finishedEnabled: false });
    client.close();
  });
});

describe('recovery field (#185, C12)', () => {
  const KEY = 'sync-system:v1:app-a@sync.example.com';
  const base = { metadata: {}, hasPosition: false, blockList: [] };

  it('keeps a boolean finishedEnabled and drops anything else', async () => {
    for (const [value, kept] of [
      [false, false],
      [true, true],
      ['false', undefined],
      [0, undefined],
      [null, undefined],
    ] as const) {
      const storage = memoryStorage();
      void storage.setItem(
        KEY,
        JSON.stringify({
          v: 1,
          entries: [
            {
              token: fakeToken({ gid: GROUP_ID }),
              recovery: { ...base, finishedEnabled: value },
            },
          ],
        }),
      );
      const entries = await new TokenStore(
        storage,
        'app-a',
        'sync.example.com',
        vi.fn(),
        180,
      ).load();
      expect(entries).toHaveLength(1);
      expect(entries[0]!.recovery?.finishedEnabled).toBe(kept);
    }
  });
});
