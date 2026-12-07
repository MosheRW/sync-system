// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseReaderConfig } from '../src/config/schema.js';
import {
  CONFIG_PLACEHOLDER,
  FONTS_PLACEHOLDER,
  LIBRARY_PLACEHOLDER,
  renderIndexHtml,
  serialiseConfig,
} from '../server/html.js';
import { type RuntimeIndex, parseRuntimeIndex } from '../src/library/runtime-index.js';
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
    const html = renderIndexHtml(
      `a${CONFIG_PLACEHOLDER}b${FONTS_PLACEHOLDER}c${LIBRARY_PLACEHOLDER}d`,
      config,
      'LINKS',
    );
    expect(html).toMatch(
      /^a<script type="application\/json" id="reader-config">.*<\/script>bLINKScd$/,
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

function libraryBlockOf(html: string): string | null {
  const match = /<script type="application\/json" id="reader-library">(.*?)<\/script>/s.exec(html);
  return match === null ? null : match[1]!;
}

describe('runtime library block (#177, ADR 0035 A1, security S8)', () => {
  const config = parseReaderConfig({}, IDS);
  const FILE = '0123456789abcdef0123456789abcdef';
  const index = (title: string): RuntimeIndex => ({
    v: 1,
    mode: 'add',
    entries: [
      { contentId: 'samples/psalms-he', dir: 'rtl' },
      { contentId: 'acme/x', dir: 'ltr', title, lang: 'en', file: FILE },
    ],
  });

  it('removes the placeholder and adds no block without a mounted folder', () => {
    const html = renderIndexHtml(INDEX_TEMPLATE, config, '');
    expect(html).not.toContain(LIBRARY_PLACEHOLDER);
    expect(html).not.toContain('reader-library');
    expect(html).toContain('</script></head>');
  });

  it('injects the index, which the browser schema accepts as it is', () => {
    const html = renderIndexHtml(INDEX_TEMPLATE, config, '', index('Mounted'));
    const value = JSON.parse(libraryBlockOf(html)!) as unknown;
    expect(value).toEqual(index('Mounted'));
    expect(parseRuntimeIndex(value)).toEqual(index('Mounted'));
  });

  it('escapes a hostile mounted title (</script>, U+2028) and round-trips it', () => {
    const title = `</script><script>alert(1)</script>&${LS}${PS}<!--`;
    const html = renderIndexHtml(INDEX_TEMPLATE, config, '', index(title));
    const block = libraryBlockOf(html)!;
    for (const char of ['<', '>', '&', LS, PS]) expect(block).not.toContain(char);
    expect(html.match(/<\/script>/g)).toHaveLength(3);
    const parsed = parseRuntimeIndex(JSON.parse(block));
    expect(parsed?.entries[1]?.title).toBe(title);
  });

  it('inserts placeholder text and $ patterns from a title literally', () => {
    const title = `${CONFIG_PLACEHOLDER}$&$'${FONTS_PLACEHOLDER}`;
    const html = renderIndexHtml(INDEX_TEMPLATE, config, 'LINKS', index(title));
    expect(html.match(/id="reader-config"/g)).toHaveLength(1);
    expect(html.match(/LINKS/g)).toHaveLength(1);
    expect(parseRuntimeIndex(JSON.parse(libraryBlockOf(html)!))?.entries[1]?.title).toBe(title);
  });

  it('refuses to serialise a value the browser would refuse', () => {
    const bad = (entry: Record<string, unknown>) =>
      ({ v: 1, mode: 'add', entries: [entry] }) as unknown as RuntimeIndex;
    for (const entry of [
      { contentId: 'acme/x', dir: 'ltr', file: 'short' },
      { contentId: 'Acme/X', dir: 'ltr' },
      { contentId: 'acme/x', dir: 'auto' },
      { contentId: 'acme/x', dir: 'ltr', title: 'x'.repeat(201) },
    ]) {
      expect(() => renderIndexHtml(INDEX_TEMPLATE, config, '', bad(entry))).toThrow();
    }
  });

  it('copies only the schema fields', () => {
    const extra = index('t');
    (extra.entries[1] as unknown as Record<string, unknown>)['path'] = '/host/secret.json';
    const html = renderIndexHtml(INDEX_TEMPLATE, config, '', extra);
    expect(html).not.toContain('secret');
  });

  it('requires the library placeholder exactly once', () => {
    const two = `${FONTS_PLACEHOLDER}${CONFIG_PLACEHOLDER}`;
    expect(() => renderIndexHtml(two, config, '')).toThrow(/exactly once/);
    expect(() =>
      renderIndexHtml(`${two}${LIBRARY_PLACEHOLDER}${LIBRARY_PLACEHOLDER}`, config, ''),
    ).toThrow(/exactly once/);
  });

  it('is in the app template', () => {
    expect(INDEX_TEMPLATE).toContain(LIBRARY_PLACEHOLDER);
  });
});
