import type { StorageLike } from '../group/session-store.js';

/**
 * The reader's theme setting on this device (ADR 0036 E1): one key, a plain
 * `light` or `dark`; no key means "system". Device-wide, never sent. The
 * storage it is given is already guarded (`safeLocalStorage()`); every call
 * is caught here too. Stored values are untrusted: only an exact `light` or
 * `dark` is read, anything else is removed (security C8). The pre-paint
 * script `public/theme-init.js` reads the same key with the same rule.
 */

/** The storage key; `public/theme-init.js` uses the same literal (a test checks it). */
export const THEME_KEY = 'reader:v1:theme';

export type ThemeSetting = 'system' | 'light' | 'dark';
export type StoredTheme = 'light' | 'dark';

/** Longest stored value looked at; anything longer is removed unparsed. */
export const MAX_THEME_LENGTH = 16;

/**
 * The one validation every read path uses (the store and the cross-tab
 * `storage` event, through `read()`): an exact match, returned as a literal
 * chosen by a `switch`, never the stored string itself (C5, C8).
 */
export function parseStoredTheme(raw: unknown): StoredTheme | null {
  if (typeof raw !== 'string' || raw.length > MAX_THEME_LENGTH) return null;
  switch (raw) {
    case 'light':
      return 'light';
    case 'dark':
      return 'dark';
    default:
      return null;
  }
}

export interface ThemeStore {
  /** False without storage: the setting lasts until the page closes. */
  readonly persistent: boolean;
  /** The stored setting; `system` when nothing valid is stored (an invalid value is removed). */
  read(): ThemeSetting;
  /** Saves the setting (`system` removes the key). `false` when it did not stick. */
  write(setting: ThemeSetting): boolean;
}

export function createThemeStore(storage: StorageLike | null): ThemeStore {
  if (storage === null) {
    return { persistent: false, read: () => 'system', write: () => false };
  }
  const store = storage;
  const get = (): string | null => {
    try {
      return store.getItem(THEME_KEY);
    } catch {
      return null;
    }
  };
  const remove = (): void => {
    try {
      store.removeItem(THEME_KEY);
    } catch {
      // Nothing more to do.
    }
  };

  return {
    persistent: true,
    read() {
      const raw = get();
      if (raw === null) return 'system';
      const theme = parseStoredTheme(raw);
      if (theme === null) {
        remove();
        return 'system';
      }
      return theme;
    },
    write(setting) {
      if (setting === 'system') {
        remove();
        return get() === null;
      }
      const value: StoredTheme = setting === 'dark' ? 'dark' : 'light';
      try {
        store.setItem(THEME_KEY, value);
      } catch {
        return false;
      }
      // The guard swallows write errors; reading back tells whether it stuck.
      return get() === value;
    },
  };
}
