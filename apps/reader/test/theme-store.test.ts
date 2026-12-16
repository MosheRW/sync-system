import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../src/theme/ThemeProvider.js';
import { applyTheme } from '../src/theme/theme-dom.js';
import {
  MAX_THEME_LENGTH,
  THEME_KEY,
  createThemeStore,
  parseStoredTheme,
} from '../src/theme/theme-store.js';
import { nextTheme, useTheme } from '../src/theme/use-theme.js';
import { MemoryStorage, THROWING_STORAGE } from './helpers/storage.js';

// The theme setting (#183 design 6, ADR 0036 E1, security C5, C8).

afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
});

describe('parseStoredTheme (C8)', () => {
  it('accepts exactly light and dark', () => {
    expect(parseStoredTheme('light')).toBe('light');
    expect(parseStoredTheme('dark')).toBe('dark');
  });

  it.each([
    'system',
    'Dark',
    ' dark',
    'dark ',
    '"dark"',
    '{"theme":"dark"}',
    '',
    'x'.repeat(MAX_THEME_LENGTH + 1),
  ])('refuses %j', (raw) => {
    expect(parseStoredTheme(raw)).toBeNull();
  });

  it.each([null, undefined, 1, true, {}, ['dark']])('refuses a non-string %j', (raw) => {
    expect(parseStoredTheme(raw)).toBeNull();
  });
});

describe('createThemeStore', () => {
  it('uses the key reader:v1:theme', () => {
    expect(THEME_KEY).toBe('reader:v1:theme');
  });

  it('reads system when nothing is stored, and stores nothing on read', () => {
    const storage = new MemoryStorage();
    expect(createThemeStore(storage).read()).toBe('system');
    expect(storage.keys()).toEqual([]);
  });

  it('writes the plain value and reads it back', () => {
    const storage = new MemoryStorage();
    const store = createThemeStore(storage);
    expect(store.persistent).toBe(true);
    expect(store.write('dark')).toBe(true);
    expect(storage.items.get(THEME_KEY)).toBe('dark');
    expect(store.read()).toBe('dark');
    expect(store.write('light')).toBe(true);
    expect(storage.items.get(THEME_KEY)).toBe('light');
    expect(store.read()).toBe('light');
  });

  it('system removes the key', () => {
    const storage = new MemoryStorage();
    const store = createThemeStore(storage);
    store.write('dark');
    expect(store.write('system')).toBe(true);
    expect(storage.keys()).toEqual([]);
  });

  it.each(['system', 'DARK', 'blue', '<img>', 'x'.repeat(5000)])(
    'removes an invalid stored value %j and reads system',
    (raw) => {
      const storage = new MemoryStorage();
      storage.setItem(THEME_KEY, raw);
      storage.setItem('reader:v1:flags:a/b', '{"v":1,"on":[]}');
      expect(createThemeStore(storage).read()).toBe('system');
      expect(storage.keys()).toEqual(['reader:v1:flags:a/b']);
    },
  );

  it('never throws when the storage throws; writes report failure', () => {
    const store = createThemeStore(THROWING_STORAGE);
    expect(store.read()).toBe('system');
    expect(store.write('dark')).toBe(false);
    expect(() => store.write('system')).not.toThrow();
  });

  it('reports a write that did not stick (a guarded, full storage)', () => {
    const storage = new MemoryStorage();
    vi.spyOn(storage, 'setItem').mockImplementation(() => undefined);
    expect(createThemeStore(storage).write('dark')).toBe(false);
  });

  it('without storage: system, not persistent, writes fail silently', () => {
    const store = createThemeStore(null);
    expect(store.persistent).toBe(false);
    expect(store.read()).toBe('system');
    expect(store.write('dark')).toBe(false);
  });
});

describe('applyTheme (C5)', () => {
  it('sets only the two constant values, removes the attribute for system', () => {
    const root = document.createElement('html');
    const setSpy = vi.spyOn(root, 'setAttribute');
    applyTheme(root, 'dark');
    expect(root.getAttribute('data-theme')).toBe('dark');
    applyTheme(root, 'light');
    expect(root.getAttribute('data-theme')).toBe('light');
    applyTheme(root, 'system');
    expect(root.hasAttribute('data-theme')).toBe(false);
    expect(setSpy.mock.calls).toEqual([
      ['data-theme', 'dark'],
      ['data-theme', 'light'],
    ]);
  });
});

describe('ThemeProvider', () => {
  function setup(storage: MemoryStorage | null) {
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(ThemeProvider, { storage }, children);
    return renderHook(() => useTheme(), { wrapper });
  }

  it('cycles system -> light -> dark -> system', () => {
    expect(nextTheme('system')).toBe('light');
    expect(nextTheme('light')).toBe('dark');
    expect(nextTheme('dark')).toBe('system');
  });

  it('starts from the stored setting and applies it to <html>', () => {
    const storage = new MemoryStorage();
    storage.setItem(THEME_KEY, 'dark');
    const { result } = setup(storage);
    expect(result.current.setting).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('applies and saves every change at once', () => {
    const storage = new MemoryStorage();
    const { result } = setup(storage);
    expect(result.current.setting).toBe('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);

    act(() => void result.current.cycle());
    expect(result.current.setting).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(storage.items.get(THEME_KEY)).toBe('light');

    act(() => void result.current.cycle());
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(storage.items.get(THEME_KEY)).toBe('dark');

    act(() => void result.current.cycle());
    expect(result.current.setting).toBe('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(storage.keys()).toEqual([]);
  });

  it('works without storage for this page view', () => {
    const { result } = setup(null);
    expect(result.current.persistent).toBe(false);
    act(() => void result.current.cycle());
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('follows another tab through the store, never the event value (C8)', () => {
    const storage = new MemoryStorage();
    const { result } = setup(storage);

    storage.setItem(THEME_KEY, 'dark');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY, newValue: 'dark' }));
    });
    expect(result.current.setting).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // A junk value written by another tab: read as system and removed; the
    // event's own value is never applied.
    storage.setItem(THEME_KEY, 'evil');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY, newValue: 'light' }));
    });
    expect(result.current.setting).toBe('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(storage.keys()).toEqual([]);
  });

  it('ignores storage events for other keys; a clear (key null) re-reads', () => {
    const storage = new MemoryStorage();
    storage.setItem(THEME_KEY, 'dark');
    const { result } = setup(storage);
    storage.setItem(THEME_KEY, 'light');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'reader:v1:flags:a/b' }));
    });
    expect(result.current.setting).toBe('dark');
    storage.removeItem(THEME_KEY);
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
    });
    expect(result.current.setting).toBe('system');
  });
});
