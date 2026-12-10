import { createContext, useContext } from 'react';
import type { ThemeSetting } from './theme-store.js';

export interface Theme {
  /** The current setting (`system` follows the device). */
  setting: ThemeSetting;
  /** Moves to the next setting (system -> light -> dark -> system); returns it. */
  cycle(): ThemeSetting;
  /** False when the setting can't be kept on this device. */
  persistent: boolean;
}

/** The order the theme control steps through (#183 design 5.2). */
export function nextTheme(setting: ThemeSetting): ThemeSetting {
  switch (setting) {
    case 'system':
      return 'light';
    case 'light':
      return 'dark';
    default:
      return 'system';
  }
}

/** Outside a provider (some tests): system, and pressing does nothing lasting. */
const NO_PROVIDER: Theme = { setting: 'system', cycle: () => 'system', persistent: false };

export const ThemeContext = createContext<Theme>(NO_PROVIDER);

export function useTheme(): Theme {
  return useContext(ThemeContext);
}
