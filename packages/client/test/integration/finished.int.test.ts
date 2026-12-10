// #185: the finished button end to end on a real server.
import { afterEach, describe, expect, it } from 'vitest';
import type { SyncClient } from '../../src/client.js';
import type { FinishedState } from '../../src/state.js';
import { closeClients, newClient, nextEvent } from '../helpers/int.js';
import { joinCreated } from '../helpers/join.js';
import { type RealServer, startRealServer } from '../helpers/real-server.js';
import { waitUntil } from '../helpers/wait.js';

let server: RealServer | undefined;

afterEach(async () => {
  closeClients();
  await server?.close();
  server = undefined;
});

function finishedOf(client: SyncClient): FinishedState | null {
  const group = client.getSnapshot().group;
  return group?.status === 'active' ? group.finished : null;
}

describe('finished button on a real server (#185)', () => {
  it('press, count, reset on a page move, keep on the same page, switch', async () => {
    server = await startRealServer();
    const { client: leader } = newClient(server.url);
    const { client: member } = newClient(server.url);
    await leader.connect();
    await member.connect();
    const created = await leader.createGroup({ book: 'b' }, { page: 1 });
    await joinCreated(member, created);
    expect(finishedOf(member)).toEqual({ enabled: true, pressed: false, count: null });
    await waitUntil(() => finishedOf(leader)?.count?.total === 1);

    await member.setFinished(true);
    expect(finishedOf(member)?.pressed).toBe(true);
    await waitUntil(() => finishedOf(leader)?.count?.finished === 1);

    // Same page: kept.
    const kept = nextEvent(member, 'positionUpdated');
    leader.updatePosition({ page: 1, n: 2 }, { keepFinished: true });
    await kept;
    expect(finishedOf(member)?.pressed).toBe(true);

    // A page move: cleared for everyone.
    const moved = nextEvent(member, 'positionUpdated');
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    leader.updatePosition({ page: 2 });
    await moved;
    expect(finishedOf(member)?.pressed).toBe(false);
    await waitUntil(() => finishedOf(leader)?.count?.finished === 0);
    await member.setFinished(true);
    await waitUntil(() => finishedOf(leader)?.count?.finished === 1);

    // The switch.
    const off = nextEvent(member, 'finishedEnabledChanged');
    await leader.setFinishedEnabled(false);
    expect(await off).toMatchObject({ enabled: false });
    expect(finishedOf(member)).toEqual({ enabled: false, pressed: false, count: null });
    expect(finishedOf(leader)).toEqual({ enabled: false, pressed: false, count: null });
    expect(leader.getLeaderState()).toMatchObject({ finishedEnabled: false });
    const on = nextEvent(member, 'finishedEnabledChanged');
    await leader.setFinishedEnabled(true);
    await on;
    await waitUntil(() => finishedOf(leader)?.count?.finished === 0);
  });
});
