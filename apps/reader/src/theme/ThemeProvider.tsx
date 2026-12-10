import { type ReactNode, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { StorageLike } from '../group/session-store.js';
import { applyTheme } from './theme-dom.js';
import { THEME_KEY, type ThemeSetting, createThemeStore } from './theme-store.js';
import { type Theme, ThemeContext, nextTheme } from './use-theme.js';

export interface ThemeProviderProps {
  /** The guarded `localStorage` (`safeLocalStorage()`); `null`: not kept across loads. */
  storage: StorageLike | null;
  /** Where `data-theme` goes; the document's `<html>` by default. */
  root?: HTMLElement;
  children?: ReactNode;
}

/**
 * The app-wide theme setting (#183 design 6, ADR 0036 E1). Starts from the
 * store (the pre-paint script has already applied the same value), applies
 * every change to `<html>` at once, saves it, and follows changes made in
 * other tabs. Nothing here reaches the sync layer (security C9).
 */
export function ThemeProvider({ storage, root, children }: ThemeProviderProps) {
  const store = useMemo(() => createThemeStore(storage), [storage]);
  const [setting, setSetting] = useState<ThemeSetting>(() => store.read());
  const target = root ?? document.documentElement;

  useLayoutEffect(() => {
    applyTheme(target, setting);
  }, [target, setting]);

  // Another tab changed (or cleared) the setting: read it again through the
  // store's validation, never from the event's value (security C8).
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== THEME_KEY) return;
      setSetting(store.read());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [store]);

  const theme = useMemo(
    (): Theme => ({
      setting,
      persistent: store.persistent,
      cycle: () => {
        const next = nextTheme(setting);
        // Saved at once, from the user action; a failed save is silent (design F3).
        store.write(next);
        setSetting(next);
        return next;
      },
    }),
    [setting, store],
  );

  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}
