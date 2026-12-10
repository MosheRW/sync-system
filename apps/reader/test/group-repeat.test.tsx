import { SyncClientError } from '@mosherw/sync-system-react';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../src/content/fetch-text.js';
import { POINTER_KEY, testLoader } from './helpers/app.js';
import { CODES, renderGroupApp } from './helpers/group.js';
import { FakeSyncClient, GROUP_ID, connected } from './helpers/fake-sync-client.js';
import { countedDocValue, sectionsDocValue } from './helpers/repeat.js';

afterEach(() => {
  vi.useRealTimers();
});

// The counted book (test/helpers/repeat.ts): N = 3 (page 1, verse "א"),
// 7 (page 1, hidden by the "evening" flag) and 2 (page 2, "verse 2").
const URL_ = 'https://content.example.org/book.json';
const SRC = { search: `?src=${encodeURIComponent(URL_)}` };
const fetchImpl: FetchLike = () => Promise.resolve(new Response(JSON.stringify(countedDocValue())));

const v2 = (pageIndex: number, counts: number[]) => ({
  hasPosition: true,
  position: { v: 2, pageIndex, counts },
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

async function asLeader(position = v2(0, [0, 0, 0])) {
  const opened = await open();
  act(() => opened.client.lead(position));
  return opened;
}

async function asMember(
  position: ReturnType<typeof v2> | { hasPosition: false } = v2(0, [0, 0, 0]),
) {
  const opened = await open();
  opened.storage.setItem(
    POINTER_KEY,
    JSON.stringify({ v: 1, groupId: GROUP_ID, mode: 'following', ack: null, qrShown: false }),
  );
  act(() => opened.client.follow({ metadata: opened.metadata, ...position }));
  return opened;
}

const badge = () => screen.getByRole('button', { name: /^Repeat counter/ });
/** The visible fraction of each badge (a member's also holds a hidden sentence). */
const shownBadges = () =>
  Array.from(document.querySelectorAll('[data-repeat-badge]')).map((b) =>
    b.tagName === 'BUTTON' ? b.textContent : b.querySelector('[aria-hidden="true"]')!.textContent,
  );
const sent = (client: FakeSyncClient) =>
  (client.calls.get('updatePosition') ?? []).map((args) => args[0]);
const live = () => document.querySelector('[aria-live="polite"]')!.textContent;
/** Turns one of this device's flags on through the What to show sheet. */
function showFlag(name: string) {
  fireEvent.click(screen.getByRole('button', { name: /^Sections/ }));
  const sheet = screen.getByRole('dialog', { name: 'What to show' });
  fireEvent.click(within(sheet).getByRole('switch', { name }));
}

describe('leader counts for the group (#124 AC8, C5, C6)', () => {
  it('a tap updates the badge at once and sends a v2 position with the counts', async () => {
    const { client } = await asLeader();
    fireEvent.click(badge());
    expect(badge().textContent).toBe('1/3');
    expect(sent(client)).toEqual([{ v: 2, pageIndex: 0, counts: [1, 0, 0] }]);
    expect(badge().getAttribute('aria-label')).not.toContain('Not sent yet');
  });

  it('page moves carry the counts too: a counted book never sends v1', async () => {
    const { client } = await asLeader();
    fireEvent.click(badge());
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(sent(client).at(-1)).toEqual({ v: 2, pageIndex: 1, counts: [1, 0, 0] });
  });

  it('a count on the group page keeps the finished flags; a page move does not (#185)', async () => {
    const { client } = await asLeader();
    fireEvent.click(badge());
    expect(client.calls.get('updatePosition')!.at(-1)![1]).toEqual({ keepFinished: true });
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(client.calls.get('updatePosition')!.at(-1)![1]).toEqual({ keepFinished: false });
  });

  it('a group reset asks first, then sends zeros and returns focus to the badge (D1)', async () => {
    const { client } = await asLeader(v2(0, [2, 0, 0]));
    const counter = badge();
    fireEvent.click(screen.getByRole('button', { name: /^Reset counter/ }));
    const dialog = screen.getByRole('alertdialog', { name: 'Reset the counter?' });
    expect(dialog.textContent).toContain('Everyone in the group will see it go back to 0.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(counter.textContent).toBe('2/3');
    expect(client.count('updatePosition')).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: /^Reset counter/ }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Reset' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(counter.textContent).toBe('0/3');
    expect(sent(client)).toEqual([{ v: 2, pageIndex: 0, counts: [0, 0, 0] }]);
    expect(document.activeElement).toBe(counter);
  });

  it('starts from the group counts after a reload (resume as leader)', async () => {
    await asLeader(v2(1, [2, 0, 1]));
    expect(shownBadges()).toEqual(['2/3']);
  });
});

describe('members see the leader counts (#124 AC8, AC9, AC10, D2)', () => {
  it('shows the group counts read-only and follows each change', async () => {
    const { client } = await asMember(v2(0, [1, 0, 0]));
    expect(screen.queryByRole('button', { name: /^Repeat counter/ })).toBeNull();
    expect(shownBadges()).toEqual(['1/3']);
    act(() => client.patchGroup(v2(0, [2, 0, 0])));
    expect(shownBadges()).toEqual(['2/3']);
    expect(screen.queryByRole('button', { name: /Reset counter/ })).toBeNull();
    expect(client.count('updatePosition')).toBe(0);
  });

  it('shows no badge until the counts are known (no 0/N flash)', async () => {
    const { client } = await asMember({ hasPosition: false });
    expect(shownBadges()).toEqual([]);
    act(() => client.patchGroup(v2(0, [3, 0, 0])));
    expect(shownBadges()).toEqual(['3/3']);
  });

  it('keeps the last good counts for invalid ones; follows the page when they only miss the book', async () => {
    const { client } = await asMember(v2(0, [1, 0, 0]));
    act(() => client.patchGroup(v2(0, [9, 0, 0])));
    expect(shownBadges()).toEqual(['1/3']);
    act(() =>
      client.patchGroup({ hasPosition: true, position: { v: 2, pageIndex: 0, counts: [1] } }),
    );
    expect(shownBadges()).toEqual(['1/3']);
    act(() =>
      client.patchGroup({ hasPosition: true, position: { v: 2, pageIndex: 1, counts: [1, 0, 9] } }),
    );
    expect(screen.getByText(/^\d+ \/ \d+$/).textContent).toMatch(/^2 \//);
    act(() => client.patchGroup({ hasPosition: true, position: { v: 1, pageIndex: 0 } }));
    expect(shownBadges()).toEqual(['1/3']);
  });

  it('a malformed v2 position moves nothing', async () => {
    const { client } = await asMember(v2(0, [1, 0, 0]));
    act(() =>
      client.patchGroup({
        hasPosition: true,
        position: { v: 2, pageIndex: 1, counts: [1, 0, 0], extra: true },
      }),
    );
    expect(screen.getByText(/^\d+ \/ \d+$/).textContent).toMatch(/^1 \//);
    expect(shownBadges()).toEqual(['1/3']);
  });

  it('keeps the last shown counts as its own after leaving (A2)', async () => {
    const { client } = await asMember(v2(0, [2, 0, 0]));
    act(() => client.setGroup(null));
    expect(badge().textContent).toBe('2/3');
    fireEvent.click(badge());
    expect(badge().textContent).toBe('3/3');
    expect(client.count('updatePosition')).toBe(0);
  });
});

describe('remote changes are announced (#124 AC17, A5, C10)', () => {
  it('announces a change on this page, not the first counts and not other pages', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { client } = await asMember(v2(0, [1, 0, 0]));
    vi.setSystemTime(Date.now() + 5000);
    expect(live()).not.toContain('of 3');
    act(() => client.patchGroup(v2(0, [1, 0, 1])));
    expect(live()).not.toContain('of 2');
    vi.setSystemTime(Date.now() + 5000);
    act(() => client.patchGroup(v2(0, [3, 0, 1])));
    expect(live()).toMatch(/: done, 3 of 3$/);
  });

  it('never announces a verse this device hides; once shown, the next change is (S10)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { client } = await asMember(v2(0, [0, 0, 0]));
    vi.setSystemTime(Date.now() + 5000);
    // Ordinal 1 is on this page, hidden by the "evening" flag (off).
    act(() => client.patchGroup(v2(0, [0, 1, 0])));
    expect(live()).not.toContain('of 7');
    showFlag('Evening');
    vi.setSystemTime(Date.now() + 5000);
    act(() => client.patchGroup(v2(0, [0, 2, 0])));
    expect(live()).toMatch(/: 2 of 7$/);
  });
});

describe('offline taps and leader changes (#124 AC14, AC15, C7, C8)', () => {
  function rejoining(client: FakeSyncClient, role: 'leader' | 'member', counts: number[]) {
    act(() =>
      client.setSnapshot({
        connection: { status: 'reconnecting', attempt: 1 } as never,
        group: {
          status: 'rejoining',
          groupId: GROUP_ID,
          role,
          metadata: null,
          ...v2(0, counts),
        },
      }),
    );
  }

  it('taps offline stay local and pending, then the latest counts are sent once', async () => {
    const { client } = await asLeader(v2(0, [0, 0, 0]));
    rejoining(client, 'leader', [0, 0, 0]);
    fireEvent.click(badge());
    fireEvent.click(badge());
    expect(badge().textContent).toBe('2/3');
    const [fsi, pdi] = [String.fromCharCode(0x2068), String.fromCharCode(0x2069)];
    expect(badge().getAttribute('aria-label')).toBe(
      `Repeat counter, ${fsi}א${pdi}: 2 of 3. Tap to count. Not sent yet.`,
    );
    expect(client.count('updatePosition')).toBe(0);
    // Back: the server's (older) position wins in group.resumed; ours is re-sent.
    act(() => client.lead(v2(0, [0, 0, 0])));
    expect(sent(client)).toEqual([{ v: 2, pageIndex: 0, counts: [2, 0, 0] }]);
    expect(badge().getAttribute('aria-label')).not.toContain('Not sent yet');
  });

  it('a send that always fails is tried once per tap and once per reconnect (M1, C8)', async () => {
    const { client } = await asLeader(v2(0, [0, 0, 0]));
    const failing = vi.fn(() => {
      throw new SyncClientError('MESSAGE_TOO_LARGE');
    });
    client.updatePosition = failing;
    fireEvent.click(badge());
    expect(failing).toHaveBeenCalledTimes(1);
    expect(badge().textContent).toBe('1/3');
    expect(badge().getAttribute('aria-label')).toContain('Not sent yet');
    fireEvent.click(badge());
    expect(failing).toHaveBeenCalledTimes(2);
    act(() => client.setConnection({ status: 'reconnecting', attempt: 1 } as never));
    expect(failing).toHaveBeenCalledTimes(2);
    act(() => client.setConnection(connected()));
    expect(failing).toHaveBeenCalledTimes(3);
    // Nothing else changes: no more tries.
    act(() => client.patchGroup({ locked: true }));
    expect(failing).toHaveBeenCalledTimes(3);
  });

  it('a leader with offline taps that resumes as a member sends nothing; the group counts win', async () => {
    const { client, metadata } = await asLeader(v2(0, [0, 0, 0]));
    rejoining(client, 'leader', [0, 0, 0]);
    fireEvent.click(badge());
    act(() => client.follow({ metadata, ...v2(0, [0, 0, 1]) }));
    expect(client.count('updatePosition')).toBe(0);
    expect(screen.queryByRole('button', { name: /^Repeat counter/ })).toBeNull();
    expect(shownBadges()).toEqual(['0/3']);
  });

  it('a member promoted to leader continues from the group counts (AC14)', async () => {
    const { client } = await asMember(v2(0, [2, 0, 0]));
    act(() => client.lead(v2(0, [2, 0, 0])));
    expect(badge().textContent).toBe('2/3');
    expect(client.count('updatePosition')).toBe(0);
    fireEvent.click(badge());
    expect(sent(client)).toEqual([{ v: 2, pageIndex: 0, counts: [3, 0, 0] }]);
  });

  it('a demoted leader becomes read-only with the same counts', async () => {
    const { client, metadata } = await asLeader(v2(0, [1, 0, 0]));
    act(() => client.follow({ metadata, ...v2(0, [1, 0, 0]) }));
    expect(screen.queryByRole('button', { name: /^Repeat counter/ })).toBeNull();
    expect(shownBadges()).toEqual(['1/3']);
  });
});

describe('preview is read-only (#124 AC13, A1)', () => {
  function startPreview() {
    fireEvent.click(screen.getByRole('button', { name: /group options$/ }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Your group' })).getByRole('button', {
        name: 'Preview pages',
      }),
    );
  }

  it('shows the group counts read-only, preview moves send nothing, bring sends v2', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { client } = await asLeader(v2(0, [2, 0, 1]));
    startPreview();
    expect(screen.queryByRole('button', { name: /^Repeat counter/ })).toBeNull();
    expect(shownBadges()).toEqual(['2/3']);
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(shownBadges()).toEqual(['1/2']);
    expect(client.count('updatePosition')).toBe(0);
    expect(client.previewMoves).toEqual([{ v: 2, pageIndex: 1, counts: [2, 0, 1] }]);
    vi.setSystemTime(Date.now() + 1000);
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Preview' })).getByRole('button', {
        name: 'Bring group here',
      }),
    );
    expect(sent(client)).toEqual([{ v: 2, pageIndex: 1, counts: [2, 0, 1] }]);
    expect(badge().textContent).toBe('1/2');
  });
});

describe('creating a group (#124 A2, L5)', () => {
  it('starts the group with the reader own counts', async () => {
    const { client } = await open();
    fireEvent.click(badge());
    client.impl.createGroup = () => {
      client.lead(v2(0, [1, 0, 0]));
      return {
        groupId: GROUP_ID,
        role: 'leader',
        participantId: 'p-self',
        joinMethods: ['A'],
        codes: CODES,
      };
    };
    act(() => client.setConnection(connected()));
    fireEvent.click(screen.getByRole('button', { name: /group options$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Start a group' }));
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Start group' }),
      );
      await Promise.resolve();
    });
    expect(client.args('createGroup')[1]).toEqual({ v: 2, pageIndex: 0, counts: [1, 0, 0] });
    expect(badge().textContent).toBe('1/3');
  });

  it('a position over the server limit says so instead of a generic failure', async () => {
    const { client } = await open();
    client.impl.createGroup = () => {
      throw new SyncClientError('MESSAGE_TOO_LARGE');
    };
    act(() => client.setConnection(connected()));
    fireEvent.click(screen.getByRole('button', { name: /group options$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Start a group' }));
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Start group' }),
      );
      await Promise.resolve();
    });
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      "This text's group data is too large for this group service. Ask the person who runs it.",
    );
  });
});

describe('repeat counts in a book with notes (#184, ADR 0038 D1)', () => {
  // The counted book as v3 with notes on page 1: every leader send is v3.
  const notesBook = () => {
    const value = countedDocValue() as { pages: Record<string, unknown>[] } & Record<
      string,
      unknown
    >;
    value['schemaVersion'] = 3;
    value.pages[0]!['notes'] = [
      { id: 'tea', title: 'Tea', text: 'Hot.' },
      { id: 'bread', title: 'Bread', text: 'Warm.' },
    ];
    return value;
  };
  const notesFetch: FetchLike = () => Promise.resolve(new Response(JSON.stringify(notesBook())));

  async function leadNotesBook() {
    const client = new FakeSyncClient();
    client.codes = CODES;
    await renderGroupApp({ client, location: SRC, fetchImpl: notesFetch });
    act(() =>
      client.lead({
        hasPosition: true,
        position: { v: 3, pageIndex: 0, counts: [0, 0, 0], notes: [] },
      }),
    );
    return client;
  }

  it('a tap sends v3 with the counts and the open notes', async () => {
    const client = await leadNotesBook();
    fireEvent.click(badge());
    expect(sent(client)).toEqual([{ v: 3, pageIndex: 0, counts: [1, 0, 0], notes: [] }]);
  });

  it('a page move sends v3 with no open note', async () => {
    const client = await leadNotesBook();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(sent(client).at(-1)).toEqual({ v: 3, pageIndex: 1, counts: [0, 0, 0], notes: [] });
  });
});

describe('counted sections in a group (#190, ADR 0040 C1, security S5)', () => {
  // test/helpers/repeat.ts `sectionsDocValue` with notes on page 1, so every
  // leader send is v3. Ordinals: 0 = A (N 7), 1 = B "Garden lines" (N 7),
  // 2 = verse (N 3), 3-5 = page 2 sections (N 4, 5 hidden, 2).
  const book = () => {
    const value = sectionsDocValue() as { pages: Record<string, unknown>[] } & Record<
      string,
      unknown
    >;
    value.pages[0]!['notes'] = [{ id: 'tea', title: 'Tea', text: 'Mint.' }];
    return value;
  };
  const sectionsFetch: FetchLike = () => Promise.resolve(new Response(JSON.stringify(book())));
  const zeros = [0, 0, 0, 0, 0, 0];
  const v3 = (pageIndex: number, counts: number[], notes: number[] = []) => ({
    hasPosition: true,
    position: { v: 3, pageIndex, counts, notes },
  });
  const FSI = String.fromCharCode(0x2068);
  const PDI = String.fromCharCode(0x2069);
  const sectionA = () => screen.getByRole('group', { name: `${FSI}Passage A${PDI}` });
  const sectionB = () => screen.getByRole('group', { name: `${FSI}Garden lines${PDI}` });
  const shownIn = (group: HTMLElement) => {
    const b = group.querySelector('[data-repeat-badge]');
    if (b === null) return null;
    return b.tagName === 'BUTTON'
      ? b.textContent
      : b.querySelector('[aria-hidden="true"]')!.textContent;
  };
  const options = (client: FakeSyncClient) =>
    (client.calls.get('updatePosition') ?? []).map((args) => args[1]);

  async function openSections() {
    const client = new FakeSyncClient();
    client.codes = CODES;
    const rendered = await renderGroupApp({ client, location: SRC, fetchImpl: sectionsFetch });
    const result = await testLoader(sectionsFetch).load({ kind: 'url', url: URL_ });
    if (!result.ok) throw new Error('load');
    return { ...rendered, client, metadata: { ...result.content.metadata } };
  }

  async function leadSections(position = v3(0, zeros)) {
    const opened = await openSections();
    act(() => opened.client.lead(position));
    return opened;
  }

  async function followSections(position: ReturnType<typeof v3> | { hasPosition: false }) {
    const opened = await openSections();
    opened.storage.setItem(
      POINTER_KEY,
      JSON.stringify({ v: 1, groupId: GROUP_ID, mode: 'following', ack: null, qrShown: false }),
    );
    act(() => opened.client.follow({ metadata: opened.metadata, ...position }));
    return opened;
  }

  it('a section tap sends its count at its ordinal, with the open notes and keepFinished', async () => {
    const { client } = await leadSections(v3(0, zeros, [0]));
    fireEvent.click(within(sectionB()).getByRole('button', { name: /^Repeat counter/ }));
    expect(shownIn(sectionB())).toBe('1/7');
    expect(sent(client)).toEqual([{ v: 3, pageIndex: 0, counts: [0, 1, 0, 0, 0, 0], notes: [0] }]);
    expect(options(client)).toEqual([{ keepFinished: true }]);
  });

  it('a section Reset asks first, then sends with keepFinished; a page move does not keep', async () => {
    const { client } = await leadSections(v3(0, [3, 0, 0, 0, 0, 0]));
    fireEvent.click(within(sectionA()).getByRole('button', { name: /^Reset counter/ }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Reset' }));
    expect(shownIn(sectionA())).toBe('0/7');
    expect(sent(client)).toEqual([{ v: 3, pageIndex: 0, counts: zeros, notes: [] }]);
    expect(options(client)).toEqual([{ keepFinished: true }]);
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(options(client).at(-1)).toEqual({ keepFinished: false });
  });

  it('a member sees every section count read-only and follows changes', async () => {
    const { client } = await followSections(v3(0, [3, 0, 0, 0, 0, 0]));
    expect(screen.queryByRole('button', { name: /^Repeat counter|^Reset counter/ })).toBeNull();
    expect(shownIn(sectionA())).toBe('3/7');
    expect(shownIn(sectionB())).toBe('0/7');
    act(() => client.patchGroup(v3(0, [3, 2, 0, 0, 0, 0])));
    expect(shownIn(sectionB())).toBe('2/7');
    expect(client.count('updatePosition')).toBe(0);
  });

  it('a late joiner sees the current counts at once, unannounced', async () => {
    await followSections(v3(0, [7, 4, 1, 0, 0, 0]));
    expect(shownIn(sectionA())).toBe('7/7');
    expect(shownIn(sectionB())).toBe('4/7');
    expect(live()).not.toContain('of 7');
  });

  it('a member hears a section change by the section name', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { client } = await followSections(v3(0, zeros));
    vi.setSystemTime(Date.now() + 5000);
    act(() => client.patchGroup(v3(0, [1, 0, 0, 0, 0, 0])));
    expect(live()).toBe(`${FSI}Passage A${PDI}: 1 of 7`);
  });

  it('never announces a section this device hides; once shown, the next change is (S10)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { client } = await followSections(v3(1, zeros));
    vi.setSystemTime(Date.now() + 5000);
    // Ordinal 4 is page 2's second section, hidden by the "extra" flag (off).
    act(() => client.patchGroup(v3(1, [0, 0, 0, 0, 1, 0])));
    expect(live()).not.toContain('of 5');
    showFlag('Extra lines');
    vi.setSystemTime(Date.now() + 5000);
    act(() => client.patchGroup(v3(1, [0, 0, 0, 0, 2, 0])));
    expect(live()).toBe(`${FSI}Hidden passage${PDI}: 2 of 5`);
  });

  it('counts that miss the sections book are ignored as a whole; the page is followed', async () => {
    const { client } = await followSections(v3(0, [1, 0, 0, 0, 0, 0]));
    act(() => client.patchGroup(v3(1, [1, 0, 0, 0, 6, 0])));
    expect(screen.getByText(/^\d+ \/ \d+$/).textContent).toMatch(/^2 \//);
    // The last good counts stay (a hidden section's 6 is over its N of 5).
    expect(shownIn(screen.getByRole('group', { name: 'section 1' }))).toBe('0/4');
    act(() => client.patchGroup(v3(1, [1, 0, 0, 3, 0, 0])));
    expect(shownIn(screen.getByRole('group', { name: 'section 1' }))).toBe('3/4');
  });

  it('offline section taps stay pending, then are sent on reconnect', async () => {
    const { client } = await leadSections(v3(0, zeros));
    act(() =>
      client.setSnapshot({
        connection: { status: 'reconnecting', attempt: 1 } as never,
        group: {
          status: 'rejoining',
          groupId: GROUP_ID,
          role: 'leader',
          metadata: null,
          ...v3(0, zeros),
        },
      }),
    );
    const badgeB = within(sectionB()).getByRole('button', { name: /^Repeat counter/ });
    fireEvent.click(badgeB);
    fireEvent.click(badgeB);
    expect(badgeB.getAttribute('aria-label')).toContain('Not sent yet');
    expect(client.count('updatePosition')).toBe(0);
    act(() => client.lead(v3(0, zeros)));
    expect(sent(client)).toEqual([{ v: 3, pageIndex: 0, counts: [0, 2, 0, 0, 0, 0], notes: [] }]);
    expect(options(client)).toEqual([{ keepFinished: true }]);
  });
});
