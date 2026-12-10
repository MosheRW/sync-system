import { fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PageView } from '../src/components/ContentBlock.js';
import { buildRepeatTable } from '../src/content/repeat.js';
import type { ContentDocument, Page } from '../src/content/schema.js';
import { I18nProvider } from '../src/i18n/index.js';
import { type RepeatView, countInfo, itemAt } from '../src/repeat/view.js';
import { loaded, renderReading } from './helpers/render.js';
import { sectionsDocValue } from './helpers/repeat.js';

// Counted sections on screen (#190 design 3-6, architecture 4.1-4.3,
// security S8, S9, S10). Invented text only.

type Json = Record<string, unknown>;

const FSI = String.fromCharCode(0x2068);
const PDI = String.fromCharCode(0x2069);

const groups = () => screen.getAllByRole('group');
const badgeIn = (group: HTMLElement) =>
  within(group).getByRole('button', { name: /^Repeat counter/ });
const live = () => document.querySelector('[aria-live="polite"]')!.textContent;

function sections() {
  return renderReading(loaded(sectionsDocValue()));
}

describe('a counted section on the page (design 3, 4)', () => {
  it('is a group named by its heading or label, holding its children', () => {
    sections();
    const [a, b] = groups();
    expect(a!.getAttribute('aria-label')).toBe(`${FSI}Passage A${PDI}`);
    expect(b!.getAttribute('aria-label')).toBe(`${FSI}Garden lines${PDI}`);
    expect(within(a!).getByRole('heading', { name: 'Passage A' })).toBeTruthy();
    expect(a!.textContent).toContain('The kettle hums on the stove.');
    expect(a!.hasAttribute('data-section')).toBe(true);
  });

  it('anchors on the wrapper only; its children have no block index (E1)', () => {
    sections();
    const [a] = groups();
    expect(a!.getAttribute('data-block-index')).toBe('1');
    expect(a!.querySelectorAll('[data-block-index]')).toHaveLength(0);
  });

  it('has one badge in a footer after the children, named for the section', () => {
    sections();
    const [a] = groups();
    const badge = badgeIn(a!);
    expect(badge.getAttribute('aria-label')).toBe(
      `Repeat counter, ${FSI}Passage A${PDI}: 0 of 7. Tap to count.`,
    );
    const body = a!.firstElementChild!;
    const footer = a!.lastElementChild!;
    expect(body).not.toBe(footer);
    expect(footer.contains(badge)).toBe(true);
    expect(body.contains(badge)).toBe(false);
  });

  it('counts +1 per tap, announces, stops at N and marks the section done', () => {
    sections();
    const [a, b] = groups();
    const badge = badgeIn(a!);
    fireEvent.click(badge);
    expect(badge.textContent).toBe('1/7');
    expect(live()).toBe(`${FSI}Passage A${PDI}: 1 of 7`);
    expect(badgeIn(b!).textContent).toBe('0/7');
    for (let i = 0; i < 10; i++) fireEvent.click(badge);
    expect(badge.textContent).toBe('7/7');
    expect(badge.getAttribute('aria-disabled')).toBe('true');
    expect(a!.hasAttribute('data-done')).toBe(true);
    expect(b!.hasAttribute('data-done')).toBe(false);
  });

  it('reserves the Reset place at 0: hidden, not focusable, not in the tree', () => {
    sections();
    const [a] = groups();
    const slot = a!.querySelector('[data-reset-slot]')!;
    expect(slot).not.toBeNull();
    expect(slot.getAttribute('aria-hidden')).toBe('true');
    expect(slot.tagName).toBe('SPAN');
    expect(slot.hasAttribute('tabindex')).toBe(false);
    expect(within(a!).queryByRole('button', { name: /^Reset counter/ })).toBeNull();
    fireEvent.click(badgeIn(a!));
    expect(a!.querySelector('[data-reset-slot]')).toBeNull();
    expect(within(a!).getByRole('button', { name: /^Reset counter/ })).toBeTruthy();
  });

  it('solo Reset goes at once and focus returns to the badge', () => {
    sections();
    const [a] = groups();
    const badge = badgeIn(a!);
    fireEvent.click(badge);
    fireEvent.click(badge);
    fireEvent.click(
      within(a!).getByRole('button', { name: `Reset counter, ${FSI}Passage A${PDI}` }),
    );
    expect(badge.textContent).toBe('0/7');
    expect(document.activeElement).toBe(badge);
    expect(live()).toBe(`${FSI}Passage A${PDI}: reset to 0 of 7`);
  });

  it('keeps the counts across page turns (solo, in memory)', () => {
    sections();
    fireEvent.click(badgeIn(groups()[0]!));
    fireEvent.click(badgeIn(groups()[0]!));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(badgeIn(groups()[0]!).textContent).toBe('2/7');
  });

  it('names a section without heading or label "section n", hidden ones counted', () => {
    sections();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    const names = groups().map((g) => g.getAttribute('aria-label'));
    // The hidden section 2 is not rendered; section 3 keeps its number.
    expect(names).toEqual(['section 1', `${FSI}Evening walk${PDI}`]);
  });

  it('renders nothing of a hidden section, and its slot keeps the next count right', () => {
    sections();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.queryByText('Hidden passage')).toBeNull();
    const last = groups()[1]!;
    fireEvent.click(badgeIn(last));
    expect(badgeIn(last).textContent).toBe('1/2');
    expect(badgeIn(groups()[0]!).textContent).toBe('0/4');
  });

  it('shows the all-hidden notice when the only block is a hidden section', () => {
    const value = sectionsDocValue() as { pages: Json[] };
    value.pages.push({
      blocks: [{ type: 'section', repeat: 2, when: 'extra', blocks: [{ text: 'Late.' }] }],
    });
    renderReading(loaded(value));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Nothing to show on this page')).toBeTruthy();
  });
});

describe('a section in an RTL spread page (design 4.2)', () => {
  const book = () =>
    loaded({
      schemaVersion: 3,
      contentId: 'acme/rtl-sections',
      lang: 'he',
      dir: 'rtl',
      layout: 'spread',
      pages: [
        {
          blocks: [
            {
              type: 'section',
              repeat: 7,
              blocks: [
                { type: 'heading', text: 'קטע הגשם' },
                { type: 'verse', text: 'הגשם יורד על הגג.' },
                { text: 'והרוח עוברת בחלון.' },
              ],
            },
          ],
        },
      ],
    });

  it('takes the page direction and gives the children the spread classes', () => {
    renderReading(book(), 'he');
    const group = screen.getByRole('group');
    expect(group.getAttribute('dir')).toBe('rtl');
    expect(group.getAttribute('aria-label')).toBe(`${FSI}קטע הגשם${PDI}`);
    expect(group.querySelector('p[data-justify-target]')).not.toBeNull();
    expect(within(group).getByRole('button', { name: /^מונה חזרות/ }).textContent).toBe('0/7');
  });
});

describe('notes inside a section (#184, design F5)', () => {
  it('links a marker inside a child; the notes section stays after every section', () => {
    const value = sectionsDocValue() as { pages: (Json & { blocks: Json[] })[] };
    const a = value.pages[0]!.blocks[1]! as { blocks: Json[] };
    a.blocks[1]!['text'] = 'The kettle[^tea] hums on the stove.';
    value.pages[0]!['notes'] = [{ id: 'tea', title: 'Tea', text: 'Mint.' }];
    renderReading(loaded(value));
    const [group] = groups();
    const marker = group!.querySelector('a[data-note-ref]');
    expect(marker).not.toBeNull();
    const notes = screen.getByRole('region', { name: 'Notes' });
    // The marker is in a visible block, so the note gets its back link.
    fireEvent.click(marker!);
    expect(within(notes).getByText('Back to the text')).toBeTruthy();
    for (const g of groups()) {
      expect(g.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});

describe('members and unvalidated documents (security S5, S9)', () => {
  function renderPage(doc: ContentDocument, page: Page, view: RepeatView) {
    return render(
      <I18nProvider lang="en">
        <PageView doc={doc} page={page} pageIndex={0} repeat={view} />
      </I18nProvider>,
    );
  }

  it('a member sees a read-only badge, no Reset and no reserved slot', () => {
    const doc = loaded(sectionsDocValue()).document;
    const table = buildRepeatTable(doc);
    const view: RepeatView = {
      countFor: (p, b) => countInfo(table, [3, 0, 0, 0, 0, 0], p, b),
      itemAt: (p, b) => itemAt(table, p, b),
      mode: 'readonly',
      pending: false,
    };
    const { container } = renderPage(doc, doc.pages[0]!, view);
    expect(screen.queryByRole('button', { name: /^Repeat counter|^Reset counter/ })).toBeNull();
    expect(container.querySelector('[data-reset-slot]')).toBeNull();
    const [a] = groups();
    expect(a!.querySelector('.visually-hidden')?.textContent).toBe(
      `Repeat counter, ${FSI}Passage A${PDI}: 3 of 7. The leader counts.`,
    );
  });

  it('shows no badge while the counts are unknown, but keeps the group name', () => {
    const doc = loaded(sectionsDocValue()).document;
    const table = buildRepeatTable(doc);
    const view: RepeatView = {
      countFor: () => null,
      itemAt: (p, b) => itemAt(table, p, b),
      mode: 'readonly',
      pending: false,
    };
    const { container } = renderPage(doc, doc.pages[0]!, view);
    expect(container.querySelectorAll('[data-repeat-badge]')).toHaveLength(0);
    expect(groups()[0]!.getAttribute('aria-label')).toBe(`${FSI}Passage A${PDI}`);
  });

  it('never renders a nested section or an unknown child type (no recursion)', () => {
    const doc = loaded(sectionsDocValue()).document;
    const nested = {
      type: 'section',
      repeat: 2,
      blocks: [
        { text: 'Outer line.' },
        { type: 'section', repeat: 2, blocks: [{ text: 'Inner line.' }] },
        { type: 'table', text: 'Unknown line.' },
      ],
    };
    const page = { blocks: [nested] } as unknown as Page;
    const table = buildRepeatTable(doc);
    const view: RepeatView = {
      countFor: () => null,
      itemAt: (p, b) => itemAt(table, p, b),
      mode: 'interactive',
      pending: false,
    };
    renderPage(doc, page, view);
    expect(screen.getByText('Outer line.')).toBeTruthy();
    expect(screen.queryByText('Inner line.')).toBeNull();
    expect(screen.queryByText('Unknown line.')).toBeNull();
    expect(document.querySelectorAll('[data-section]')).toHaveLength(1);
  });
});

describe('section CSS (design 4.1-4.3, tokens only)', () => {
  const read = (name: string) =>
    readFileSync(join(import.meta.dirname, '..', 'src', 'components', name), 'utf8');

  it('hangs a 2px rule in the gutter, accent when done, CanvasText in forced colours', () => {
    const css = read('RepeatSection.module.css');
    expect(css).toMatch(/\.section::before \{[^}]*inline-size: var\(--focus-ring\)/);
    expect(css).toMatch(/inset-inline-start: calc\(-1 \* var\(--section-rule-offset/);
    expect(css).toMatch(/\.section\[data-done\]::before \{\s*background: var\(--color-accent\);/);
    expect(css).toMatch(/forced-colors: active[^}]*\{[^}]*background: CanvasText/);
    expect(css).toMatch(/\.sectionFooter \{[^}]*justify-content: flex-end/);
    expect(css).not.toMatch(/:\s*#[0-9a-f]{3,6}\b|\d+px|transition/i);
  });

  it('sets the rule offset next to the padding it halves', () => {
    const css = read('ReadingScreen.module.css');
    expect(css).toContain('--section-rule-offset: calc(var(--space-4) / 2);');
    expect(css).toContain('--section-rule-offset: calc(var(--space-8) / 2);');
    expect(css).toContain('--section-rule-offset: calc(var(--spread-pad) / 2);');
  });

  it('reserves Reset with its own box size, hidden', () => {
    const css = read('RepeatCounter.module.css');
    expect(css).toMatch(
      /\.resetSlot \{[^}]*min-inline-size: var\(--size-target\);[^}]*visibility: hidden;/,
    );
  });
});
