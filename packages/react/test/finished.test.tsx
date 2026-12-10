import { SyncClientError } from '@mosherw/sync-system-client';
import { act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { type Finished, useFinished } from '../src/hooks/finished.js';
import { FakeSyncClient } from './helpers/fake-client.js';
import { renderWithProvider } from './helpers/render.js';

function track<T>(use: () => T, client: FakeSyncClient): T[] {
  const values: T[] = [];
  function Probe(): ReactNode {
    values.push(use());
    return null;
  }
  renderWithProvider(<Probe />, { client });
  return values;
}

const ON = Object.freeze({ enabled: true, pressed: false, count: null });

describe('useFinished (#185)', () => {
  it('is unsupported outside a group and on a server without the feature', () => {
    const client = new FakeSyncClient();
    const values = track(useFinished, client);
    expect(values.at(-1)).toMatchObject({
      supported: false,
      enabled: false,
      pressed: false,
      count: null,
    });
    act(() => client.follow('g-1'));
    expect(values.at(-1)?.supported).toBe(false);
  });

  it('shows the member flag and calls the core setFinished', async () => {
    const client = new FakeSyncClient();
    client.impl.setFinished = () => undefined;
    const values = track(useFinished, client);
    act(() => client.follow('g-1', { finished: ON }));
    expect(values.at(-1)).toMatchObject({ supported: true, enabled: true, pressed: false });
    await act(async () => {
      await values.at(-1)!.setFinished.run(true);
    });
    expect(client.calls.get('setFinished')).toEqual([[true]]);
    act(() => client.follow('g-1', { finished: { ...ON, pressed: true } }));
    expect(values.at(-1)?.pressed).toBe(true);
  });

  it('gives the core error as a result, never a throw', async () => {
    const client = new FakeSyncClient();
    client.impl.setFinished = () =>
      Promise.reject(
        new SyncClientError('RATE_LIMITED', {
          request: 'finished.set',
          details: { retryAfterMs: 900 },
        }),
      );
    const values = track(useFinished, client);
    act(() => client.follow('g-1', { finished: ON }));
    let result: unknown;
    await act(async () => {
      result = await values.at(-1)!.setFinished.run(true);
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    expect(values.at(-1)?.setFinished.error?.code).toBe('RATE_LIMITED');
  });

  it('shows the leader count and keeps its identity for an equal count', () => {
    const client = new FakeSyncClient();
    const values = track(useFinished, client);
    act(() => client.lead('g-1', { finished: { ...ON, count: { finished: 2, total: 5 } } }));
    const value = values.at(-1) as Finished;
    expect(value.count).toEqual({ finished: 2, total: 5 });
    act(() => client.lead('g-1', { finished: { ...ON, count: { finished: 2, total: 5 } } }));
    expect(values.at(-1)).toBe(value);
    act(() => client.emit('rosterChanged', { groupId: 'g-1', roster: [] }));
    expect(values.at(-1)).toBe(value);
    act(() => client.lead('g-1', { finished: { ...ON, count: { finished: 3, total: 5 } } }));
    expect(values.at(-1)?.count).toEqual({ finished: 3, total: 5 });
  });

  it('the leader turns the button on and off', async () => {
    const client = new FakeSyncClient();
    client.impl.setFinishedEnabled = () => undefined;
    const values = track(useFinished, client);
    act(() => client.lead('g-1', { finished: ON }));
    await act(async () => {
      await values.at(-1)!.setEnabled.run(false);
    });
    expect(client.calls.get('setFinishedEnabled')).toEqual([[false]]);
    act(() => client.lead('g-1', { finished: { enabled: false, pressed: false, count: null } }));
    expect(values.at(-1)).toMatchObject({ enabled: false, count: null });
  });

  it('drops the switch result when the lead goes (R3)', async () => {
    const client = new FakeSyncClient();
    client.impl.setFinishedEnabled = () =>
      Promise.reject(new SyncClientError('RATE_LIMITED', { request: 'finished.disable' }));
    const values = track(useFinished, client);
    act(() => client.lead('g-1', { finished: ON }));
    await act(async () => {
      await values.at(-1)!.setEnabled.run(false);
    });
    expect(values.at(-1)?.setEnabled.error?.code).toBe('RATE_LIMITED');
    act(() => client.follow('g-1', { finished: ON }));
    expect(values.at(-1)?.setEnabled.error).toBeNull();
  });
});
