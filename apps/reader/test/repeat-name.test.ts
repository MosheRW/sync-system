import { describe, expect, it } from 'vitest';
import { buildRepeatTable, headingName } from '../src/content/repeat.js';
import { en } from '../src/i18n/en.js';
import { he } from '../src/i18n/he.js';
import { countedName, verseName } from '../src/repeat/name.js';
import { sectionsDoc } from './helpers/repeat.js';

// The `{verse}` name of a counted item (#190 ADR 0040 D1, architecture 4.4,
// security S7, M1, L1). Invented text only.

const FSI = '\u2068';
const PDI = '\u2069';

function fmt(template: string, values: Readonly<Record<string, string | number>> = {}): string {
  return template.replace(/\{(\w+)\}/g, (_m, key: string) => String(values[key] ?? ''));
}

describe('countedName for sections (ADR 0040 D1)', () => {
  const table = buildRepeatTable(sectionsDoc());
  const name = (k: number, t = en) => countedName(table.items[k]!, t, fmt);

  it('uses the label first, in an isolate', () => {
    expect(name(1)).toBe(`${FSI}Garden lines${PDI}`);
  });

  it('else the first non-blank heading anywhere in the section', () => {
    expect(name(0)).toBe(`${FSI}Passage A${PDI}`);
    expect(name(5)).toBe(`${FSI}Evening walk${PDI}`);
  });

  it('else "section n", counting hidden sections of the page', () => {
    expect(name(3)).toBe('section 1');
    expect(table.items[5]!.number).toBe(3);
  });

  it('says "קטע n" in Hebrew', () => {
    expect(name(3, he)).toBe('קטע 1');
  });

  it('keeps the verse names of #124', () => {
    expect(name(2)).toBe('verse 1');
    expect(verseName('א', 4, en, fmt)).toBe(`${FSI}א${PDI}`);
    expect(verseName(undefined, 4, en, fmt)).toBe('verse 4');
  });
});

describe('headingName (security S7, M1, L1)', () => {
  it('collapses line breaks and spaces to one space and trims', () => {
    expect(headingName('  Evening \r\n\n  walk  ')).toBe('Evening walk');
  });

  it('is undefined for a blank heading', () => {
    expect(headingName('')).toBeUndefined();
    expect(headingName(' \n\t ')).toBeUndefined();
  });

  it('strips bidi controls so the isolate cannot be closed early', () => {
    expect(headingName('Passage\u2069\u202e A\u200f')).toBe('Passage A');
    expect(headingName('\u2066\u2067\u2068')).toBeUndefined();
  });

  it('truncates to 80 code points with an ellipsis', () => {
    const long = 'a'.repeat(81);
    const cut = headingName(long)!;
    expect([...cut]).toHaveLength(80);
    expect(cut.endsWith('…')).toBe(true);
    expect(headingName('a'.repeat(80))).toBe('a'.repeat(80));
  });

  it('never splits a surrogate pair', () => {
    const emoji = '\u{1F600}';
    const cut = headingName(emoji.repeat(100))!;
    expect([...cut]).toHaveLength(80);
    expect(cut).toBe(`${emoji.repeat(79)}…`);
    // A pair across the bounded slice's edge is dropped whole.
    const edge = headingName(`${'a'.repeat(319)}${emoji}`)!;
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(edge)).toBe(false);
  });

  it('names a 20 000-character heading of spaces in under 20 ms (M1)', () => {
    const hostile = `a${' '.repeat(19_999)}`;
    const start = performance.now();
    for (let i = 0; i < 10; i++) headingName(hostile);
    expect((performance.now() - start) / 10).toBeLessThan(20);
    expect(headingName(hostile)).toBe('a');
  });
});
