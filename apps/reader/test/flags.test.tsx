import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ReadingScreen } from '../src/components/ReadingScreen.js';
import { type FlagStore, createFlagStore } from '../src/flags/flag-store.js';
import { I18nProvider, type UiLanguage } from '../src/i18n/index.js';
import { anchorDelta, pickAnchor } from '../src/navigation/use-scroll-anchor.js';
import { readingReady } from './helpers/app.js';
import { createAsLeader, renderGroupApp } from './helpers/group.js';
import { loaded } from './helpers/render.js';
import { MemoryStorage } from './helpers/storage.js';

const KEY = 'reader:v1:flags:test/flags';

/** Three pages; page 1 mixes plain and conditional blocks. */
function flagDoc(): Record<string, unknown> {
  return {
    schemaVersion: 2,
    contentId: 'test/flags',
    title: 'Flags',
    lang: 'en',
    dir: 'ltr',
    flags: [
      { id: 'morning', label: 'Morning' },
      { id: 'evening', label: 'Evening' },
    ],
    pages: [
      {
        blocks: [
          { text: 'Always' },
          { type: 'instruction', text: 'Morning only', when: 'morning' },
          { type: 'verse', text: 'Evening only', when: 'evening' },
          { text: 'Also always' },
        ],
      },
      { blocks: [{ text: 'Page two' }] },
      { blocks: [{ text: 'Page three' }] },
    ],
  };
}

function renderFlags(
  options: {
    doc?: Record<string, unknown>;
    store?: FlagStore | null;
    inGroup?: boolean;
    lang?: UiLanguage;
  } = {},
) {
  return render(
    <I18nProvider lang={options.lang ?? 'en'}>
      <ReadingScreen
        content={loaded(options.doc ?? flagDoc())}
        {...(options.store !== undefined ? { flagStore: options.store } : {})}
        {...(options.inGroup !== undefined ? { inGroup: options.inGroup } : {})}
      />
    </I18nProvider>,
  );
}

function texts(): string[] {
  return Array.from(screen.getByRole('article').querySelectorAll('[data-block-index]')).map(
    (el) => el.textContent ?? '',
  );
}

function sectionsButton(): HTMLElement {
  return screen.getByRole('button', { name: /^Sections/ });
}

function openSheet(): HTMLElement {
  fireEvent.click(sectionsButton());
  return screen.getByRole('dialog', { name: 'What to show' });
}

describe('conditional blocks (#123 AC14, AC16)', () => {
  it('hides blocks whose flag is off: no gap, no marker', () => {
    renderFlags();
    expect(texts()).toEqual(['Always', 'Also always']);
    expect(screen.getByRole('article').textContent).not.toContain('Morning');
  });

  it('keeps the file index as data-block-index', () => {
    renderFlags();
    const indexes = Array.from(
      screen.getByRole('article').querySelectorAll<HTMLElement>('[data-block-index]'),
    ).map((el) => el.dataset['blockIndex']);
    expect(indexes).toEqual(['0', '3']);
  });

  it('shows a block when its flag is on; the counter and progress stay the same', () => {
    renderFlags();
    const counter = screen.getByText('1 / 3');
    const progress = document.querySelector('progress')!;
    const before = [progress.value, progress.max];
    const sheet = openSheet();
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Morning' }));
    expect(texts()).toEqual(['Always', 'Instruction: Morning only', 'Also always']);
    expect(counter.textContent).toBe('1 / 3');
    expect([progress.value, progress.max]).toEqual(before);
  });
});

describe('Sections button (#123 design 5.1, AC15)', () => {
  it('is absent for a book without flags (v1 or v2)', () => {
    const v1 = {
      schemaVersion: 1,
      contentId: 'test/v1',
      pages: [{ blocks: [{ text: 'x' }] }],
    };
    const { unmount } = renderFlags({ doc: v1 });
    expect(screen.queryByRole('button', { name: /Sections/ })).toBeNull();
    unmount();
    renderFlags({
      doc: { schemaVersion: 2, contentId: 'test/v2', pages: [{ blocks: [{ text: 'x' }] }] },
    });
    expect(screen.queryByRole('button', { name: /Sections/ })).toBeNull();
  });

  it('names the count of flags on and says it opens a dialog', () => {
    renderFlags();
    const button = sectionsButton();
    expect(button.getAttribute('aria-label')).toBe('Sections');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    const sheet = openSheet();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Evening' }));
    expect(button.getAttribute('aria-label')).toBe('Sections, 1 shown');
    expect(button.textContent).toContain('Sections · 1');
  });

  it('sits in the header before the Group slot', () => {
    renderFlags();
    const header = screen.getByRole('banner');
    expect(header.contains(sectionsButton())).toBe(true);
  });

  it('uses the Hebrew strings with a Hebrew interface', () => {
    renderFlags({ lang: 'he' });
    expect(screen.getByRole('button', { name: 'קטעים' })).toBeDefined();
  });
});

describe('What to show sheet (#123 design 6.2, AC15)', () => {
  it('opens with focus on its title and lists the flags as switches, in file order', () => {
    renderFlags();
    const sheet = openSheet();
    expect(document.activeElement).toBe(
      within(sheet).getByRole('heading', { name: 'What to show' }),
    );
    const switches = within(sheet).getAllByRole('switch');
    expect(switches.map((s) => s.textContent)).toEqual(['MorningHidden', 'EveningHidden']);
    expect(switches.map((s) => s.getAttribute('aria-checked'))).toEqual(['false', 'false']);
    expect(
      within(sheet).getByText('Turn on the parts that apply now. Only this device changes.'),
    ).toBeDefined();
  });

  it('isolates flag labels with the document direction and language', () => {
    renderFlags();
    const sheet = openSheet();
    const label = within(sheet).getByRole('switch', { name: 'Morning' }).querySelector('bdi')!;
    expect(label.getAttribute('dir')).toBe('ltr');
    expect(label.getAttribute('lang')).toBe('en');
  });

  it('toggles at once: aria-checked, the state word and the page behind', () => {
    renderFlags();
    const sheet = openSheet();
    const morning = within(sheet).getByRole('switch', { name: 'Morning' });
    fireEvent.click(morning);
    expect(morning.getAttribute('aria-checked')).toBe('true');
    expect(morning.textContent).toContain('Shown');
    expect(texts()).toContain('Instruction: Morning only');
    fireEvent.click(morning);
    expect(morning.getAttribute('aria-checked')).toBe('false');
    expect(texts()).not.toContain('Instruction: Morning only');
  });

  it('shows Hide all only while a flag is on; it turns every flag off and keeps focus in the sheet', () => {
    renderFlags();
    const sheet = openSheet();
    expect(within(sheet).queryByRole('button', { name: 'Hide all' })).toBeNull();
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Morning' }));
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Evening' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Hide all' }));
    expect(
      within(sheet)
        .getAllByRole('switch')
        .map((s) => s.getAttribute('aria-checked')),
    ).toEqual(['false', 'false']);
    expect(texts()).toEqual(['Always', 'Also always']);
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Done' }));
  });

  it('closes on Done and on Esc, returning focus to Sections', () => {
    renderFlags();
    sectionsButton().focus();
    let sheet = openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(sectionsButton());
    sheet = openSheet();
    fireEvent.keyDown(sheet, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(sectionsButton());
  });

  it('closes on the Close button', () => {
    renderFlags();
    const sheet = openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says choices are remembered on this device when they can be saved (Gate 2, L6)', () => {
    renderFlags({ store: createFlagStore(new MemoryStorage()) });
    const sheet = openSheet();
    expect(within(sheet).getByText('Remembered on this device. Hide all clears it.')).toBeDefined();
    expect(within(sheet).queryByText(/can't be saved/)).toBeNull();
  });

  it("says choices can't be saved without storage, and toggles still work", () => {
    renderFlags({ store: null });
    const sheet = openSheet();
    expect(
      within(sheet).getByText(
        "These choices can't be saved on this device. They reset when you close it.",
      ),
    ).toBeDefined();
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Morning' }));
    expect(texts()).toContain('Instruction: Morning only');
  });

  it('adds the group line only in a group', () => {
    const { unmount } = renderFlags({ inGroup: true });
    expect(within(openSheet()).getByText("This choice isn't shared with the group.")).toBeDefined();
    unmount();
    renderFlags({ inGroup: false });
    expect(within(openSheet()).queryByText(/shared with the group/)).toBeNull();
  });

  it('keeps choices across a remount, in this book only', () => {
    const memory = new MemoryStorage();
    const store = createFlagStore(memory);
    const { unmount } = renderFlags({ store });
    fireEvent.click(within(openSheet()).getByRole('switch', { name: 'Evening' }));
    expect(memory.getItem(KEY)).toBe('{"v":1,"on":["evening"]}');
    unmount();
    renderFlags({ store });
    expect(texts()).toEqual(['Always', 'Evening only', 'Also always']);
    expect(sectionsButton().getAttribute('aria-label')).toBe('Sections, 1 shown');
  });
});

describe('flags stay on this device (#123 AC19, security C11)', () => {
  const SRC = { search: '?src=https%3A%2F%2Fcontent.example.org%2Fflags.json' };

  it('sends only {v:1,pageIndex} and the three metadata fields, never a flag', async () => {
    const flagStorage = new MemoryStorage();
    const { client } = await renderGroupApp({
      location: SRC,
      flagStorage,
      fetchImpl: () => Promise.resolve(new Response(JSON.stringify(flagDoc()))),
    });
    await createAsLeader(client);
    for (const dialog of screen.queryAllByRole('dialog')) {
      fireEvent.keyDown(dialog, { key: 'Escape' });
    }
    fireEvent.click(within(openSheet()).getByRole('switch', { name: 'Morning' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    await readingReady(/^2 \/ 3$/);

    const [metadata] = client.args('createGroup') as [Record<string, unknown>];
    expect(Object.keys(metadata).sort()).toEqual(['contentId', 'fingerprint', 'schemaVersion']);
    expect(metadata['schemaVersion']).toBe(2);
    expect(client.calls.get('updatePosition')).toEqual([
      [{ v: 1, pageIndex: 1 }, { keepFinished: false }],
    ]);
    const everything = JSON.stringify([...client.calls.entries()]);
    expect(everything).not.toContain('morning');
    expect(everything).not.toContain('Morning');
    expect(flagStorage.getItem(KEY)).toBe('{"v":1,"on":["morning"]}');
    expect(window.location.href).not.toContain('morning');
  });
});

/** Page 1 plain, page 2 only for morning, page 3 for morning or evening. */
function hiddenDoc(): Record<string, unknown> {
  return {
    ...flagDoc(),
    pages: [
      { blocks: [{ text: 'Plain page' }] },
      {
        blocks: [
          { text: 'Morning A', when: 'morning' },
          { type: 'verse', text: 'Morning B', when: 'morning' },
        ],
      },
      {
        blocks: [
          { text: 'Morning C', when: 'morning' },
          { text: 'Evening C', when: 'evening' },
        ],
      },
    ],
  };
}

function politeRegion(): HTMLElement {
  return screen.getAllByRole('status').find((el) => el.getAttribute('aria-live') === 'polite')!;
}

const NOTICE = { name: 'Nothing to show on this page' };

describe('all-hidden notice (#123 AC17, design 6.3, 8.2)', () => {
  it('shows the notice on a page whose blocks are all hidden; the page still counts', () => {
    renderFlags({ doc: hiddenDoc() });
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(screen.getByText('2 / 3')).toBeDefined();
    const notice = screen.getByRole('region', NOTICE);
    expect(notice.textContent).toContain('This page is only for: Morning.');
    expect(notice.querySelector('bdi')!.getAttribute('dir')).toBe('ltr');
    expect(document.activeElement).not.toBe(within(notice).getByRole('button'));
  });

  it('announces the all-hidden page instead of the plain page announcement', () => {
    renderFlags({ doc: hiddenDoc() });
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(politeRegion().textContent).toBe('Page 2 of 3. Nothing to show on this page.');
    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    expect(politeRegion().textContent).toBe('Page 1 of 3');
  });

  it('with one flag, Show "<label>" turns it on and moves focus to the article', () => {
    renderFlags({ doc: hiddenDoc() });
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: 'Show "Morning"' }));
    expect(screen.queryByRole('region', NOTICE)).toBeNull();
    expect(texts()).toEqual(['Morning A', 'Morning B']);
    expect(document.activeElement).toBe(screen.getByRole('article'));
  });

  it('with several flags, Choose what to show opens the sheet; focus goes to the article once the notice is gone', () => {
    renderFlags({ doc: hiddenDoc() });
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    const notice = screen.getByRole('region', NOTICE);
    expect(notice.textContent).toContain('This page is only for: Morning, Evening.');
    const choose = within(notice).getByRole('button', { name: 'Choose what to show' });
    choose.focus();
    fireEvent.click(choose);
    const sheet = screen.getByRole('dialog', { name: 'What to show' });
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Evening' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(texts()).toEqual(['Evening C']);
    expect(document.activeElement).toBe(screen.getByRole('article'));
  });

  it('returns focus to the notice button when nothing was turned on', () => {
    renderFlags({ doc: hiddenDoc() });
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    const choose = screen.getByRole('button', { name: 'Choose what to show' });
    choose.focus();
    fireEvent.click(choose);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(document.activeElement).toBe(choose);
  });

  it('adds the group line in a group, in the interface language', () => {
    renderFlags({ doc: hiddenDoc(), inGroup: true, lang: 'he' });
    // An LTR book: ArrowRight is next, whatever the interface direction.
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    const notice = screen.getByRole('region', { name: 'אין מה להציג בעמוד הזה' });
    expect(notice.getAttribute('lang')).toBe('he');
    expect(notice.getAttribute('dir')).toBe('rtl');
    expect(notice.textContent).toContain('ייתכן שהקבוצה קוראת חלק שמוסתר אצלך.');
  });
});

describe('scroll anchoring (#123 D5, security C9)', () => {
  it('picks the first block below the sticky header and measures the shift', () => {
    const boxes = [
      { index: 0, top: -200, bottom: -20 },
      { index: 3, top: 30, bottom: 300 },
      { index: 5, top: 310, bottom: 500 },
    ];
    expect(pickAnchor(boxes, 48)).toEqual({ index: 3, top: 30 });
    expect(pickAnchor(boxes, 600)).toBeNull();
    expect(anchorDelta({ index: 3, top: 30 }, 130)).toBe(100);
    expect(anchorDelta({ index: 3, top: 30 }, null)).toBe(0);
  });

  it('scrolls by the anchor block shift when a flag shows blocks above it', () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
    // Shown blocks are 100 px apart; the first one has scrolled off above the header.
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const article = this.closest('article');
        if (article === null || !this.hasAttribute('data-block-index')) {
          return new DOMRect(0, 0, 0, 0);
        }
        const shown = Array.from(article.querySelectorAll('[data-block-index]'));
        const top = this.dataset['blockIndex'] === '0' ? -500 : shown.indexOf(this) * 100;
        return new DOMRect(0, top, 100, 90);
      });
    try {
      renderFlags();
      const sheet = openSheet();
      // Shown: 'Always' (0, off screen) and 'Also always' (3, top 100): the anchor is block 3.
      // Evening shows the verse (2) above it: block 3 moves to 200, so scroll by 100.
      fireEvent.click(within(sheet).getByRole('switch', { name: 'Evening' }));
      expect(scrollBy).toHaveBeenCalledTimes(1);
      expect(scrollBy).toHaveBeenCalledWith(0, 100);
      // Turning it off: the anchor is now the verse itself, which goes; nothing to keep.
      fireEvent.click(within(sheet).getByRole('switch', { name: 'Evening' }));
      expect(scrollBy).toHaveBeenCalledTimes(1);
    } finally {
      scrollBy.mockRestore();
      rect.mockRestore();
    }
  });
});
