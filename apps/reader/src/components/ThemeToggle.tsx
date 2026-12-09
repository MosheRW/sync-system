import { useI18n } from '../i18n/index.js';
import type { Messages } from '../i18n/en.js';
import type { ThemeSetting } from '../theme/theme-store.js';
import { nextTheme, useTheme } from '../theme/use-theme.js';
import styles from './ReadingScreen.module.css';

function themeName(setting: ThemeSetting, t: Messages): string {
  switch (setting) {
    case 'light':
      return t.themeLight;
    case 'dark':
      return t.themeDark;
    default:
      return t.themeSystem;
  }
}

/** Monitor (system), sun (light), moon (dark): the current setting. */
function ThemeIcon({ setting }: { setting: ThemeSetting }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={styles.themeIcon}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      data-icon={setting}
    >
      {setting === 'light' ? (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
        </>
      ) : setting === 'dark' ? (
        <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
      ) : (
        <>
          <rect x="3" y="4" width="18" height="12" rx="1.5" />
          <path d="M8.5 20h7M12 16v4" />
        </>
      )}
    </svg>
  );
}

export interface ThemeToggleProps {
  /**
   * Says the new setting politely after a press (never on load). The reading
   * screen routes it to its one shared polite region (#24 design 9), like the
   * repeat counter's announcements.
   */
  onAnnounce: (text: string) => void;
}

/**
 * The theme control (#183 design 5.2): one icon-only button showing the
 * current setting; each press cycles system -> light -> dark -> system.
 * Its name states the setting and what a press does. Shown on every book;
 * not gated by the spread layout. Local only: nothing reaches the sync layer.
 */
export function ThemeToggle({ onAnnounce }: ThemeToggleProps) {
  const { t, format } = useI18n();
  const theme = useTheme();
  const current = themeName(theme.setting, t);
  const label = format(t.themeToggleName, {
    current,
    next: themeName(nextTheme(theme.setting), t),
  });
  return (
    <button
      type="button"
      className={styles.themeButton}
      aria-label={label}
      title={label}
      onClick={() => {
        const next = theme.cycle();
        onAnnounce(format(t.themeAnnounce, { theme: themeName(next, t) }));
      }}
    >
      <ThemeIcon setting={theme.setting} />
    </button>
  );
}
