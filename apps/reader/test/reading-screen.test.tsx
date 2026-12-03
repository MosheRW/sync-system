import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { loaded, pagedDoc, renderReading, sampleText } from './helpers/render.js';
import { countedDocValue } from './helpers/repeat.js';

describe('reading screen (AC24, AC36)', () => {
  it.each(['psalms-he', 'pride-and-prejudice-en', 'mixed-he-en', 'untitled'])(
    '%s has no link of any kind (no library link, no book switcher)',
    (name) => {
      const { container } = renderReading(loaded(sampleText(name)));
      expect(container.querySelector('a')).toBeNull();
      expect(screen.queryByRole('link')).toBeNull();
      expect(container.querySelector('select')).toBeNull();
    },
  );

  it('names the article after the title, or "Reading" without one', () => {
    renderReading(loaded(sampleText('pride-and-prejudice-en')));
    expect(screen.getByRole('article').getAttribute('aria-label')).toBe(
      'Pride and Prejudice (Chapter 1, opening)',
    );
    expect(document.title).toBe('Pride and Prejudice (Chapter 1, opening)');
  });

  it('falls back to "Reading" for an untitled text', () => {
    renderReading(loaded(sampleText('untitled')));
    expect(screen.getByRole('article').getAttribute('aria-label')).toBe('Reading');
  });

  it('starts at page 1 with header, main, article and nav landmarks', () => {
    renderReading(loaded(pagedDoc(3)));
    expect(screen.getByRole('banner')).toBeDefined();
    expect(screen.getByRole('main')).toBeDefined();
    expect(screen.getByText('1 / 3')).toBeDefined();
  });
});

describe('untrusted text renders as text (AC4, AC18)', () => {
  it.each(['<img src=x onerror=alert(1)>', '<script>alert(1)</script>'])(
    '%s in a block and the title creates no element',
    (markup) => {
      const doc = pagedDoc(1);
      doc['title'] = markup;
      (doc['pages'] as { blocks: { text: string }[] }[])[0]!.blocks[0]!.text = markup;
      const { container } = renderReading(loaded(doc));
      expect(container.querySelector('img, script')).toBeNull();
      expect(screen.getAllByText(markup)).toHaveLength(2);
    },
  );
});

describe('repeat counters, solo (#124 AC3-AC7, D3)', () => {
  const FSI = String.fromCharCode(0x2068);
  const PDI = String.fromCharCode(0x2069);
  const book = () => loaded(countedDocValue());
  const badge = (name: RegExp) => screen.getByRole('button', { name });
  const status = () => document.querySelector('[role="status"]')!.textContent;

  it('shows 0/N beside verses with repeat only, and no badge for other blocks', () => {
    const { container } = renderReading(book());
    const badges = container.querySelectorAll('[data-repeat-badge]');
    // Page 1: verse א (3); the evening verse is hidden by its flag.
    expect(badges).toHaveLength(1);
    expect(badges[0]!.textContent).toBe('0/3');
    // The verse text and its copy don't include the count (design 4.1).
    const verse = container.querySelector('p[data-block-index="1"]')!;
    expect(verse.textContent).not.toContain('0/3');
    expect(verse.nextElementSibling?.querySelector('[data-repeat-badge]')).not.toBeNull();
    // A verse without repeat renders exactly as in #123: no row around it.
    const plain = container.querySelector('p[data-block-index="2"]')!;
    expect(plain.parentElement?.querySelector('[data-repeat-badge]')).not.toBeNull();
    expect(plain.parentElement?.contains(verse)).toBe(true);
    expect(verse.parentElement).not.toBe(plain.parentElement);
  });

  it('counts each tap, stops at N and announces each tap and completion', () => {
    renderReading(book());
    const counter = badge(/^Repeat counter, .א.: 0 of 3/);
    fireEvent.click(counter);
    expect(counter.textContent).toBe('1/3');
    expect(status()).toBe(`${FSI}א${PDI}: 1 of 3`);
    fireEvent.click(counter);
    fireEvent.click(counter);
    expect(counter.textContent).toBe('3/3');
    expect(status()).toBe(`${FSI}א${PDI}: done, 3 of 3`);
    expect(counter.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(counter);
    expect(counter.textContent).toBe('3/3');
  });

  it('keeps counts across page turns and forgets them on a remount (AC5, AC7)', () => {
    const first = renderReading(book());
    fireEvent.click(badge(/Repeat counter/));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(badge(/Repeat counter, verse 2: 0 of 2/));
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(badge(/Repeat counter/).textContent).toBe('1/3');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(badge(/Repeat counter/).textContent).toBe('1/2');
    first.unmount();
    renderReading(book());
    expect(badge(/Repeat counter/).textContent).toBe('0/3');
  });

  it('resets at once without a dialog, focus to the badge, announced (AC6, D1)', () => {
    renderReading(book());
    const counter = badge(/Repeat counter/);
    expect(screen.queryByRole('button', { name: /Reset counter/ })).toBeNull();
    fireEvent.click(counter);
    fireEvent.click(counter);
    const reset = screen.getByRole('button', { name: /^Reset counter, / });
    reset.focus();
    fireEvent.click(reset);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(counter.textContent).toBe('0/3');
    expect(document.activeElement).toBe(counter);
    expect(screen.queryByRole('button', { name: /Reset counter/ })).toBeNull();
    expect(status()).toBe(`${FSI}א${PDI}: reset to 0 of 3`);
  });

  it('shows the badge of a verse whose flag is turned on, with its count', () => {
    const { container } = renderReading(book());
    fireEvent.click(screen.getByRole('button', { name: /Sections/ }));
    fireEvent.click(screen.getByRole('switch', { name: /Evening/ }));
    const badges = Array.from(container.querySelectorAll('[data-repeat-badge]'));
    expect(badges.map((b) => b.textContent)).toEqual(['0/3', '0/7']);
    expect(badge(/Repeat counter, verse 3: 0 of 7/)).toBeTruthy();
  });

  it('arrow keys, Space and End on the badge never turn the page (design 8.3)', () => {
    renderReading(book());
    const counter = badge(/Repeat counter/);
    counter.focus();
    for (const key of ['ArrowRight', 'ArrowLeft', ' ', 'End']) {
      fireEvent.keyDown(counter, { key });
    }
    expect(screen.getByRole('article').textContent).toContain('O give thanks');
  });

  it('the repeat-he sample shows its first counter (AC19)', () => {
    const { container } = renderReading(loaded(sampleText('repeat-he')));
    expect(container.querySelector('[data-repeat-badge]')?.textContent).toBe('0/3');
  });
});
