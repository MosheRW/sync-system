// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Design tokens (ADR 0002, #183 design 10, ADR 0036). Read as text: the
// rules below are simple enough that a small block parser is exact here.

const src = join(import.meta.dirname, '..', 'src');
const tokens = readFileSync(join(src, 'styles', 'tokens.css'), 'utf8');
const readingCss = readFileSync(join(src, 'components', 'ReadingScreen.module.css'), 'utf8');
const versesCss = readFileSync(join(src, 'components', 'Verses.module.css'), 'utf8');

/** The body of the first `{ ... }` block after `start` (nested braces counted). */
function blockAfter(css: string, start: string): string {
  const at = css.indexOf(start);
  if (at === -1) throw new Error(`not found: ${start}`);
  const open = css.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') {
      depth--;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  throw new Error(`unclosed block: ${start}`);
}

/** `--name: value;` declarations of a block, in order. */
function declarations(body: string): [string, string][] {
  const out: [string, string][] = [];
  const clean = body.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const match of clean.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    out.push([match[1]!, match[2]!.replace(/\s+/g, ' ').trim()]);
  }
  return out;
}

function rootTokens(): Map<string, string> {
  return new Map(declarations(blockAfter(tokens, ':root {')));
}

describe('spread layout tokens (#183 design 10)', () => {
  it('defines the spread tokens with the design values', () => {
    const root = rootTokens();
    expect(root.get('--measure-spread')).toBe('35.4375rem');
    expect(root.get('--spread-pad')).toBe('4vw');
    expect(root.get('--spread-word-spacing')).toBe('0.5vmin');
    expect(root.get('--spread-scale')).toBe('1');
    expect(root.get('--spread-block-gap')).toBe('clamp(var(--space-2), 3vh, var(--space-12))');
  });

  it('switches the scale to 1.5 from 430px up, in one media query (row c)', () => {
    const media = blockAfter(tokens, '@media (min-width: 430px)');
    expect(declarations(media)).toEqual([['--spread-scale', '1.5']]);
    expect(tokens.match(/--spread-scale/g)).toHaveLength(2);
  });

  it('sizes spread text in rem through the tokens (scales with the user text size)', () => {
    expect(blockAfter(readingCss, '.spreadText {')).toContain(
      'font-size: calc(var(--text-body) * var(--spread-scale))',
    );
    expect(blockAfter(readingCss, '.spreadHeading {')).toContain(
      'font-size: calc(var(--text-xl) * var(--spread-scale))',
    );
    expect(rootTokens().get('--text-body')).toMatch(/rem$/);
    expect(rootTokens().get('--text-xl')).toMatch(/rem$/);
  });

  it('keeps the standard gaps as the fallbacks (standard books unchanged)', () => {
    expect(blockAfter(readingCss, '.page > * + * {')).toContain(
      'margin-block-start: var(--page-block-gap, var(--space-4))',
    );
    expect(versesCss).toContain('margin-block-start: var(--verse-run-gap, var(--space-2))');
    // Only spread pages set the gap properties.
    expect(readingCss.match(/--page-block-gap:/g)).toHaveLength(1);
    expect(readingCss.match(/--verse-run-gap:/g)).toHaveLength(1);
    expect(versesCss).not.toMatch(/--(page-block|verse-run)-gap:/);
  });

  it('places the spread column after the 640px block so it wins at every width', () => {
    expect(readingCss.lastIndexOf('.articleSpread {')).toBeGreaterThan(
      readingCss.indexOf('@media (min-width: 640px)'),
    );
  });
});

describe('theme tokens (ADR 0036 G1)', () => {
  const mediaDark = () =>
    declarations(
      blockAfter(
        blockAfter(tokens, '@media (prefers-color-scheme: dark)'),
        ":root:not([data-theme='light'])",
      ),
    );
  const explicitDark = () => declarations(blockAfter(tokens, ":root[data-theme='dark'] {"));

  it('keeps both dark blocks identical (same tokens, same values, same order)', () => {
    expect(mediaDark().length).toBeGreaterThan(10);
    expect(explicitDark()).toEqual(mediaDark());
  });

  it('overrides every light colour token in dark', () => {
    const light = [...rootTokens().keys()].filter(
      (name) =>
        (name.startsWith('--color-') && !name.startsWith('--color-qr-')) ||
        name === '--shadow-raised',
    );
    expect(
      mediaDark()
        .map(([name]) => name)
        .sort(),
    ).toEqual(light.sort());
  });

  it('lets an explicit light choice win over a dark system', () => {
    expect(tokens).toContain(
      "@media (prefers-color-scheme: dark) {\n  :root:not([data-theme='light']) {",
    );
    expect(tokens.match(/@media \(prefers-color-scheme: dark\)/g)).toHaveLength(1);
  });

  it('sets color-scheme to follow the effective theme', () => {
    expect(blockAfter(tokens, ':root {')).toMatch(/color-scheme: light dark;/);
    expect(blockAfter(tokens, ":root[data-theme='dark'] {")).toMatch(/color-scheme: dark;/);
    expect(blockAfter(tokens, ":root[data-theme='light'] {").trim()).toBe('color-scheme: light;');
  });
});

describe('inline emphasis styles (#186 design 4.1-4.4, ADR 0037 F1)', () => {
  const inlineCss = readFileSync(join(src, 'components', 'Inline.module.css'), 'utf8');
  const rule = (css: string, selector: string) =>
    blockAfter(css, selector).replace(/\s+/g, ' ').trim();

  it('defines the tracking token once', () => {
    expect(rootTokens().get('--emphasis-tracking')).toBe('0.05em');
    expect(tokens.match(/--emphasis-tracking:/g)).toHaveLength(1);
  });

  it('makes bold a real 700 and italic upright, muted and tracked, never synthesising a slant', () => {
    expect(rule(inlineCss, '.strong {')).toBe(
      'font-weight: var(--weight-strong); font-synthesis: weight;',
    );
    expect(rule(inlineCss, '.em {')).toBe(
      'font-style: normal; color: var(--color-text-muted); letter-spacing: var(--emphasis-tracking); font-synthesis: weight;',
    );
    expect(rule(inlineCss, '.emCursive {')).toBe('letter-spacing: normal;');
    expect(inlineCss).not.toMatch(/italic|oblique|@media|data-fonts/);
  });

  it('lets the first word win over emphasis inside it', () => {
    expect(versesCss).toContain('.firstWord em,\n.firstWord strong {');
    expect(rule(versesCss, '.firstWord em,')).toBe('color: inherit; letter-spacing: normal;');
  });
});
