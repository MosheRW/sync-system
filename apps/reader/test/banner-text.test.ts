import { describe, expect, it } from 'vitest';
import { BANNER_SLICE, bannerText } from '../src/components/banner-text.js';

describe('bannerText', () => {
  it.each([
    ['plain', 'Psalm 23', 'Psalm 23'],
    ['a line break', 'one\ntwo', 'one two'],
    ['breaks with spaces around', 'one  \r\n \n  two', 'one two'],
    ['spaces without a break stay', 'one   two', 'one   two'],
    ['edge spaces without a break stay', '  one  ', '  one  '],
    ['a leading break', '\n one', ' one'],
  ])('%s', (_name, input, expected) => {
    expect(bannerText(input)).toBe(expected);
  });

  it('cuts to the slice, never inside a surrogate pair', () => {
    expect(bannerText('a'.repeat(BANNER_SLICE + 50))).toHaveLength(BANNER_SLICE);
    const split = `${'a'.repeat(BANNER_SLICE - 1)}😀b`;
    expect(bannerText(split)).toBe('a'.repeat(BANNER_SLICE - 1));
  });

  it('a 20 000-space heading stays cheap', () => {
    const spaces = ' '.repeat(20_000);
    for (const text of [spaces, `${spaces}x`, `x${spaces}\n`]) {
      const start = performance.now();
      bannerText(text);
      expect(performance.now() - start).toBeLessThan(20);
    }
  });
});
