import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { InlineText, isCursiveEm, richText } from '../src/components/InlineText.js';
import { parseInline } from '../src/content/inline.js';
import { createAsLeader, renderGroupApp } from './helpers/group.js';
import { readingReady } from './helpers/app.js';
import { loaded, renderReading } from './helpers/render.js';

// Inline emphasis rendering (#186, ADR 0037; security E1, E3, E9, E10).
// Invented text only.

type Json = Record<string, unknown>;

function book(version: number, blocks: Json[], extra: Json = {}) {
  return loaded({
    schemaVersion: version,
    contentId: 'test/emphasis',
    lang: 'en',
    dir: 'ltr',
    ...extra,
    pages: [{ blocks }],
  });
}

function article(): HTMLElement {
  return screen.getByRole('article');
}

function only(): HTMLElement {
  return article().querySelector<HTMLElement>('p')!;
}

/** Every element inside the block other than the reader's own wrappers. */
function foreignElements(root: Element): string[] {
  return Array.from(root.querySelectorAll('*'))
    .map((el) => el.tagName.toLowerCase())
    .filter((tag) => !['span', 'bdi', 'strong', 'em'].includes(tag));
}

function renderNodes(text: string, lang?: string) {
  return render(
    <p>
      <InlineText nodes={richText(text)} lang={lang} />
    </p>,
  ).container.querySelector('p')!;
}

describe('InlineText: elements and text (E1)', () => {
  it('renders bold as <strong> and italic as <em> with constant classes', () => {
    const p = renderNodes('**wind** and *rain*');
    const strong = p.querySelector('strong')!;
    const em = p.querySelector('em')!;
    expect(strong.textContent).toBe('wind');
    expect(strong.className).toBe('strong');
    expect(em.textContent).toBe('rain');
    expect(em.className).toBe('em');
    expect(p.textContent).toBe('wind and rain');
  });

  it('nests in the order the first closer fixes', () => {
    expect(renderNodes('***a***').innerHTML).toBe(
      '<strong class="strong"><em class="em">a</em></strong>',
    );
    expect(renderNodes('***a** b*').innerHTML).toBe(
      '<em class="em"><strong class="strong">a</strong> b</em>',
    );
    expect(renderNodes('***a* b**').innerHTML).toBe(
      '<strong class="strong"><em class="em">a</em> b</strong>',
    );
  });

  it('shows an escaped asterisk as an asterisk', () => {
    expect(renderNodes('\\*not italic\\*').textContent).toBe('*not italic*');
  });

  it('shows a note marker as its source text until #184', () => {
    const p = renderNodes('stones[^n1] here');
    expect(p.textContent).toBe('stones[^n1] here');
    expect(p.children).toHaveLength(0);
  });

  it('sets no attribute other than the constant class', () => {
    const p = renderNodes('**a** *b* ***c*** [^n1]');
    for (const el of Array.from(p.querySelectorAll('*'))) {
      expect(el.getAttributeNames()).toEqual(['class']);
    }
  });
});

describe('InlineText: hostile strings stay text (E3)', () => {
  it.each([
    ['<script>alert(1)</script>', '<script>alert(1)</script>'],
    ['<img src=x onerror="window.__xss=1">', '<img src=x onerror="window.__xss=1">'],
    ['**<b>x</b>**', '<b>x</b>'],
    ['*javascript:alert(1)*', 'javascript:alert(1)'],
    ['[^n1]<svg onload=alert(1)>', '[^n1]<svg onload=alert(1)>'],
  ])('%j renders as text', (input, text) => {
    const p = renderNodes(input);
    expect(p.textContent).toBe(text);
    expect(foreignElements(p)).toEqual([]);
    expect(p.querySelector('script, img, b, svg, a')).toBeNull();
  });
});

describe('InlineText: malformed markers render literally, never throw (E9)', () => {
  it.each(['**open', '*open', 'a\\', 'a****b', '* *', '**a *b** c*', '\ud800*x*'])(
    '%j',
    (input) => {
      const p = renderNodes(input);
      expect(p.textContent.length).toBeGreaterThan(0);
    },
  );

  it('keeps the asterisks of an unclosed marker', () => {
    expect(renderNodes('**open').textContent).toBe('**open');
    expect(renderNodes('a****b').textContent).toBe('a****b');
  });
});

describe('InlineText: script class of italic (design 4.2, D4)', () => {
  const em = (text: string, lang?: string) => {
    const p = renderNodes(text, lang);
    return p.querySelector('em')!;
  };

  it.each([
    ['Hebrew', '*שלום*', undefined, 'em'],
    ['Latin', '*hello*', undefined, 'em'],
    ['Arabic', '*مرحبا*', undefined, 'em emCursive'],
    ['Latin inside an Arabic block', '*hello*', 'ar', 'em'],
    ['digits in an ar block', '*123*', 'ar', 'em emCursive'],
    ['digits in an ar-EG block', '*123*', 'ar-EG', 'em emCursive'],
    ['digits in an en block', '*123*', 'en', 'em'],
    ['Syriac', '*ܫܠܡܐ*', undefined, 'em emCursive'],
  ])('%s', (_what, text, lang, className) => {
    expect(em(text, lang).className).toBe(className);
  });

  it('decides on the whole run, before any first-word split', () => {
    const nodes = parseInline('*مرحبا*').nodes;
    expect(isCursiveEm(nodes[0]!, undefined)).toBe(true);
    expect(isCursiveEm({ kind: 'text', text: 'x' }, 'ar')).toBe(false);
  });
});

describe('verse and paragraph rendering in v3 (architecture 4.5)', () => {
  it('renders emphasis in a verse text, a paragraph and each half', () => {
    renderReading(
      book(3, [
        { type: 'verse', text: '**The wind** blows *softly*' },
        { text: 'A *calm* river.' },
        { type: 'verse', parts: ['**The sky**', 'is *clear*'] },
      ]),
    );
    const [verse, paragraph, parts] = Array.from(article().querySelectorAll('p'));
    expect(verse!.querySelector('strong')!.textContent).toBe('The wind');
    expect(verse!.querySelector('em')!.textContent).toBe('softly');
    expect(paragraph!.querySelector('em')!.textContent).toBe('calm');
    expect(paragraph!.textContent).toBe('A calm river.');
    const halves = parts!.querySelectorAll('bdi');
    expect(halves[0]!.querySelector('strong')!.textContent).toBe('The sky');
    expect(halves[1]!.querySelector('em')!.textContent).toBe('clear');
  });

  it('keeps headings and instructions plain (C1)', () => {
    renderReading(
      book(3, [
        { type: 'heading', text: '**Morning**' },
        { type: 'instruction', text: 'Read *slowly*' },
        { type: 'verse', label: '*1', text: 'x' },
      ]),
    );
    expect(article().querySelector('h2')!.textContent).toBe('**Morning**');
    expect(article().textContent).toContain('Read *slowly*');
    expect(article().querySelector('.label')!.textContent).toBe('*1');
    expect(article().querySelectorAll('strong, em')).toHaveLength(0);
  });

  it('wraps the first word on the tree: "**ab** cd"', () => {
    renderReading(book(3, [{ type: 'verse', text: '**ab** cd', firstWordEmphasis: true }]));
    const first = only().querySelector('.firstWord')!;
    expect(first.innerHTML).toBe('<strong class="strong">ab</strong>');
    expect(only().textContent).toBe('ab cd');
  });

  it('splits an element across the first word: "a**b c**"', () => {
    renderReading(book(3, [{ type: 'verse', text: 'a**b c**', firstWordEmphasis: true }]));
    const first = only().querySelector('.firstWord')!;
    expect(first.innerHTML).toBe('a<strong class="strong">b</strong>');
    expect(first.nextElementSibling!.outerHTML).toBe('<strong class="strong"> c</strong>');
  });

  it('keeps the cursive class on both parts of a split italic run', () => {
    renderReading(
      book(3, [{ type: 'verse', text: '*مرحبا بالعالم*', firstWordEmphasis: true }], {
        lang: 'ar',
        dir: 'rtl',
      }),
    );
    const ems = only().querySelectorAll('em');
    expect(ems).toHaveLength(2);
    for (const em of Array.from(ems)) expect(em.className).toBe('em emCursive');
  });

  it('applies the first word only to part A', () => {
    renderReading(
      book(3, [{ type: 'verse', parts: ['*one* two', '**three** four'], firstWordEmphasis: true }]),
    );
    expect(only().querySelectorAll('.firstWord')).toHaveLength(1);
    expect(only().querySelector('.firstWord')!.innerHTML).toBe('<em class="em">one</em>');
  });

  it('keeps emphasis inside the quote span, dir and lang unchanged', () => {
    renderReading(
      book(3, [{ type: 'verse', text: '**שלום** עולם', quoteMarks: true, lang: 'he', dir: 'rtl' }]),
    );
    const p = only();
    expect(p.getAttribute('dir')).toBe('rtl');
    expect(p.getAttribute('lang')).toBe('he');
    const quoted = p.querySelector('.quoted')!;
    expect(quoted.firstElementChild!.tagName).toBe('STRONG');
    expect(p.textContent).toBe('שלום עולם');
  });

  it('renders spread-layout halves with emphasis', () => {
    renderReading(
      book(3, [{ type: 'verse', parts: ['*a* b', 'c **d**'], layout: 'spread', quoteMarks: true }]),
    );
    expect(only().querySelector('.quoteOpen em')!.textContent).toBe('a');
    expect(only().querySelector('.quoteClose strong')!.textContent).toBe('d');
  });

  it('copies the rendered text: no markers in the DOM', () => {
    renderReading(book(3, [{ type: 'verse', text: '**a** \\*b\\* *c*' }]));
    expect(only().textContent).toBe('a *b* c');
  });
});

describe('v1 and v2 books are unchanged (E10)', () => {
  it.each([1, 2])('v%i paragraph keeps its asterisks as text', (version) => {
    renderReading(book(version, [{ text: '**a** and *b*' }]));
    expect(only().textContent).toBe('**a** and *b*');
    expect(only().children).toHaveLength(0);
  });

  it('v2 verse, halves and first word keep their asterisks as text', () => {
    renderReading(
      book(2, [
        { type: 'verse', text: '**ab** cd', firstWordEmphasis: true },
        { type: 'verse', parts: ['*x*', '**y**'] },
      ]),
    );
    const [verse, parts] = Array.from(article().querySelectorAll('p'));
    expect(verse!.querySelector('.firstWord')!.textContent).toBe('**ab**');
    expect(verse!.textContent).toBe('**ab** cd');
    expect(parts!.textContent).toContain('*x*');
    expect(parts!.textContent).toContain('**y**');
    expect(article().querySelectorAll('strong, em')).toHaveLength(0);
  });
});

describe('emphasis never reaches the sync layer (#185, E10)', () => {
  const BOOK = {
    schemaVersion: 3,
    contentId: 'test/emphasis-sync',
    title: 'Emphasis',
    pages: [
      { blocks: [{ type: 'verse', text: '**Rain** on the *road*.' }] },
      { blocks: [{ text: 'The *bridge* is **old**.' }] },
    ],
  };

  it('sends no position update when a v3 page with emphasis renders', async () => {
    const { client } = await renderGroupApp({
      location: { search: '?src=https%3A%2F%2Fcontent.example.org%2Femphasis.json' },
      fetchImpl: () => Promise.resolve(new Response(JSON.stringify(BOOK))),
    });
    await createAsLeader(client);
    for (const dialog of screen.queryAllByRole('dialog')) {
      fireEvent.keyDown(dialog, { key: 'Escape' });
    }
    expect(article().querySelector('strong')!.textContent).toBe('Rain');
    await act(async () => {
      await Promise.resolve();
    });
    expect(client.count('updatePosition')).toBe(0);

    // The page-turn path still sends exactly one update; a page move
    // resets the finished flags (#185), and nothing else rides along.
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    await readingReady(/^2 \/ 2$/);
    expect(client.calls.get('updatePosition')).toEqual([
      [{ v: 1, pageIndex: 1 }, { keepFinished: false }],
    ]);
  });
});

describe('note markers through renderNote (#184)', () => {
  it('renders markers literally without a renderer', () => {
    const { container } = render(
      <InlineText nodes={parseInline('a[^x] *b[^y]*').nodes} lang="en" />,
    );
    expect(container.textContent).toBe('a[^x] b[^y]');
  });

  it('hands every marker, inside emphasis too, to the renderer', () => {
    const seen: string[] = [];
    const { container } = render(
      <InlineText
        nodes={parseInline('a[^x] **b[^y]**').nodes}
        lang="en"
        renderNote={(node, key) => {
          seen.push(node.id);
          return <sup key={key}>{node.id.length}</sup>;
        }}
      />,
    );
    expect(seen).toEqual(['x', 'y']);
    expect(container.querySelectorAll('sup')).toHaveLength(2);
    expect(container.querySelector('strong sup')).not.toBeNull();
  });
});
