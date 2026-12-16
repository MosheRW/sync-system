import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ReadingScreen } from '../src/components/ReadingScreen.js';
import { I18nProvider, type UiLanguage } from '../src/i18n/index.js';
import { ThemeProvider } from '../src/theme/ThemeProvider.js';
import { THEME_KEY } from '../src/theme/theme-store.js';
import { createAsLeader, renderGroupApp } from './helpers/group.js';
import { readingReady } from './helpers/app.js';
import { loaded, sampleText } from './helpers/render.js';
import { MemoryStorage, THROWING_STORAGE } from './helpers/storage.js';
import type { StorageLike } from '../src/group/session-store.js';

// The theme control (#183 design 5.2, 6; security C9). Invented text.

afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
});

const SPREAD_BOOK = {
  schemaVersion: 3,
  contentId: 'test/walk',
  title: 'A walk',
  layout: 'spread',
  pages: [
    { blocks: [{ type: 'heading', text: 'Morning' }, { text: 'Rain on the road.' }] },
    { blocks: [{ text: 'The bridge is old.' }] },
  ],
};

function renderScreen(
  content = loaded(sampleText('verses-he')),
  storage: StorageLike | null = new MemoryStorage(),
  lang: UiLanguage = 'en',
) {
  return render(
    <ThemeProvider storage={storage}>
      <I18nProvider lang={lang}>
        <ReadingScreen content={content} />
      </I18nProvider>
    </ThemeProvider>,
  );
}

function toggle(): HTMLButtonElement {
  return within(screen.getByRole('banner')).getByRole('button', { name: /^(Theme|ערכת נושא):/ });
}

/** The reading screen's one polite region (#24 design 9). */
function status(): HTMLElement {
  return screen.getByRole('status');
}

describe('theme control (#183 design 5.2)', () => {
  it('is in the header of a standard book', () => {
    renderScreen();
    expect(toggle().tagName).toBe('BUTTON');
    expect(toggle().getAttribute('type')).toBe('button');
    expect(toggle().hasAttribute('aria-pressed')).toBe(false);
  });

  it('is in the header of a spread book, before the end controls', () => {
    renderScreen(loaded(SPREAD_BOOK));
    const end = screen.getByRole('banner').querySelector('.headerEnd')!;
    expect(end.firstElementChild).toBe(toggle());
  });

  it('cycles system -> light -> dark -> system with names, icons and the attribute', () => {
    const storage = new MemoryStorage();
    renderScreen(undefined, storage);
    const steps: [string, string, string | null, string | null][] = [
      ['Theme: system. Switch to light', 'system', null, null],
      ['Theme: light. Switch to dark', 'light', 'light', 'light'],
      ['Theme: dark. Switch to system', 'dark', 'dark', 'dark'],
      ['Theme: system. Switch to light', 'system', null, null],
    ];
    for (const [i, [name, icon, attribute, stored]] of steps.entries()) {
      if (i > 0) fireEvent.click(toggle());
      expect(toggle().getAttribute('aria-label')).toBe(name);
      expect(toggle().getAttribute('title')).toBe(name);
      expect(toggle().querySelector('svg')!.getAttribute('data-icon')).toBe(icon);
      expect(document.documentElement.getAttribute('data-theme')).toBe(attribute);
      expect(storage.getItem(THEME_KEY)).toBe(stored);
    }
  });

  it('announces the new setting only after a press, in the shared polite region', () => {
    renderScreen();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(status().getAttribute('aria-live')).toBe('polite');
    expect(status().textContent).toBe('');
    fireEvent.click(toggle());
    expect(status().textContent).toBe('Theme: light');
    fireEvent.click(toggle());
    expect(status().textContent).toBe('Theme: dark');
  });

  it('speaks Hebrew in a Hebrew interface', () => {
    renderScreen(undefined, new MemoryStorage(), 'he');
    expect(toggle().getAttribute('aria-label')).toBe('ערכת נושא: לפי המערכת. מעבר לבהיר');
    fireEvent.click(toggle());
    expect(toggle().getAttribute('aria-label')).toBe('ערכת נושא: בהיר. מעבר לכהה');
    expect(status().textContent).toBe('ערכת נושא: בהיר');
    fireEvent.click(toggle());
    expect(toggle().getAttribute('aria-label')).toBe('ערכת נושא: כהה. מעבר ללפי המערכת');
  });

  it('keeps focus on the control', () => {
    renderScreen();
    toggle().focus();
    fireEvent.click(toggle());
    expect(document.activeElement).toBe(toggle());
  });

  it('starts from the stored setting', () => {
    const storage = new MemoryStorage();
    storage.setItem(THEME_KEY, 'dark');
    renderScreen(undefined, storage);
    expect(toggle().getAttribute('aria-label')).toBe('Theme: dark. Switch to system');
    expect(status().textContent).toBe('');
  });

  it.each<[string, StorageLike | null]>([
    ['no storage', null],
    ['a throwing storage', THROWING_STORAGE],
  ])('works for this page view with %s, silently', (_name, storage) => {
    renderScreen(undefined, storage);
    fireEvent.click(toggle());
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(status().textContent).toBe('Theme: light');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the theme and the spread layout never reach the sync layer (C9, #185)', () => {
  it('sends no position update for theme presses or a spread book shown', async () => {
    const themeStorage = new MemoryStorage();
    const { client } = await renderGroupApp({
      location: { search: '?src=https%3A%2F%2Fcontent.example.org%2Fspread.json' },
      fetchImpl: () => Promise.resolve(new Response(JSON.stringify(SPREAD_BOOK))),
      themeStorage,
    });
    await createAsLeader(client);
    for (const dialog of screen.queryAllByRole('dialog')) {
      fireEvent.keyDown(dialog, { key: 'Escape' });
    }
    const before = client.count('updatePosition');
    expect(before).toBe(0);

    for (let i = 0; i < 3; i++) fireEvent.click(toggle());
    await act(async () => {
      await Promise.resolve();
    });
    expect(client.count('updatePosition')).toBe(0);

    // The existing page-turn path still sends exactly one update; a page
    // move resets the finished flags (#185), and nothing else rides along.
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    await readingReady(/^2 \/ 2$/);
    expect(client.calls.get('updatePosition')).toEqual([
      [{ v: 1, pageIndex: 1 }, { keepFinished: false }],
    ]);
    const everything = JSON.stringify([...client.calls.entries()]);
    expect(everything).not.toMatch(/theme|spread|layout/i);
  });
});
