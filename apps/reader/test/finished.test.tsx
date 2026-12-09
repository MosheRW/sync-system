import { type FinishedState, SyncClientError } from '@mosherw/sync-system-react';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connected } from './helpers/fake-sync-client.js';
import { keepFinishedFor } from '../src/group/position.js';
import { CODES, largeScreen, localMetadata, renderGroupApp } from './helpers/group.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ON: FinishedState = Object.freeze({ enabled: true, pressed: false, count: null });
const at = (pageIndex: number) => ({ hasPosition: true, position: { v: 1, pageIndex } });
const live = () => document.querySelector('[aria-live="polite"]')!.textContent;
const nav = () => screen.getByRole('navigation', { name: 'Pages' });
const finishedButton = () => screen.queryByRole('button', { name: 'Finished' });

async function member(finished: FinishedState | null = ON, uiLang: 'en' | 'he' = 'en') {
  const metadata = await localMetadata();
  const { client } = await renderGroupApp({ uiLang });
  act(() => client.follow({ metadata, ...at(0), finished }));
  return client;
}

async function leader(finished: FinishedState | null) {
  const { client } = await renderGroupApp();
  client.codes = CODES;
  client.leaderState = { blockList: [], locked: false, handoff: 'auto', finishedEnabled: true };
  act(() => client.lead({ ...at(0), finished }));
  return client;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('member button (#185 design 5)', () => {
  it('is an unpressed toggle in the nav bar, pressed after a tap', async () => {
    const client = await member();
    const button = finishedButton()!;
    expect(nav().contains(button)).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(client.args('setFinished')).toEqual([true]);
    // Sending: clicks are ignored, the button stays focusable.
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(client.count('setFinished')).toBe(1);
    act(() => client.patchGroup({ finished: { ...ON, pressed: true } }));
    client.lastPending('setFinished').resolve(undefined);
    await flush();
    expect(finishedButton()!.getAttribute('aria-pressed')).toBe('true');
    expect(finishedButton()!.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(finishedButton()!);
    expect(client.args('setFinished')).toEqual([false]);
  });

  it('is absent without server support, while off, and for the leader', async () => {
    const client = await member(null);
    expect(finishedButton()).toBeNull();
    act(() => client.patchGroup({ finished: { ...ON, enabled: false } }));
    expect(finishedButton()).toBeNull();
    act(() => client.lead({ ...at(0), finished: ON }));
    expect(finishedButton()).toBeNull();
  });

  it('is muted and inactive while not connected', async () => {
    const client = await member({ ...ON, pressed: true });
    act(() => client.setConnection({ status: 'reconnecting', attempt: 1 } as never));
    const button = finishedButton()!;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(client.count('setFinished')).toBe(0);
    act(() => client.setConnection(connected()));
    expect(finishedButton()!.getAttribute('aria-disabled')).toBeNull();
  });

  it('shows the too-fast note on RATE_LIMITED, cleared after the wait', async () => {
    const client = await member();
    vi.useFakeTimers();
    fireEvent.click(finishedButton()!);
    await act(async () => {
      client.lastPending('setFinished').reject(
        new SyncClientError('RATE_LIMITED', {
          request: 'finished.set',
          details: { retryAfterMs: 2000 },
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(nav().textContent).toContain('Too fast. Try again in a moment.');
    expect(finishedButton()!.getAttribute('aria-pressed')).toBe('false');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(nav().textContent).not.toContain('Too fast.');
  });

  it('is hidden off the group page and back on it', async () => {
    const client = await member();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(finishedButton()).toBeNull();
    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    expect(finishedButton()).not.toBeNull();
    act(() => client.patchGroup(at(1)));
    expect(finishedButton()).not.toBeNull();
  });

  it('goes away with an announcement when the leader turns it off; focus goes to the article', async () => {
    const client = await member();
    finishedButton()!.focus();
    act(() => client.patchGroup({ finished: { ...ON, enabled: false } }));
    expect(finishedButton()).toBeNull();
    expect(live()).toBe('The leader turned off the finished button.');
    expect(document.activeElement?.id).toBe('reader-article');
    act(() => client.patchGroup({ finished: ON }));
    expect(finishedButton()).not.toBeNull();
  });

  it('has the Hebrew label in RTL', async () => {
    await member(ON, 'he');
    const button = screen.getByRole('button', { name: 'סיימתי' });
    expect(button.querySelector('span')!.getAttribute('dir')).toBe('rtl');
  });
});

describe('leader count (#185 design 5, 6)', () => {
  const count = () => nav().querySelector('[data-finished-count]');

  it('is hidden at total 0 and before a count', async () => {
    const client = await leader(ON);
    expect(count()).toBeNull();
    act(() => client.patchGroup({ finished: { ...ON, count: { finished: 0, total: 0 } } }));
    expect(count()).toBeNull();
  });

  it('shows n/t with a spoken phrase, and numbers isolated', async () => {
    const client = await leader({ ...ON, count: { finished: 7, total: 12 } });
    const el = count()!;
    expect(el.querySelector('[aria-hidden="true"]')!.textContent).toBe('7/12 finished');
    expect(el.querySelector('.visually-hidden')!.textContent).toBe('7 of 12 finished');
    expect(el.querySelectorAll('bdi[dir="ltr"]')).toHaveLength(2);
    expect(finishedButton()).toBeNull();
    act(() => client.patchGroup({ finished: { ...ON, enabled: false, count: null } }));
    expect(count()).toBeNull();
  });

  it('announces "Everyone has finished" once per page, after 1 s stable', async () => {
    const client = await leader({ ...ON, count: { finished: 1, total: 2 } });
    vi.useFakeTimers();
    act(() => client.patchGroup({ finished: { ...ON, count: { finished: 2, total: 2 } } }));
    expect(count()!.querySelector('svg')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(live()).not.toBe('Everyone has finished this page.');
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(live()).toBe('Everyone has finished this page.');
    // A drop and rise on the same page is not repeated.
    act(() => client.patchGroup({ finished: { ...ON, count: { finished: 1, total: 2 } } }));
    act(() => client.patchGroup({ finished: { ...ON, count: { finished: 2, total: 2 } } }));
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.getAllByText('Everyone has finished this page.')).toHaveLength(1);
  });

  it('is hidden while previewing, in the nav bar and the Group panel', async () => {
    largeScreen();
    await leader({ ...ON, count: { finished: 3, total: 5 } });
    const counts = () => document.querySelectorAll('[data-finished-count]');
    expect(counts()).toHaveLength(2);
    const panel = screen.getByRole('complementary', { name: 'Your group' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Preview pages' }));
    expect(counts()).toHaveLength(0);
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(counts()).toHaveLength(0);
    fireEvent.click(within(panel).getByRole('button', { name: 'Return to group' }));
    expect(counts()).toHaveLength(2);
    expect(count()!.querySelector('[aria-hidden="true"]')!.textContent).toBe('3/5 finished');
  });

  it('a flicker shorter than 1 s is not announced', async () => {
    const client = await leader({ ...ON, count: { finished: 1, total: 2 } });
    vi.useFakeTimers();
    act(() => client.patchGroup({ finished: { ...ON, count: { finished: 2, total: 2 } } }));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    act(() => client.patchGroup({ finished: { ...ON, count: { finished: 1, total: 2 } } }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(live()).not.toBe('Everyone has finished this page.');
  });
});

describe('keepFinishedFor (#185)', () => {
  it('keeps only on the group page', () => {
    expect(keepFinishedFor(2, 2)).toEqual({ keepFinished: true });
    expect(keepFinishedFor(3, 2)).toEqual({ keepFinished: false });
    expect(keepFinishedFor(0, null)).toEqual({ keepFinished: false });
  });
});

describe('leader switch (#185 design 5)', () => {
  const sw = () => screen.queryByRole('switch', { name: 'Finished button for members' });

  async function leaderWithPanel(finished: FinishedState | null) {
    largeScreen();
    return leader(finished);
  }

  it('is absent without server support', async () => {
    await leaderWithPanel(null);
    expect(sw()).toBeNull();
  });

  it('shows the state, the hint, and turns the button off with an announcement', async () => {
    const client = await leaderWithPanel({ ...ON, count: { finished: 1, total: 3 } });
    const toggle = sw()!;
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(document.getElementById(toggle.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Members can tell you quietly when they have finished a page. You only see a count.',
    );
    // The second count, under the switch.
    expect(document.querySelectorAll('[data-finished-count]')).toHaveLength(2);
    fireEvent.click(toggle);
    expect(client.args('setFinishedEnabled')).toEqual([false]);
    // Pending: the thumb is at the target; clicks are ignored.
    expect(sw()!.getAttribute('aria-checked')).toBe('false');
    expect(sw()!.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(sw()!);
    expect(client.count('setFinishedEnabled')).toBe(1);
    act(() => client.patchGroup({ finished: { enabled: false, pressed: false, count: null } }));
    client.lastPending('setFinishedEnabled').resolve(undefined);
    await flush();
    expect(sw()!.getAttribute('aria-checked')).toBe('false');
    expect(live()).toBe('Finished button is off for members.');
    expect(document.querySelectorAll('[data-finished-count]')).toHaveLength(0);
  });

  it('shows the leader-action error and goes back to the server state', async () => {
    const client = await leaderWithPanel(ON);
    fireEvent.click(sw()!);
    await act(async () => {
      client.lastPending('setFinishedEnabled').reject(new SyncClientError('NOT_CONNECTED'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(sw()!.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('alert').textContent).not.toBe('');
  });
});
