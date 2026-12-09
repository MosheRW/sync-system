import type { ThemeSetting } from './theme-store.js';

/** The attribute on `<html>` the tokens read (`tokens.css`, ADR 0036 G1). */
export const THEME_ATTRIBUTE = 'data-theme';

/**
 * Puts the setting on the root element: `light` or `dark` sets the attribute
 * to that constant, `system` removes it (the media query decides). Only the
 * constant name and the two literal values chosen here are ever written
 * (security C5).
 */
export function applyTheme(root: HTMLElement, setting: ThemeSetting): void {
  switch (setting) {
    case 'light':
      root.setAttribute(THEME_ATTRIBUTE, 'light');
      return;
    case 'dark':
      root.setAttribute(THEME_ATTRIBUTE, 'dark');
      return;
    default:
      root.removeAttribute(THEME_ATTRIBUTE);
  }
}
