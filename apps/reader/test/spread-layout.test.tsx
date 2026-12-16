import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { VERSE_SEPARATOR } from '../src/components/VerseBlock.js';
import { loaded, renderReading, sampleText } from './helpers/render.js';

// The spread layout's markup and classes (#183 rows a-f, ADR 0036). jsdom has
// no layout, so no element gets `data-last-line` here; the browser test
// covers real measurement. Invented text only.

type Json = Record<string, unknown>;

function v3(blocks: Json[], docExtra: Json = {}, pageExtra: Json = {}) {
  return loaded({
    schemaVersion: 3,
    contentId: 'test/spread',
    title: 'A walk',
    lang: 'en',
    dir: 'ltr',
    ...docExtra,
    pages: [{ ...pageExtra, blocks }],
  });
}

function article(): HTMLElement {
  return screen.getByRole('article');
}

function page(): HTMLElement {
  return article().querySelector<HTMLElement>('.page')!;
}

function blocks(): HTMLElement[] {
  return Array.from(page().children) as HTMLElement[];
}

function classes(el: Element): string[] {
  return Array.from(el.classList).sort();
}

const SPREAD = { layout: 'spread' };

describe('spread layout: document level (rows d, e)', () => {
  it('puts the spread column and page classes on a spread book', () => {
    renderReading(v3([{ text: 'One.' }, { text: 'Two.' }], SPREAD));
    expect(article().classList.contains('articleSpread')).toBe(true);
    expect(page().classList.contains('pageSpread')).toBe(true);
  });

  it('a standard page in a spread book keeps the standard gap, the column stays spread', () => {
    renderReading(v3([{ text: 'One.' }], SPREAD, { layout: 'standard' }));
    expect(article().classList.contains('articleSpread')).toBe(true);
    expect(page().classList.contains('pageSpread')).toBe(false);
    expect(blocks()[0]!.classList.contains('spreadText')).toBe(false);
  });

  it('a spread page in a standard book gets the gap, not the column', () => {
    renderReading(v3([{ text: 'One.' }], {}, SPREAD));
    expect(article().classList.contains('articleSpread')).toBe(false);
    expect(page().classList.contains('pageSpread')).toBe(true);
    expect(blocks()[0]!.classList.contains('spreadText')).toBe(true);
  });
});

describe('spread layout: text blocks (rows a, b, c)', () => {
  it('justifies spread verses and paragraphs and marks them as targets', () => {
    renderReading(
      v3(
        [{ type: 'verse', text: 'Rain falls on the stones.' }, { text: 'The river is wide.' }],
        SPREAD,
      ),
    );
    for (const el of blocks()) {
      expect(el.classList.contains('spreadText')).toBe(true);
      expect(el.classList.contains('spreadJustify')).toBe(true);
      expect(el.hasAttribute('data-justify-target')).toBe(true);
      expect(el.getAttribute('data-justify-target')).toBe('');
      // Not measured in jsdom: start alignment for the last line.
      expect(el.hasAttribute('data-last-line')).toBe(false);
    }
    // The verse uses the spread justify, not the standard one.
    expect(blocks()[0]!.classList.contains('justify')).toBe(false);
  });

  it('never justifies headings or instructions; headings get the spread size', () => {
    renderReading(
      v3(
        [
          { type: 'heading', text: 'Morning' },
          { type: 'instruction', text: 'Read slowly.' },
          { type: 'verse', text: 'Birds sing.' },
        ],
        SPREAD,
      ),
    );
    const [heading, instruction] = blocks();
    expect(heading!.tagName).toBe('H2');
    expect(classes(heading!)).toEqual(['block', 'heading', 'spreadHeading']);
    expect(heading!.hasAttribute('data-justify-target')).toBe(false);
    expect(instruction!.classList.contains('spreadText')).toBe(false);
    expect(instruction!.classList.contains('spreadJustify')).toBe(false);
    expect(instruction!.hasAttribute('data-justify-target')).toBe(false);
  });

  it.each<[string, Json, Json, Json]>([
    ['the verse', {}, {}, { justify: false }],
    ['the page', {}, { justify: false }, {}],
    ['the document', { justify: false }, {}, {}],
  ])('justify: false on %s turns full justify off (closest wins)', (_at, d, p, b) => {
    renderReading(v3([{ type: 'verse', text: 'Leaves fall.', ...b }], { ...SPREAD, ...d }, p));
    const verse = blocks()[0]!;
    expect(verse.classList.contains('spreadText')).toBe(true);
    expect(verse.classList.contains('spreadJustify')).toBe(false);
    expect(verse.classList.contains('justify')).toBe(false);
    expect(verse.hasAttribute('data-justify-target')).toBe(false);
  });

  it('a closer justify: true wins over a page justify: false', () => {
    renderReading(
      v3([{ type: 'verse', text: 'Leaves fall.', justify: true }], SPREAD, { justify: false }),
    );
    expect(blocks()[0]!.classList.contains('spreadJustify')).toBe(true);
  });

  it('a page justify: false turns paragraph justify off too', () => {
    renderReading(v3([{ text: 'A paragraph.' }], SPREAD, { justify: false }));
    expect(blocks()[0]!.classList.contains('spreadJustify')).toBe(false);
    expect(blocks()[0]!.classList.contains('spreadText')).toBe(true);
  });

  it('a block can opt out of an inherited spread, or in to it', () => {
    renderReading(
      v3([
        { type: 'verse', text: 'Standard verse.', layout: 'standard', justify: true },
        { type: 'verse', text: 'Spread verse.', layout: 'spread' },
      ]),
    );
    const [standard, spread] = blocks();
    expect(classes(standard!)).toEqual(['block', 'justify', 'verse']);
    expect(spread!.classList.contains('spreadJustify')).toBe(true);
  });

  it('keeps dir and lang per block (RTL, LTR, Arabic)', () => {
    renderReading(
      v3(
        [
          { type: 'verse', text: 'הרוח נושבת בין העצים', dir: 'rtl', lang: 'he' },
          { type: 'verse', text: 'Rain on the road.', dir: 'ltr', lang: 'en' },
          { text: 'الطريق طويل', dir: 'rtl', lang: 'ar' },
        ],
        SPREAD,
      ),
    );
    const [he, en, ar] = blocks();
    expect([he!.dir, he!.lang]).toEqual(['rtl', 'he']);
    expect([en!.dir, en!.lang]).toEqual(['ltr', 'en']);
    expect([ar!.dir, ar!.lang]).toEqual(['rtl', 'ar']);
    for (const el of [he, en, ar]) expect(el!.classList.contains('spreadJustify')).toBe(true);
  });
});

describe('spread layout: two-part verse (row f)', () => {
  function parts(extra: Json = {}, docExtra: Json = {}) {
    renderReading(
      v3([{ type: 'verse', parts: ['The sky is clear', 'and the road is long'], ...extra }], {
        ...SPREAD,
        ...docExtra,
      }),
    );
    const verse = blocks()[0]!;
    const row = verse.querySelector<HTMLElement>('.partsRow')!;
    return { verse, row, items: Array.from(row.children) as HTMLElement[] };
  }

  it('lays the halves out as two items, separator glued to the end of A', () => {
    const { verse, row, items } = parts();
    expect(row).not.toBeNull();
    expect(verse.firstElementChild).toBe(row);
    expect(items).toHaveLength(2);
    const [a, b] = items;
    expect(a!.textContent).toBe(`The sky is clear${VERSE_SEPARATOR}`);
    expect(a!.lastElementChild!.classList.contains('separator')).toBe(true);
    expect(b!.textContent).toBe('and the road is long');
    // The verse itself is not a target; each half is.
    expect(verse.hasAttribute('data-justify-target')).toBe(false);
    expect(verse.classList.contains('spreadJustify')).toBe(false);
    for (const item of items) {
      expect(item.hasAttribute('data-justify-target')).toBe(true);
      expect(item.classList.contains('spreadJustify')).toBe(true);
    }
  });

  it('keeps the label as an inline prefix of A', () => {
    const { items } = parts({ label: '4' });
    const a = items[0]!;
    expect(a.firstElementChild!.classList.contains('label')).toBe(true);
    expect(a.textContent).toBe(`4 The sky is clear${VERSE_SEPARATOR}`);
  });

  it('hugs the open quote to A and the close quote to B; no quote text in the copy', () => {
    const { verse, items } = parts({ quoteMarks: true, label: '2' });
    const [a, b] = items;
    const openOn = a!.querySelector('.quoteOpen')!;
    expect(openOn.tagName).toBe('BDI');
    expect(openOn.textContent).toBe('The sky is clear');
    expect(b!.querySelector('.quoteClose')!.textContent).toBe('and the road is long');
    expect(verse.querySelector('.quoted')).toBeNull();
    expect(verse.textContent).not.toMatch(/[“”„«»"]/u);
  });

  it('keeps first-word emphasis on A', () => {
    const { items } = parts({ firstWordEmphasis: true });
    expect(items[0]!.querySelector('.firstWord')!.textContent).toBe('The');
  });

  it('with justify: false the halves still spread but are not targets', () => {
    const { items } = parts({ justify: false });
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.hasAttribute('data-justify-target')).toBe(false);
      expect(item.className).toBe('');
    }
  });

  it('a standard parts verse keeps its #123 markup', () => {
    renderReading(
      v3([
        { type: 'verse', parts: ['The sky is clear', 'and the road is long'], quoteMarks: true },
      ]),
    );
    const verse = blocks()[0]!;
    expect(verse.querySelector('.partsRow')).toBeNull();
    const span = verse.lastElementChild!;
    expect(span.classList.contains('quoted')).toBe(true);
    expect(Array.from(span.children).map((el) => el.tagName)).toEqual(['BDI', 'SPAN', 'BDI']);
  });
});

describe('spread layout: books that do not opt in are unchanged', () => {
  it.each([
    ['a v2 book', 'verses-he'],
    ['a v1 book', 'psalms-he'],
  ])('%s gets no spread class or attribute', (_name, sample) => {
    const { container } = renderReading(loaded(sampleText(sample)));
    expect(container.querySelector('[class*="pread"]')).toBeNull();
    expect(container.querySelector('[data-justify-target]')).toBeNull();
    expect(container.querySelector('[data-last-line]')).toBeNull();
    expect(container.querySelector('.partsRow')).toBeNull();
  });

  it('a v3 book without layout renders like the same v2 book', () => {
    const blocksJson: Json[] = [
      { type: 'heading', text: 'Morning' },
      { type: 'verse', label: '1', text: 'Rain falls.', justify: true, quoteMarks: true },
      { type: 'verse', parts: ['The sky', 'is clear'] },
      { type: 'instruction', text: 'Read slowly.' },
      { text: 'A paragraph.' },
    ];
    const v2 = renderReading(
      loaded({ schemaVersion: 2, contentId: 'test/same', pages: [{ blocks: blocksJson }] }),
    );
    const before = article().innerHTML;
    v2.unmount();
    renderReading(
      loaded({ schemaVersion: 3, contentId: 'test/same', pages: [{ blocks: blocksJson }] }),
    );
    expect(article().innerHTML).toBe(before);
  });
});
