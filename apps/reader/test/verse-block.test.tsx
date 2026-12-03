import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { VERSE_SEPARATOR, splitFirstWord } from '../src/components/VerseBlock.js';
import { loaded, renderReading, sampleText } from './helpers/render.js';

type Json = Record<string, unknown>;

/** A one-page v2 document; `docExtra` and `pageExtra` add options at those levels. */
function v2(blocks: Json[], docExtra: Json = {}, pageExtra: Json = {}) {
  return loaded({
    schemaVersion: 2,
    contentId: 'test/verses',
    lang: 'en',
    dir: 'ltr',
    ...docExtra,
    pages: [{ ...pageExtra, blocks }],
  });
}

function article(): HTMLElement {
  return screen.getByRole('article');
}

function blocks(): HTMLElement[] {
  return Array.from(article().querySelectorAll<HTMLElement>('p, h2'));
}

/** The span holding the verse text (after the label, if any). */
function body(p: Element): HTMLElement {
  return p.lastElementChild as HTMLElement;
}

function only(): HTMLElement {
  const [first] = blocks();
  return first!;
}

describe('verse block: label (AC6, AC12)', () => {
  it('shows the label first, as its own isolate, followed by one space', () => {
    renderReading(v2([{ type: 'verse', label: '12', text: 'The LORD is my shepherd' }]));
    const p = only();
    expect(p.tagName).toBe('P');
    expect(p.classList.contains('block')).toBe(true);
    expect(p.classList.contains('verse')).toBe(true);
    const label = p.querySelector('bdi.label')!;
    expect(label.textContent).toBe('12');
    expect(label.getAttribute('dir')).toBe('ltr');
    expect(p.firstChild).toBe(label);
    expect(p.textContent).toBe('12 The LORD is my shepherd');
  });

  it('reserves nothing without a label', () => {
    renderReading(v2([{ type: 'verse', text: 'No label here' }]));
    const p = only();
    expect(p.querySelector('.label')).toBeNull();
    expect(p.textContent).toBe('No label here');
  });

  it('collapses line breaks in a label to spaces', () => {
    renderReading(v2([{ type: 'verse', label: 'a\nb', text: 'x' }]));
    expect(only().querySelector('.label')!.textContent).toBe('a b');
  });

  it('gives a digits-only label in an RTL verse the verse direction', () => {
    renderReading(
      v2([{ type: 'verse', label: '3', text: 'נפשי ישובב' }], { dir: 'rtl', lang: 'he' }),
    );
    const p = only();
    expect(p.getAttribute('dir')).toBe('rtl');
    expect(p.querySelector('.label')!.getAttribute('dir')).toBe('rtl');
  });
});

describe('verse block: first-word emphasis (AC7)', () => {
  it('splits at the first whitespace; one word is all first word', () => {
    expect(splitFirstWord('Blessed is the man')).toEqual(['Blessed', ' is the man']);
    expect(splitFirstWord('"Blessed," he said')).toEqual(['"Blessed,"', ' he said']);
    expect(splitFirstWord('Alone')).toEqual(['Alone', '']);
  });

  it('emphasises the first word when on at the block', () => {
    renderReading(v2([{ type: 'verse', text: 'Blessed is the man', firstWordEmphasis: true }]));
    const first = only().querySelector('.firstWord')!;
    expect(first.textContent).toBe('Blessed');
    expect(only().textContent).toBe('Blessed is the man');
  });

  it('inherits from the page and the document, and a lower false switches it off', () => {
    renderReading(
      v2(
        [
          { type: 'verse', text: 'From page' },
          { type: 'verse', text: 'Switched off', firstWordEmphasis: false },
        ],
        { firstWordEmphasis: false },
        { firstWordEmphasis: true },
      ),
    );
    const [a, b] = blocks();
    expect(a!.querySelector('.firstWord')!.textContent).toBe('From');
    expect(b!.querySelector('.firstWord')).toBeNull();
  });

  it('inherits from the document', () => {
    renderReading(v2([{ type: 'verse', text: 'From doc' }], { firstWordEmphasis: true }));
    expect(only().querySelector('.firstWord')!.textContent).toBe('From');
  });

  it('is off without the option', () => {
    renderReading(v2([{ type: 'verse', text: 'Plain verse' }]));
    expect(only().querySelector('.firstWord')).toBeNull();
  });

  it('never applies with a label', () => {
    renderReading(v2([{ type: 'verse', label: '1', text: 'Labelled', firstWordEmphasis: true }]));
    expect(only().querySelector('.firstWord')).toBeNull();
  });

  it('uses part A of a two-part verse', () => {
    renderReading(
      v2([
        { type: 'verse', parts: ['He restores my soul', 'he leads me'], firstWordEmphasis: true },
      ]),
    );
    const halves = body(only()).querySelectorAll(':scope > bdi');
    expect(halves[0]!.querySelector('.firstWord')!.textContent).toBe('He');
    expect(halves[1]!.querySelector('.firstWord')).toBeNull();
  });
});

describe('verse block: quote marks (AC8)', () => {
  it('marks the body as quoted; no glyph is in the text', () => {
    renderReading(v2([{ type: 'verse', label: '1', text: 'Quoted', quoteMarks: true }]));
    const p = only();
    const text = body(p);
    expect(text.classList.contains('quoted')).toBe(true);
    // The label is outside the quoted body.
    expect(text.contains(p.querySelector('.label'))).toBe(false);
    for (const glyph of ['\u201C', '\u201D', '\u201E', '\u00AB', '\u00BB', '"']) {
      expect(p.textContent).not.toContain(glyph);
    }
  });

  it('follows closest-wins: page on, block off', () => {
    renderReading(
      v2(
        [
          { type: 'verse', text: 'On' },
          { type: 'verse', text: 'Off', quoteMarks: false },
        ],
        {},
        { quoteMarks: true },
      ),
    );
    const [a, b] = blocks();
    expect(body(a!).classList.contains('quoted')).toBe(true);
    expect(body(b!).classList.contains('quoted')).toBe(false);
  });
});

describe('verse block: two-part line (AC9, AC12)', () => {
  it('renders A, the separator text, then B, each half its own isolate', () => {
    renderReading(v2([{ type: 'verse', label: '1', parts: ['Who is he?', 'The LORD.'] }]));
    const p = only();
    const text = body(p);
    const [a, separator, b] = Array.from(text.children) as HTMLElement[];
    expect(a!.tagName).toBe('BDI');
    expect(a!.textContent).toBe('Who is he?');
    expect(a!.getAttribute('dir')).toBe('ltr');
    expect(separator!.classList.contains('separator')).toBe(true);
    expect(separator!.textContent).toBe(VERSE_SEPARATOR);
    expect(VERSE_SEPARATOR).toBe('\u00A0\u2013 ');
    expect(b!.tagName).toBe('BDI');
    expect(b!.textContent).toBe('The LORD.');
    expect(a!.contains(separator!)).toBe(false);
    expect(p.textContent).toBe(`1 Who is he?${VERSE_SEPARATOR}The LORD.`);
  });

  it('takes the direction of dir "auto" from part A', () => {
    renderReading(
      v2([{ type: 'verse', dir: 'auto', parts: ['שיר המעלות', 'ascent'] }], { dir: 'ltr' }),
    );
    const p = only();
    expect(p.getAttribute('dir')).toBe('rtl');
    for (const half of body(p).querySelectorAll(':scope > bdi')) {
      expect(half.getAttribute('dir')).toBe('rtl');
    }
  });

  it('keeps an LTR verse with its own lang inside an RTL page', () => {
    renderReading(
      v2(
        [
          { type: 'verse', label: 'א', text: 'שיר' },
          { type: 'verse', dir: 'ltr', lang: 'en', label: '1', parts: ['A?', 'B'] },
        ],
        { dir: 'rtl', lang: 'he' },
      ),
    );
    const [rtl, ltr] = blocks();
    expect(rtl!.getAttribute('dir')).toBe('rtl');
    expect(ltr!.getAttribute('dir')).toBe('ltr');
    expect(ltr!.getAttribute('lang')).toBe('en');
    expect(ltr!.querySelector('.label')!.getAttribute('dir')).toBe('ltr');
  });
});

describe('verse block: justify (AC10)', () => {
  it('justifies verses only, closest wins', () => {
    renderReading(
      v2(
        [
          { type: 'heading', text: 'Heading' },
          { text: 'Paragraph' },
          { type: 'instruction', text: 'Say:' },
          { type: 'verse', text: 'Justified' },
          { type: 'verse', text: 'Not justified', justify: false },
        ],
        { justify: true },
      ),
    );
    const [heading, paragraph, instruction, on, off] = blocks();
    expect(heading!.classList.contains('justify')).toBe(false);
    expect(paragraph!.classList.contains('justify')).toBe(false);
    expect(instruction!.classList.contains('justify')).toBe(false);
    expect(on!.classList.contains('justify')).toBe(true);
    expect(off!.classList.contains('justify')).toBe(false);
  });
});

describe('instruction block (AC11)', () => {
  it('has the instruction class and a hidden prefix in the interface language', () => {
    renderReading(
      v2([{ type: 'instruction', text: 'לפני הקריאה:' }], { dir: 'rtl', lang: 'he' }),
      'en',
    );
    const p = only();
    expect(p.classList.contains('instruction')).toBe(true);
    expect(p.getAttribute('dir')).toBe('rtl');
    const prefix = p.querySelector('.visually-hidden')!;
    expect(prefix.textContent).toBe('Instruction: ');
    expect(prefix.getAttribute('lang')).toBe('en');
    expect(prefix.getAttribute('dir')).toBe('ltr');
    expect(p.textContent).toBe('Instruction: לפני הקריאה:');
  });

  it('uses the Hebrew prefix with a Hebrew interface', () => {
    renderReading(v2([{ type: 'instruction', text: 'Say:' }]), 'he');
    const prefix = only().querySelector('.visually-hidden')!;
    expect(prefix.textContent).toBe('הוראה: ');
    expect(prefix.getAttribute('lang')).toBe('he');
    expect(prefix.getAttribute('dir')).toBe('rtl');
  });

  it('applies no display option, even inherited', () => {
    renderReading(
      v2(
        [{ type: 'instruction', text: 'Say this now:' }],
        { firstWordEmphasis: true, quoteMarks: true, justify: true },
        { firstWordEmphasis: true, quoteMarks: true, justify: true },
      ),
    );
    const p = only();
    expect(p.querySelector('.firstWord, .quoted, .label')).toBeNull();
    expect(p.classList.contains('justify')).toBe(false);
  });
});

describe('v1 pages are unchanged (AC2)', () => {
  it('renders paragraphs and headings as before', () => {
    renderReading(
      loaded({
        schemaVersion: 1,
        contentId: 'test/v1',
        pages: [{ blocks: [{ type: 'heading', text: 'H' }, { text: 'P' }] }],
      }),
    );
    const [h, p] = blocks();
    expect(h!.tagName).toBe('H2');
    expect(h!.className).toBe('block heading');
    expect(p!.tagName).toBe('P');
    expect(p!.className).toBe('block');
    expect(p!.children).toHaveLength(0);
  });
});

describe('the verse sample (#123 AC20)', () => {
  it('renders an instruction and a two-part verse whose part A ends in "?"', () => {
    renderReading(loaded(sampleText('verses-he')));
    const article = screen.getByRole('article');
    expect(article.getAttribute('dir')).toBe('rtl');
    expect(article.querySelector('.instruction')!.textContent).toBe('Instruction: קוראים בקול:');
    const twoPart = article.querySelector('.separator')!.closest('p')!;
    expect(body(twoPart).firstElementChild!.textContent.endsWith('?')).toBe(true);
    expect(body(twoPart).classList.contains('quoted')).toBe(true);
  });
});
