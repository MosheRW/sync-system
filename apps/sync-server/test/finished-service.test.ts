// #185: the count coalescer of FinishedService (C2, security C10).
import type { ServerMessage } from '@mosherw/sync-system-protocol';
import { describe, expect, it } from 'vitest';
import { FinishedService } from '../src/groups/finished.js';
import type { GroupRecord } from '../src/groups/group-store.js';
import { FINISHED_COUNT_INTERVAL_MS } from '../src/limits/constants.js';
import { ID, record } from './contracts/group-store.js';
import { ManualScheduler } from './helpers/manual-scheduler.js';

function setup() {
  const scheduler = new ManualScheduler();
  let stored: GroupRecord | undefined = record({ participantIds: ['leader', 'a', 'b'] });
  const sent: ServerMessage[] = [];
  const service = new FinishedService({
    owned: () => undefined,
    runLocked: (_ns, _gid, task) => task(),
    get: () => Promise.resolve(stored),
    patch: (r, patch) => Promise.resolve({ ...r, ...patch }),
    toLeader: (_record, message) => sent.push(message),
    deliverLater: (_to, message) => sent.push(message),
    at: (timeMs, task) => scheduler.at(timeMs, task),
    countFailed: (err) => {
      throw err;
    },
    now: () => scheduler.now(),
  });
  return {
    scheduler,
    service,
    sent,
    set: (r: GroupRecord | undefined) => {
      stored = r;
    },
  };
}

const flags = (pids: string[], enabled = true) => ({ enabled, round: 0, pids });

describe('finished count coalescing (#185)', () => {
  it('sends the first change at once and one trailing count per interval', async () => {
    const { scheduler, service, sent, set } = setup();
    const r = record({ participantIds: ['leader', 'a', 'b'] });
    service.countChanged({ ...r, finished: flags(['a']) });
    expect(sent).toEqual([{ type: 'finished.count', groupId: ID, finished: 1, total: 2 }]);
    for (let i = 0; i < 50; i++) service.countChanged({ ...r, finished: flags(['a', 'b']) });
    expect(sent).toHaveLength(1);
    expect(scheduler.pending).toBe(1);
    set({ ...r, finished: flags(['b']) });
    scheduler.advance(FINISHED_COUNT_INTERVAL_MS);
    await Promise.resolve();
    // The trailing count is read again: the current value, not the last call's.
    expect(sent.at(-1)).toEqual({ type: 'finished.count', groupId: ID, finished: 1, total: 2 });
    expect(sent).toHaveLength(2);
    scheduler.advance(FINISHED_COUNT_INTERVAL_MS);
    service.countChanged({ ...r, finished: flags([]) });
    expect(sent).toHaveLength(3);
  });

  it('sends nothing while off or when the group is gone', async () => {
    const { scheduler, service, sent, set } = setup();
    const r = record({ participantIds: ['leader', 'a'] });
    service.countChanged({ ...r, finished: flags([], false) });
    expect(sent).toEqual([]);
    service.countChanged({ ...r, finished: flags(['a']) });
    service.countChanged({ ...r, finished: flags([]) });
    set(undefined);
    scheduler.advance(FINISHED_COUNT_INTERVAL_MS);
    await Promise.resolve();
    expect(sent).toHaveLength(1);
  });

  it('forgets the group timer on group end and everything on close', () => {
    const { scheduler, service } = setup();
    const r = record({ participantIds: ['leader', 'a'] });
    service.countChanged(r);
    service.countChanged(r);
    expect(scheduler.pending).toBe(1);
    service.forgetGroup('app-a', ID);
    expect(scheduler.pending).toBe(0);
    expect(service.countStates).toBe(0);
    service.countChanged(r);
    service.countChanged(r);
    service.close();
    expect(scheduler.pending).toBe(0);
    expect(service.countStates).toBe(0);
    expect(service.limiterSize).toBe(0);
    service.countChanged(r);
    expect(service.countStates).toBe(0);
  });

  it('gives a new leader the count only while on', () => {
    const { service, sent } = setup();
    const r = record({ participantIds: ['leader', 'a'] });
    service.leadGained({} as never, { ...r, finished: flags([], false) });
    expect(sent).toEqual([]);
    service.leadGained({} as never, { ...r, finished: flags(['a']) });
    expect(sent).toEqual([{ type: 'finished.count', groupId: ID, finished: 1, total: 1 }]);
  });
});

describe('waiting sessions cannot press (#185, security C2)', () => {
  function guarded() {
    const calls: string[] = [];
    const stored = record({ participantIds: ['leader', 'a'] });
    const service = new FinishedService({
      // Even a session the registry knows is refused before anything else.
      owned: () => ({ groupId: ID, participantId: 'a' }) as never,
      runLocked: (_ns, _gid, task) => {
        calls.push('lock');
        return task();
      },
      get: () => {
        calls.push('get');
        return Promise.resolve(stored);
      },
      patch: (r, patch) => {
        calls.push('patch');
        return Promise.resolve({ ...r, ...patch });
      },
      toLeader: () => calls.push('toLeader'),
      deliverLater: () => calls.push('deliverLater'),
      at: () => {
        calls.push('at');
        return () => undefined;
      },
      countFailed: (err) => {
        throw err;
      },
      now: () => 0,
    });
    return { calls, service };
  }

  const session = (extra: object) =>
    ({
      connectionId: 'c1',
      app: { namespace: 'app-a' },
      membership: undefined,
      ...extra,
    }) as never;

  it.each([
    [
      'parked (waiting for the leader)',
      { parked: { groupKey: 'k', groupId: ID, participantId: 'a' } },
    ],
    [
      'pending (waiting for approval)',
      { pendingJoin: { groupKey: 'k', groupId: ID, requestId: 'r' } },
    ],
  ])('a %s session gets NOT_IN_GROUP, no lock, no write, no count', async (_name, extra) => {
    const { calls, service } = guarded();
    const reply = await service.set(session(extra), {
      type: 'finished.set',
      reqId: 'f',
      finished: true,
      round: 0,
    });
    expect(reply).toMatchObject({ type: 'error', code: 'NOT_IN_GROUP' });
    expect(calls).toEqual([]);
    // Not charged to either limiter.
    expect(service.limiterSize).toBe(0);
  });
});
