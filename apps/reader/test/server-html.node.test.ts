// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseReaderConfig } from '../src/config/schema.js';
import {
  CONFIG_PLACEHOLDER,
  FONTS_PLACEHOLDER,
  renderIndexHtml,
  serialiseConfig,
} from '../server/html.js';
import { INDEX_TEMPLATE } from './helpers/server.js';

const IDS = ['samples/psalms-he'];
const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);

function configBlock(html: string): string {
  const match = /<script type="application\/json" id="reader-config">(.*?)<\/script>/s.exec(html);
  if (!match) throw new Error('no config block');
  return match[1]!;
}

describe('config injection (ADR 0005 E1, security C5)', () => {
  const config = parseReaderConfig({ READER_SRC_ORIGINS: 'https://a.example' }, IDS);

  it('replaces the placeholder with a JSON block', () => {
    const html = renderIndexHtml(INDEX_TEMPLATE, config, '');
    expect(html).not.toContain(CONFIG_PLACEHOLDER);
    expect(JSON.parse(configBlock(html))).toEqual({
      entry: 'library',
      book: null,
      library: 'on',
      uiLang: 'auto',
      srcOrigins: ['https://a.example'],
      fetchTimeoutSeconds: 15,
      srcMaxBytes: 5_242_880,
      sync: null,
    });
  });

  it('escapes <, >, &, U+2028 and U+2029 as JSON escapes, and round-trips', () => {
    const hostile = { ...config, book: `</script><!--<script>&${LS}${PS}` };
    const json = serialiseConfig(hostile);
    for (const char of ['<', '>', '&', LS, PS]) expect(json).not.toContain(char);
    const bs = String.fromCharCode(92);
    for (const escape of ['003c', '003e', '0026', '2028', '2029']) {
      expect(json).toContain(`${bs}u${escape}`);
    }
    expect(json).not.toContain('&lt;');
    const html = renderIndexHtml(INDEX_TEMPLATE, hostile, '');
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    expect((JSON.parse(configBlock(html)) as { book: string }).book).toBe(hostile.book);
  });

  it('never includes values outside the public field list', () => {
    const withSecrets = parseReaderConfig(
      { TOKEN_SECRET: 'super-secret-x', PORT: '9999', HOST: '10.1.2.3' },
      IDS,
    );
    const html = renderIndexHtml(
      INDEX_TEMPLATE,
      {
        ...withSecrets,
        ...({ extra: 'leak-me' } as object),
      },
      '',
    );
    for (const value of ['super-secret-x', '9999', '10.1.2.3', 'leak-me', 'warnings']) {
      expect(html).not.toContain(value);
    }
  });

  it('requires the placeholder exactly once', () => {
    expect(() => renderIndexHtml(`<html>${FONTS_PLACEHOLDER}</html>`, config, '')).toThrow(
      /exactly once/,
    );
    expect(() =>
      renderIndexHtml(`${FONTS_PLACEHOLDER}${CONFIG_PLACEHOLDER}${CONFIG_PLACEHOLDER}`, config, ''),
    ).toThrow(/exactly once/);
  });
});

describe('font links placeholder (#176 security C6)', () => {
  const config = parseReaderConfig({}, IDS);
  const LINK = '<link rel="stylesheet" href="/assets/fonts/fonts-0123456789abcdef.css">';

  it('puts the links in place of the fonts placeholder and the config block in its own', () => {
    const html = renderIndexHtml(INDEX_TEMPLATE, config, LINK);
    expect(html).not.toContain(FONTS_PLACEHOLDER);
    expect(html).not.toContain(CONFIG_PLACEHOLDER);
    expect(html.indexOf(LINK)).toBeGreaterThan(-1);
    expect(html.indexOf(LINK)).toBeLessThan(html.indexOf('id="reader-config"'));
  });

  it('requires the fonts placeholder exactly once', () => {
    expect(() => renderIndexHtml(`<html>${CONFIG_PLACEHOLDER}</html>`, config, LINK)).toThrow(
      /exactly once/,
    );
    expect(() =>
      renderIndexHtml(`${FONTS_PLACEHOLDER}${FONTS_PLACEHOLDER}${CONFIG_PLACEHOLDER}`, config, ''),
    ).toThrow(/exactly once/);
  });

  it('works with the placeholders in either order', () => {
    const html = renderIndexHtml(`a${CONFIG_PLACEHOLDER}b${FONTS_PLACEHOLDER}c`, config, 'LINKS');
    expect(html).toMatch(
      /^a<script type="application\/json" id="reader-config">.*<\/script>bLINKSc$/,
    );
  });

  it('inserts text literally: no $ patterns, no second pass over inserted text', () => {
    const hostile = { ...config, book: `${FONTS_PLACEHOLDER}$&$'$\`` };
    const html = renderIndexHtml(INDEX_TEMPLATE, hostile, `x$&$'${CONFIG_PLACEHOLDER}`);
    expect(html).toContain(`x$&$'${CONFIG_PLACEHOLDER}`);
    expect(html.match(/id="reader-config"/g)).toHaveLength(1);
    expect((JSON.parse(configBlock(html)) as { book: string }).book).toBe(hostile.book);
  });

  it('is the placeholder the built index.html carries', () => {
    expect(INDEX_TEMPLATE).toContain(FONTS_PLACEHOLDER);
  });
});
