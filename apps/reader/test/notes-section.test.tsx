import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageView } from '../src/components/ContentBlock.js';
import { noteBaseId } from '../src/components/NotesSection.js';
import type { ContentDocument } from '../src/content/schema.js';
import { I18nProvider } from '../src/i18n/index.js';
import type { NotesView } from '../src/notes/view.js';
import { loaded, renderReading } from './helpers/render.js';

// Page notes rendering (#184 architecture 4.2-4.3, design 4, 7). Invented
// text only: weather, trees, a walk, a kitchen.

type Json = Record<string, unknown>;

const note = (id: string, title: string, text = `More about ${id}.`) => ({ id, title, text });

function book(pages: Json[], extra: Json = {}) {
  return loaded({
    schemaVersion: 3,
    contentId: 'test/notes',
    title: 'A walk',
    lang: 'en',
    dir: 'ltr',
    ...extra,
    pages,
  });
}

const walk = () =>
  book([
    {
      blocks: [
        { text: 'The oak[^oak] grew by the gate.' },
        { type: 'verse', text: 'Wind[^wind] and the oak[^oak] again.' },
      ],
      notes: [
        note('wind', 'The wind', 'It blew **hard**, then *softly*.'),
        note('oak', 'The old oak'),
        note('map', 'A map'),
      ],
    },
    { blocks: [{ text: 'A page without notes.' }] },
  ]);

const section = () => screen.getByRole('region', { name: 'Notes' });
const titleButton = (name: RegExp) => within(section()).getByRole('button', { name });
const markers = () => Array.from(document.querySelectorAll<HTMLAnchorElement>('a[data-note-ref]'));

let scrolls: { el: Element; options: unknown }[] = [];
beforeEach(() => {
  scrolls = [];
  Element.prototype.scrollIntoView = function (
    this: Element,
    options?: boolean | ScrollIntoViewOptions,
  ) {
    scrolls.push({ el: this, options });
  };
});
afterEach(() => {
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  vi.restoreAllMocks();
});

describe('note markers (design 4.1)', () => {
  it('shows numbered superscript links in order of first appearance', () => {
    renderReading(walk());
    const links = markers();
    expect(links.map((a) => a.textContent?.slice(0, 1))).toEqual(['1', '2', '1']);
    expect(links[0]!.querySelector('bdi')!.getAttribute('dir')).toBe('ltr');
    expect(links[0]!.querySelector('bdi')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('names each marker "Note {n}: {title}" with a text child, not an attribute (N5)', () => {
    renderReading(walk());
    expect(screen.getAllByRole('link', { name: 'Note 1: The old oak' })).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Note 2: The wind' })).toBeTruthy();
    for (const a of markers()) {
      expect(a.hasAttribute('aria-label')).toBe(false);
      expect(a.getAttribute('href')).toMatch(/^#note-[A-Za-z0-9_-]+-\d+$/);
    }
  });

  it('never puts a note ID, title or text in the DOM attributes (N5)', () => {
    const { container } = renderReading(walk());
    for (const el of Array.from(container.querySelectorAll('*'))) {
      for (const attr of Array.from(el.attributes)) {
        expect(attr.value).not.toMatch(/oak|wind|The old|More about/);
      }
    }
  });

  it('renders an unknown marker of an unvalidated page as literal text, never a link (N6)', () => {
    const doc = {
      schemaVersion: 3,
      contentId: 'test/raw',
      pages: [{ blocks: [{ text: 'Rain[^ghost] and sun[^sun].' }], notes: [note('sun', 'Sun')] }],
    } as unknown as ContentDocument;
    const view: NotesView = {
      isOpen: () => false,
      isLocal: () => false,
      glowing: () => false,
      toggle: () => {},
      open: () => {},
      role: 'solo',
      previewing: false,
    };
    const { container } = render(
      <I18nProvider lang="en">
        <PageView doc={doc} page={doc.pages[0]!} pageIndex={0} notes={view} />
      </I18nProvider>,
    );
    expect(container.textContent).toContain('Rain[^ghost] and sun');
    expect(container.querySelectorAll('a')).toHaveLength(1);
  });

  it('keeps v1 and v2 text literal', () => {
    renderReading(
      loaded({ schemaVersion: 2, contentId: 'test/v2', pages: [{ blocks: [{ text: 'A[^a].' }] }] }),
    );
    expect(screen.getByText('A[^a].')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Notes' })).toBeNull();
  });
});

describe('notes section (design 4.2, 4.3)', () => {
  it('lists the notes in number order, all collapsed on first display', () => {
    // A space between number and title: the name reads "1 The old oak".
    renderReading(walk());
    const buttons = within(section()).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['1 The old oak', '2 The wind', '3 A map']);
    for (const button of buttons) {
      expect(button.getAttribute('aria-expanded')).toBe('false');
      const region = document.getElementById(button.getAttribute('aria-controls')!)!;
      expect(region.hidden).toBe(true);
      expect(region.getAttribute('aria-labelledby')).toBe(button.id);
    }
    expect(within(section()).getByRole('heading', { level: 2, name: 'Notes' })).toBeTruthy();
  });

  it('has no section on a page without notes', () => {
    renderReading(book([{ blocks: [{ text: 'Plain.' }] }]));
    expect(screen.queryByRole('region', { name: 'Notes' })).toBeNull();
  });

  it('toggles with the title button, several open at once, focus stays', () => {
    renderReading(walk());
    const oak = titleButton(/The old oak/);
    oak.focus();
    fireEvent.click(oak);
    fireEvent.click(titleButton(/The wind/));
    expect(titleButton(/The old oak/).getAttribute('aria-expanded')).toBe('true');
    expect(titleButton(/The wind/).getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(titleButton(/The old oak/));
    fireEvent.click(titleButton(/The old oak/));
    expect(titleButton(/The old oak/).getAttribute('aria-expanded')).toBe('false');
  });

  it('renders emphasis in note text, a marker there stays literal (N6)', () => {
    renderReading(walk());
    fireEvent.click(titleButton(/The wind/));
    const region = screen.getByRole('region', { name: /The wind/ });
    expect(region.querySelector('strong')!.textContent).toBe('hard');
    expect(region.querySelector('em')!.textContent).toBe('softly');
    expect(region.querySelector('p')!.getAttribute('dir')).toBe('ltr');
  });

  it('shows no leader caption for a solo reader', () => {
    renderReading(walk());
    expect(screen.queryByText(/does it for everyone/)).toBeNull();
  });

  it('still shows the section when every block is hidden', () => {
    renderReading(
      book(
        [
          {
            blocks: [{ text: 'Fog[^fog].', when: 'morning' }],
            notes: [note('fog', 'Fog')],
          },
        ],
        { flags: [{ id: 'morning', label: 'Morning' }] },
      ),
    );
    expect(section()).toBeTruthy();
    // No visible marker: no back link (design F8).
    fireEvent.click(titleButton(/Fog/));
    expect(within(section()).queryByRole('button', { name: 'Back to the text' })).toBeNull();
  });

  it('gives an unreferenced note no back link', () => {
    renderReading(walk());
    fireEvent.click(titleButton(/A map/));
    expect(within(section()).queryByRole('button', { name: 'Back to the text' })).toBeNull();
  });

  it('uses the page direction for titles and texts, the interface language for labels', () => {
    renderReading(
      book([
        {
          dir: 'rtl',
          lang: 'he',
          blocks: [{ text: 'המטבח[^pot] חם.' }],
          notes: [note('pot', 'הסיר', 'מרק.')],
        },
      ]),
    );
    const s = section();
    expect(s.getAttribute('dir')).toBe('rtl');
    expect(s.getAttribute('lang')).toBe('he');
    expect(within(s).getByRole('heading', { level: 2 }).getAttribute('lang')).toBe('en');
    expect(within(s).getByRole('button').querySelector('bdi')!.getAttribute('dir')).toBe('ltr');
  });

  it('has the DOM id prefix that never collides with a join link fragment (L2)', () => {
    expect(noteBaseId(':r1:')).toBe('note-r1');
    expect(noteBaseId('«r2»')).toBe('note-r2');
    expect(noteBaseId('_r_3_')).toBe('note-_r_3_');
  });
});

describe('marker activation and back (design F1, F8)', () => {
  it('opens the note, scrolls its title under the header and focuses it', () => {
    renderReading(walk());
    act(() => {
      fireEvent.click(markers()[1]!); // the wind
    });
    const wind = titleButton(/The wind/);
    expect(wind.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(wind);
    expect(scrolls.at(-1)).toEqual({ el: wind, options: { block: 'start', behavior: 'smooth' } });
  });

  it('does not change the URL (default prevented)', () => {
    renderReading(walk());
    const before = window.location.href;
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => {
      markers()[0]!.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(window.location.href).toBe(before);
  });

  it('back returns focus to the marker used to open the note', () => {
    renderReading(walk());
    const second = markers()[2]!; // the oak again, in the verse
    act(() => {
      fireEvent.click(second);
    });
    fireEvent.click(within(section()).getByRole('button', { name: 'Back to the text' }));
    expect(document.activeElement).toBe(second);
    expect(scrolls.at(-1)).toEqual({
      el: second,
      options: { block: 'center', behavior: 'smooth' },
    });
  });

  it('back goes to the first visible marker when the note was opened from its title', () => {
    renderReading(walk());
    fireEvent.click(titleButton(/The old oak/));
    fireEvent.click(within(section()).getByRole('button', { name: 'Back to the text' }));
    expect(document.activeElement).toBe(markers()[0]);
  });

  it('scrolls instantly with reduced motion', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'matchMedia')!;
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => ({
      ...real(query),
      matches: query.includes('reduced-motion'),
    });
    try {
      renderReading(walk());
      act(() => {
        fireEvent.click(markers()[0]!);
      });
      expect(scrolls.at(-1)!.options).toEqual({ block: 'start', behavior: 'auto' });
    } finally {
      Object.defineProperty(window, 'matchMedia', original);
    }
  });

  it('orders the tab sequence: markers first, then the note titles', () => {
    renderReading(walk());
    const focusable = Array.from(
      document.querySelectorAll<HTMLElement>('article a[href], article button'),
    ).filter((el) => !el.closest('[hidden]'));
    const kinds = focusable.map((el) => (el.tagName === 'A' ? 'marker' : 'title'));
    expect(kinds).toEqual(['marker', 'marker', 'marker', 'title', 'title', 'title']);
  });
});

describe('page change (design F5)', () => {
  it('starts collapsed when coming back to a page', () => {
    renderReading(walk());
    fireEvent.click(titleButton(/The old oak/));
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    expect(titleButton(/The old oak/).getAttribute('aria-expanded')).toBe('false');
  });
});

describe('keys on the notes (design 7)', () => {
  it('Space on a note title never turns the page', () => {
    renderReading(walk());
    const oak = titleButton(/The old oak/);
    oak.focus();
    fireEvent.keyDown(oak, { key: ' ' });
    expect(screen.getByText('1 / 2', { exact: true })).toBeTruthy();
  });
});
