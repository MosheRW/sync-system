import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { loaded, renderReading, sampleText } from './helpers/render.js';

// The spread layout's banner header (#183 row g, design 5.1). Invented text.

type Json = Record<string, unknown>;

function spreadBook(pages: Json[], extra: Json = {}) {
  return loaded({
    schemaVersion: 3,
    contentId: 'test/banner',
    title: 'A walk in the rain',
    lang: 'en',
    dir: 'ltr',
    layout: 'spread',
    ...extra,
    pages,
  });
}

function header(): HTMLElement {
  return screen.getByRole('banner');
}

function bannerLines(): HTMLElement[] {
  const centre = header().querySelector('.bannerText');
  return centre ? (Array.from(centre.children) as HTMLElement[]) : [];
}

function next() {
  fireEvent.click(document.querySelector('[data-action="next"]')!);
}

describe('banner header (#183 design 5.1)', () => {
  it('shows the book title over the first heading of the page', () => {
    renderReading(
      spreadBook([
        {
          blocks: [
            { text: 'Before the heading.' },
            { type: 'heading', text: 'Morning\non the hill' },
            { type: 'heading', text: 'Second heading' },
          ],
        },
      ]),
    );
    expect(header().querySelector('.headerInner')!.classList.contains('headerBanner')).toBe(true);
    const [title, section] = bannerLines();
    expect(title!.className).toBe('bannerTitle');
    expect(title!.textContent).toBe('A walk in the rain');
    expect(section!.className).toBe('bannerSection');
    expect(section!.textContent).toBe('Morning on the hill');
    expect(bannerLines()).toHaveLength(2);
    // The old single-line title is not used in the banner variant.
    expect(header().querySelector('.title')).toBeNull();
  });

  it('isolates each line in its own direction and language', () => {
    renderReading(
      spreadBook(
        [
          {
            dir: 'rtl',
            lang: 'he',
            blocks: [{ type: 'heading', text: 'בוקר', lang: 'he' }],
          },
        ],
        { title: 'טיול', dir: 'rtl', lang: 'he' },
      ),
    );
    const [title, section] = bannerLines();
    expect(title!.querySelector(':scope > bdi')!.getAttribute('dir')).toBe('rtl');
    expect(title!.querySelector(':scope > bdi')!.getAttribute('lang')).toBe('he');
    const bdi = section!.querySelector(':scope > bdi')!;
    expect(bdi.getAttribute('dir')).toBe('rtl');
    expect(bdi.getAttribute('lang')).toBe('he');
  });

  it('a page without a heading has no line 2, and a page turn updates it', () => {
    renderReading(
      spreadBook([
        { blocks: [{ type: 'heading', text: 'First section' }, { text: 'One.' }] },
        { blocks: [{ text: 'No heading here.' }] },
        { blocks: [{ type: 'heading', text: 'Third section' }] },
      ]),
    );
    expect(bannerLines().map((el) => el.textContent)).toEqual([
      'A walk in the rain',
      'First section',
    ]);
    next();
    expect(bannerLines().map((el) => el.textContent)).toEqual(['A walk in the rain']);
    next();
    expect(bannerLines().map((el) => el.textContent)).toEqual([
      'A walk in the rain',
      'Third section',
    ]);
  });

  it('takes the first visible heading: a heading hidden by a flag is skipped', () => {
    const book = spreadBook(
      [
        {
          blocks: [
            { type: 'heading', text: 'Evening only', when: 'evening' },
            { type: 'heading', text: 'Always' },
          ],
        },
        { blocks: [{ type: 'heading', text: 'Evening page', when: 'evening' }, { text: 'x' }] },
      ],
      { flags: [{ id: 'evening', label: 'Evening' }] },
    );
    // Flags start off: the evening blocks are hidden.
    renderReading(book);
    expect(bannerLines()[1]!.textContent).toBe('Always');
    next();
    expect(bannerLines()).toHaveLength(1);
  });

  it('takes the first heading of a visible counted section, not of a hidden one (#190)', () => {
    const section = (heading: string, extra: Json = {}) => ({
      type: 'section',
      repeat: 7,
      blocks: [{ type: 'heading', text: heading }, { text: 'A line of the passage.' }],
      ...extra,
    });
    const book = spreadBook(
      [
        { blocks: [section('Passage A'), section('Passage B')] },
        { blocks: [section('Hidden passage', { when: 'evening' }), section('Passage C')] },
      ],
      { flags: [{ id: 'evening', label: 'Evening' }] },
    );
    renderReading(book);
    expect(bannerLines()[1]!.textContent).toBe('Passage A');
    next();
    expect(bannerLines()[1]!.textContent).toBe('Passage C');
  });

  it('title only: one line', () => {
    renderReading(spreadBook([{ blocks: [{ text: 'No heading.' }] }]));
    expect(bannerLines().map((el) => [el.className, el.textContent])).toEqual([
      ['bannerTitle', 'A walk in the rain'],
    ]);
  });

  it('without a book title, the section takes the line-1 style', () => {
    renderReading(
      loaded({
        schemaVersion: 3,
        contentId: 'test/banner',
        layout: 'spread',
        pages: [{ blocks: [{ type: 'heading', text: 'Only section' }] }],
      }),
    );
    expect(bannerLines().map((el) => [el.className, el.textContent])).toEqual([
      ['bannerTitle', 'Only section'],
    ]);
  });

  it('neither title nor section: an empty centre cell', () => {
    renderReading(
      loaded({
        schemaVersion: 3,
        contentId: 'test/banner',
        layout: 'spread',
        pages: [{ blocks: [{ text: 'Text.' }] }],
      }),
    );
    expect(header().querySelector('.bannerText')).not.toBeNull();
    expect(bannerLines()).toHaveLength(0);
  });

  it('is not a live region; the page counter comes first', () => {
    renderReading(spreadBook([{ blocks: [{ type: 'heading', text: 'S' }] }]));
    const inner = header().querySelector('.headerInner')!;
    expect(inner.firstElementChild!.classList.contains('counter')).toBe(true);
    expect(inner.children[1]!.classList.contains('bannerText')).toBe(true);
    expect(inner.children[2]!.classList.contains('headerEnd')).toBe(true);
    const live = '[aria-live], [role="status"], [role="alert"]';
    const banner = header().querySelector('.bannerText')!;
    expect(banner.closest(live)).toBeNull();
    expect(banner.querySelector(live)).toBeNull();
    expect(header().querySelector(live)).toBeNull();
  });

  it('only the document layout makes a banner: a spread page in a standard book does not', () => {
    renderReading(
      loaded({
        schemaVersion: 3,
        contentId: 'test/banner',
        title: 'Book',
        pages: [{ layout: 'spread', blocks: [{ type: 'heading', text: 'S' }] }],
      }),
    );
    expect(header().querySelector('.headerBanner')).toBeNull();
    expect(header().querySelector('.title')!.textContent).toBe('Book');
  });

  it('a standard book keeps its header', () => {
    renderReading(loaded(sampleText('verses-he')));
    expect(header().querySelector('.headerBanner')).toBeNull();
    expect(header().querySelector('.bannerText')).toBeNull();
    expect(header().querySelector('.title')).not.toBeNull();
  });
});
