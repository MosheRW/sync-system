import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../src/content/fetch-text.js';
import { POINTER_KEY, testLoader } from './helpers/app.js';
import { FakeSyncClient, GROUP_ID } from './helpers/fake-sync-client.js';
import { CODES, renderGroupApp } from './helpers/group.js';

// Page notes in a group (#184 architecture 4.5, ADR 0038 E1, design F3-F6;
// security N8, N9, N12). Invented text only.

afterEach(() => {
  vi.useRealTimers();
});

const URL_ = 'https://content.example.org/notes.json';
const SRC = { search: `?src=${encodeURIComponent(URL_)}` };

const bookValue = () => ({
  schemaVersion: 3,
  contentId: 'acme/walk-notes',
  title: 'A walk',
  lang: 'en',
  dir: 'ltr',
  pages: [
    {
      blocks: [{ text: 'The oak[^oak], the wind[^wind] and the rain[^rain].' }],
      notes: [
        { id: 'oak', title: 'The oak', text: 'Old and tall.' },
        { id: 'wind', title: 'The wind', text: 'From the west.' },
        { id: 'rain', title: 'The rain', text: 'Soft.' },
        { id: 'map', title: 'A map', text: 'Turn left.' },
      ],
    },
    {
      blocks: [{ text: 'Soup[^pot] in the kitchen.' }],
      notes: [{ id: 'pot', title: 'The pot', text: 'Big.' }],
    },
  ],
});
const fetchImpl: FetchLike = () => Promise.resolve(new Response(JSON.stringify(bookValue())));

const v3 = (pageIndex: number, notes: number[]) => ({
  hasPosition: true,
  position: { v: 3, pageIndex, notes },
});

async function metadata() {
  const result = await testLoader(fetchImpl).load({ kind: 'url', url: URL_ });
  if (!result.ok) throw new Error('load');
  return { ...result.content.metadata };
}

async function open() {
  const client = new FakeSyncClient();
  client.codes = CODES;
  const rendered = await renderGroupApp({ client, location: SRC, fetchImpl });
  return { ...rendered, client, metadata: await metadata() };
}

async function asLeader(position = v3(0, [])) {
  const opened = await open();
  act(() => opened.client.lead(position));
  return opened;
}

async function asMember(position: ReturnType<typeof v3> = v3(0, [])) {
  const opened = await open();
  opened.storage.setItem(
    POINTER_KEY,
    JSON.stringify({ v: 1, groupId: GROUP_ID, mode: 'following', ack: null, qrShown: false }),
  );
  act(() => opened.client.follow({ metadata: opened.metadata, ...position }));
  return opened;
}

const section = () => screen.getByRole('region', { name: 'Notes' });
const title = (name: RegExp) => within(section()).getByRole('button', { name });
const expanded = () =>
  within(section())
    .getAllByRole('button')
    .filter((b) => b.hasAttribute('aria-expanded'))
    .map((b) => b.getAttribute('aria-expanded') === 'true');
const sent = (client: FakeSyncClient) =>
  (client.calls.get('updatePosition') ?? []).map((args) => args[0]);
const live = () => document.querySelector('[aria-live="polite"]')!.textContent;
const setGroupPosition = (client: FakeSyncClient, pageIndex: number, notes: number[]) =>
  act(() => client.patchGroup({ hasPosition: true, position: { v: 3, pageIndex, notes } }));

describe('leader (ADR 0038 E1 "Leader")', () => {
  it('a toggle sends a v3 position with the open notes at once', async () => {
    const { client } = await asLeader();
    fireEvent.click(title(/The wind/));
    expect(sent(client)).toEqual([{ v: 3, pageIndex: 0, notes: [1] }]);
    fireEvent.click(title(/The oak/));
    expect(sent(client).at(-1)).toEqual({ v: 3, pageIndex: 0, notes: [0, 1] });
    fireEvent.click(title(/The wind/));
    expect(sent(client).at(-1)).toEqual({ v: 3, pageIndex: 0, notes: [0] });
    // A same-page update keeps the members' finished flags (#185, F1).
    expect(client.args('updatePosition')[1]).toEqual({ keepFinished: true });
  });

  it('a marker opens the note for everyone', async () => {
    const { client } = await asLeader();
    fireEvent.click(screen.getByRole('link', { name: 'Note 3: The rain' }));
    expect(sent(client).at(-1)).toEqual({ v: 3, pageIndex: 0, notes: [2] });
  });

  it('a page move sends no open note; coming back starts collapsed (F5)', async () => {
    const { client } = await asLeader();
    fireEvent.click(title(/The oak/));
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(sent(client).at(-1)).toEqual({ v: 3, pageIndex: 1, notes: [] });
    expect(client.args('updatePosition')[1]).toEqual({ keepFinished: false });
    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    expect(sent(client).at(-1)).toEqual({ v: 3, pageIndex: 0, notes: [] });
    expect(expanded()).toEqual([false, false, false, false]);
  });

  it('starts from the group state when it becomes leader (resume, handoff)', async () => {
    const { client } = await asLeader(v3(0, [2]));
    expect(title(/The rain/).getAttribute('aria-expanded')).toBe('true');
    expect(client.count('updatePosition')).toBe(0);
  });

  it('shows the leader caption', async () => {
    await asLeader();
    expect(within(section()).getByText(/does it for everyone/)).toBeTruthy();
  });

  it('a previewing leader toggles locally and sends nothing (design D4)', async () => {
    const { client } = await asLeader();
    fireEvent.click(screen.getByRole('button', { name: /group options$/ }));
    const sheet = screen.getByRole('dialog', { name: 'Your group' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Preview pages' }));
    expect(client.args('previewStart')).toEqual([{ v: 3, pageIndex: 0, notes: [] }]);
    fireEvent.click(title(/The oak/));
    expect(title(/The oak/).getAttribute('aria-expanded')).toBe('true');
    expect(client.count('updatePosition')).toBe(0);
    expect(within(section()).queryByText(/does it for everyone/)).toBeNull();
  });

  it('toggles offline stay local, then the latest state is sent once on reconnect', async () => {
    const { client } = await asLeader();
    act(() => client.setConnection({ status: 'reconnecting', attempt: 1 } as never));
    fireEvent.click(title(/The oak/));
    fireEvent.click(title(/A map/));
    expect(client.count('updatePosition')).toBe(0);
    act(() => client.lead(v3(0, [])));
    expect(sent(client)).toEqual([{ v: 3, pageIndex: 0, notes: [0, 3] }]);
  });
});

describe('member (ADR 0038 E1, design F3, F4)', () => {
  it('a late joiner sees the leader state at once, silently (F6)', async () => {
    await asMember(v3(0, [1]));
    expect(expanded()).toEqual([false, true, false, false]); // the wind, number 2
    expect(live()).not.toMatch(/leader opened/);
  });

  it('applies leader open and close, with glow and one announcement', async () => {
    const { client } = await asMember();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    setGroupPosition(client, 0, [1]);
    expect(title(/The wind/).getAttribute('aria-expanded')).toBe('true');
    const item = title(/The wind/).closest('[data-note-index]')!;
    expect(item.classList.contains('glow')).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(live()).toBe('The leader opened note 2: The wind.');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(item.classList.contains('glow')).toBe(false);
    setGroupPosition(client, 0, []);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(live()).toBe('The leader closed note 2: The wind.');
  });

  it('never moves focus or scroll on a leader change (N8)', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      const { client } = await asMember();
      const marker = screen.getByRole('link', { name: 'Note 1: The oak' });
      marker.focus();
      setGroupPosition(client, 0, [0, 1, 2]);
      expect(document.activeElement).toBe(marker);
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('keeps a local override until the leader changes that note; the tag says so', async () => {
    const { client } = await asMember(v3(0, [0]));
    fireEvent.click(title(/The oak/)); // closes locally
    expect(title(/The oak/).getAttribute('aria-expanded')).toBe('false');
    const tag = within(section()).getByText('Only on your screen');
    expect(title(/The oak/).getAttribute('aria-describedby')).toBe(tag.id);
    setGroupPosition(client, 0, [0, 2]); // the leader opens the rain
    expect(title(/The oak/).getAttribute('aria-expanded')).toBe('false');
    expect(title(/The rain/).getAttribute('aria-expanded')).toBe('true');
    setGroupPosition(client, 0, [2]); // the leader closes the oak
    expect(title(/The oak/).getAttribute('aria-expanded')).toBe('false');
    expect(within(section()).queryByText('Only on your screen')).toBeNull();
    setGroupPosition(client, 0, [0, 2]); // and opens it again: forced open
    expect(title(/The oak/).getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps untouched overrides across a reconnect, the changed ones follow (D3)', async () => {
    const { client, metadata } = await asMember(v3(0, []));
    fireEvent.click(title(/The oak/)); // open locally
    act(() => client.setGroup({ status: 'rejoining', groupId: GROUP_ID, role: 'member' } as never));
    act(() => client.follow({ metadata, ...v3(0, [2]) }));
    expect(title(/The oak/).getAttribute('aria-expanded')).toBe('true');
    expect(title(/The rain/).getAttribute('aria-expanded')).toBe('true');
  });

  it('glows and announces once when the member resumes after the leader changed a note (#206)', async () => {
    const { client, metadata } = await asMember(v3(0, []));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    act(() => client.setGroup({ status: 'rejoining', groupId: GROUP_ID, role: 'member' } as never));
    // Resume: status 'active' and the new position arrive in one update.
    act(() => client.follow({ metadata, ...v3(0, [1]) }));
    expect(title(/The wind/).getAttribute('aria-expanded')).toBe('true');
    const item = title(/The wind/).closest('[data-note-index]')!;
    expect(item.classList.contains('glow')).toBe(true);
    const region = document.querySelector('[aria-live="polite"]')!;
    const writes: string[] = [];
    const observer = new MutationObserver(() => writes.push(region.textContent ?? ''));
    observer.observe(region, { childList: true, characterData: true, subtree: true });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(live()).toBe('The leader opened note 2: The wind.');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    await Promise.resolve();
    observer.disconnect();
    expect(live()).toBe('The leader opened note 2: The wind.');
    expect(writes.filter((w) => w !== '')).toEqual(['The leader opened note 2: The wind.']);
    expect(item.classList.contains('glow')).toBe(false);
  });

  it('a late join stays silent: no glow, no announcement (#206, F6)', async () => {
    await asMember(v3(0, [1]));
    expect(section().querySelector('.glow')).toBeNull();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(expanded()).toEqual([false, true, false, false]);
    expect(section().querySelector('.glow')).toBeNull();
    expect(live()).not.toMatch(/leader (opened|closed)/);
  });

  it('ignores notes that do not fit the book but still follows the page (N2)', async () => {
    const { client } = await asMember(v3(0, [1]));
    setGroupPosition(client, 0, [7]);
    expect(title(/The wind/).getAttribute('aria-expanded')).toBe('true');
  });

  it('shows no leader caption', async () => {
    await asMember();
    expect(within(section()).queryByText(/does it for everyone/)).toBeNull();
  });
});

describe('member: the note banner (design 4.4, D5)', () => {
  /** Every note row lies below the viewport; everything else has no layout (as in jsdom). */
  function rowsOffScreen() {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return this.hasAttribute('data-note-index')
        ? DOMRect.fromRect({ x: 0, y: window.innerHeight + 100, width: 300, height: 40 })
        : DOMRect.fromRect();
    });
  }
  /** The note banner: the status bar with an action button (not the live region). */
  const noteBanner = () =>
    screen
      .queryAllByRole('status')
      .find((el) => el.querySelector('button') !== null && el.textContent?.includes('a note')) ??
    null;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a banner for an open out of view; "Show" opens, scrolls and focuses', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      const { client } = await asMember();
      rowsOffScreen();
      setGroupPosition(client, 0, [2]);
      const status = noteBanner()!;
      expect(status.querySelector('bdi')!.textContent).toBe('The rain');
      expect(live()).toBe('The leader opened a note: The rain');
      expect(scroll).not.toHaveBeenCalled();
      fireEvent.click(within(status).getByRole('button', { name: 'Show' }));
      expect(document.activeElement).toBe(title(/The rain/));
      expect(scroll).toHaveBeenCalled();
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('removes the banner when the leader closes that note', async () => {
    const { client } = await asMember();
    rowsOffScreen();
    setGroupPosition(client, 0, [2]);
    expect(noteBanner()).not.toBeNull();
    setGroupPosition(client, 0, []);
    expect(noteBanner()).toBeNull();
  });

  it('shows no banner for a row in view', async () => {
    const { client } = await asMember();
    setGroupPosition(client, 0, [2]);
    expect(noteBanner()).toBeNull();
  });
});
