import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  RepeatCounter,
  type RepeatCounterProps,
  verseName,
} from '../src/components/RepeatCounter.js';
import { en } from '../src/i18n/en.js';
import { I18nProvider, type UiLanguage, format } from '../src/i18n/index.js';

function renderCounter(props: Partial<RepeatCounterProps> = {}, lang: UiLanguage = 'en') {
  const all: RepeatCounterProps = {
    count: 3,
    total: 7,
    mode: 'interactive',
    pending: false,
    itemName: 'verse 2',
    onCount: vi.fn(),
    onReset: vi.fn(),
    ...props,
  };
  const result = render(
    <I18nProvider lang={lang}>
      <RepeatCounter {...all} />
    </I18nProvider>,
  );
  return { ...result, props: all };
}

describe('repeat counter badge (#124 AC3, AC17)', () => {
  it('is a real button named with the verse, count and total', () => {
    renderCounter();
    const badge = screen.getByRole('button', {
      name: 'Repeat counter, verse 2: 3 of 7. Tap to count.',
    });
    expect(badge.getAttribute('type')).toBe('button');
    expect(badge.textContent).toBe('3/7');
    expect(badge.hasAttribute('aria-disabled')).toBe(false);
  });

  it('shows the fraction as a left-to-right isolate, also in Hebrew', () => {
    renderCounter({}, 'he');
    const badge = screen.getByRole('button', { name: /^מונה חזרות, verse 2: 3 מתוך 7/ });
    const fraction = badge.querySelector('[dir="ltr"]');
    expect(fraction?.textContent).toBe('3/7');
    expect(badge.closest('[dir]')?.getAttribute('dir')).toBe('rtl');
  });

  it('hides its icons from assistive technology', () => {
    renderCounter();
    const badge = screen.getByRole('button', { name: /Repeat counter/ });
    const icons = badge.querySelectorAll('svg');
    expect(icons).toHaveLength(1);
    expect(icons[0]!.getAttribute('aria-hidden')).toBe('true');
  });

  it('is done at N: a check, aria-disabled, still focusable, the done name', () => {
    const { props } = renderCounter({ count: 7 });
    const badge = screen.getByRole('button', { name: 'Repeat counter, verse 2: 7 of 7. Done.' });
    expect(badge.getAttribute('aria-disabled')).toBe('true');
    expect(badge.hasAttribute('disabled')).toBe(false);
    badge.focus();
    expect(document.activeElement).toBe(badge);
    fireEvent.click(badge);
    expect(props.onCount).not.toHaveBeenCalled();
  });

  it('counts on a click (Enter and Space are native button activation)', () => {
    const { props } = renderCounter();
    fireEvent.click(screen.getByRole('button', { name: /Repeat counter/ }));
    expect(props.onCount).toHaveBeenCalledTimes(1);
  });

  it('drops held-key repeats of Enter and Space (design F5)', () => {
    renderCounter();
    const badge = screen.getByRole('button', { name: /Repeat counter/ });
    for (const key of ['Enter', ' ']) {
      expect(fireEvent.keyDown(badge, { key, repeat: true })).toBe(false);
      expect(fireEvent.keyDown(badge, { key, repeat: false })).toBe(true);
    }
  });

  it('adds the pending suffix and a hidden marker (design 5.1)', () => {
    renderCounter({ pending: true });
    const badge = screen.getByRole('button', {
      name: 'Repeat counter, verse 2: 3 of 7. Tap to count. Not sent yet.',
    });
    expect(badge.querySelector('[aria-hidden="true"]:not(svg)')).not.toBeNull();
  });

  it('shows Reset only above 0, named for the verse, and hands it the badge', () => {
    const { props } = renderCounter();
    const reset = screen.getByRole('button', { name: 'Reset counter, verse 2' });
    fireEvent.click(reset);
    expect(props.onReset).toHaveBeenCalledWith(
      screen.getByRole('button', { name: /Repeat counter/ }),
    );
  });

  it('has no Reset at 0, and no reserved place unless asked (#190 design 4.3)', () => {
    const { container, unmount } = renderCounter({ count: 0 });
    expect(screen.queryByRole('button', { name: /Reset counter/ })).toBeNull();
    expect(container.querySelector('[data-reset-slot]')).toBeNull();
    unmount();
    const reserved = renderCounter({ count: 0, reserveReset: true });
    const slot = reserved.container.querySelector('[data-reset-slot]')!;
    expect(slot.getAttribute('aria-hidden')).toBe('true');
    expect(slot.textContent).toBe('');
  });

  it('keeps page keys to itself (design 8.3)', () => {
    const { container } = renderCounter();
    expect(container.querySelector('[data-own-keys]')).not.toBeNull();
  });

  it('mirrors only the reset arrow in an RTL interface (CSS)', () => {
    const css = readFileSync(
      join(import.meta.dirname, '..', 'src', 'components', 'RepeatCounter.module.css'),
      'utf8',
    );
    expect(css).toMatch(/\.cluster:dir\(rtl\) \.resetIcon \{\s*transform: scaleX\(-1\);/);
    expect(css).toMatch(/min-block-size: var\(--size-target\)/);
    expect(css).toMatch(/touch-action: manipulation/);
    // Tokens only (ADR 0002): no raw colours or pixel sizes in a declaration.
    expect(css).not.toMatch(/:\s*#[0-9a-f]{3,6}\b|\d+px/i);
  });
});

describe('repeat counter for members (#124 D2, design 4.4)', () => {
  it('is plain text with a hidden sentence, no button and no Reset', () => {
    const { container } = renderCounter({
      mode: 'readonly',
      onCount: undefined,
      onReset: undefined,
    });
    expect(screen.queryByRole('button')).toBeNull();
    const badge = container.querySelector('[data-repeat-badge]')!;
    expect(badge.tagName).toBe('SPAN');
    expect(badge.querySelector('.visually-hidden')?.textContent).toBe(
      'Repeat counter, verse 2: 3 of 7. The leader counts.',
    );
    const face = badge.querySelector('[aria-hidden="true"]')!;
    expect(face.textContent).toBe('3/7');
    expect(container.querySelector('[data-own-keys]')).toBeNull();
  });

  it('shows the done state read-only', () => {
    const { container } = renderCounter({ mode: 'readonly', count: 7 });
    expect(container.querySelector('.visually-hidden')?.textContent).toBe(
      'Repeat counter, verse 2: 7 of 7. Done.',
    );
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('verse name (design 7)', () => {
  const fmt = (template: string, values?: Readonly<Record<string, string | number>>) =>
    format('en', template, values);

  it('uses the label in a first-strong isolate', () => {
    const name = verseName('א', 4, en, fmt);
    expect(name.codePointAt(0)).toBe(0x2068);
    expect(name.codePointAt(name.length - 1)).toBe(0x2069);
    expect(name.slice(1, -1)).toBe('א');
  });

  it('falls back to "verse n"', () => {
    expect(verseName(undefined, 4, en, fmt)).toBe('verse 4');
  });

  it('never expands placeholders inside a label', () => {
    const name = verseName('{count}', 1, en, fmt);
    expect(fmt(en.repeatAnnounceCount, { verse: name, count: 2, total: 3 })).toContain('{count}');
  });
});
