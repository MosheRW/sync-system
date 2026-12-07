import { describe, expect, it } from 'vitest';
import { ConfigError } from '../src/config/config-error.js';
import {
  type EnvSource,
  parsePublicConfig,
  parseReaderConfig,
  parseResourceSettings,
  publicConfig,
} from '../src/config/schema.js';

const IDS = ['samples/psalms-he', 'samples/untitled'];

function problems(env: EnvSource, ids: readonly string[] = IDS): readonly string[] {
  try {
    parseReaderConfig(env, ids);
  } catch (err) {
    if (err instanceof ConfigError) return err.problems;
    throw err;
  }
  throw new Error('expected a config error');
}

describe('READER_FONTS (#176, ADR 0034)', () => {
  it.each(['self', 'google', 'system'] as const)('accepts %s', (mode) => {
    expect(parseReaderConfig({ READER_FONTS: mode }, IDS).fonts).toBe(mode);
  });

  it('defaults to self when unset, empty or blank', () => {
    expect(parseReaderConfig({}, IDS).fonts).toBe('self');
    expect(parseReaderConfig({ READER_FONTS: '' }, IDS).fonts).toBe('self');
    expect(parseReaderConfig({ READER_FONTS: '  ' }, IDS).fonts).toBe('self');
  });

  it('trims the value', () => {
    expect(parseReaderConfig({ READER_FONTS: ' google ' }, IDS).fonts).toBe('google');
  });

  it.each(['SELF', 'Google', 'bundled', 'self,google', 'none'])(
    'refuses %s (exact, case-sensitive values)',
    (value) => {
      expect(problems({ READER_FONTS: value })).toEqual([
        `READER_FONTS "${value}" must be one of: self, google, system`,
      ]);
    },
  );

  it('escapes control characters in the echoed value', () => {
    expect(problems({ READER_FONTS: 'a\u0007b' })).toEqual([
      'READER_FONTS "a?b" must be one of: self, google, system',
    ]);
  });

  it('never reaches the public config sent to the browser', () => {
    const config = parseReaderConfig({ READER_FONTS: 'google' }, IDS);
    expect(Object.keys(publicConfig(config))).not.toContain('fonts');
    expect(JSON.stringify(publicConfig(config))).not.toContain('google');
  });
});

describe('host-mounted resources and font roles (#177, ADR 0035)', () => {
  it('reads nothing by default: no folder, mode add, manifest roles', () => {
    const config = parseReaderConfig({}, IDS);
    expect(config.resources).toEqual({ dir: null, mode: 'add' });
    expect(config.fontRoles).toEqual({ ui: null, reading: null });
    expect(parseResourceSettings({})).toEqual({
      resources: { dir: null, mode: 'add' },
      fontRoles: { ui: null, reading: null },
      problems: [],
    });
  });

  it.each(['/resources', '/srv/my books', 'C:\\data\\resources', 'D:/resources'])(
    'accepts the absolute path %s',
    (dir) => {
      expect(parseReaderConfig({ READER_RESOURCES_DIR: dir }, IDS).resources.dir).toBe(dir);
    },
  );

  it.each(['resources', './resources', '../resources', '~/resources', 'C:resources', '/a\u0000b'])(
    'refuses %s (not an absolute path, or NUL)',
    (dir) => {
      expect(problems({ READER_RESOURCES_DIR: dir })).toEqual([
        `READER_RESOURCES_DIR "${dir.replace('\u0000', '?')}" must be an absolute path`,
      ]);
    },
  );

  it.each(['add', 'replace'] as const)('accepts the mode %s', (mode) => {
    expect(parseReaderConfig({ READER_RESOURCES_MODE: mode }, IDS).resources.mode).toBe(mode);
  });

  it.each(['Add', 'REPLACE', 'merge', 'add,replace'])('refuses the mode %s', (mode) => {
    expect(problems({ READER_RESOURCES_MODE: mode })).toEqual([
      `READER_RESOURCES_MODE "${mode}" must be one of: add, replace`,
    ]);
  });

  it('reads the role settings, trimmed', () => {
    const config = parseReaderConfig(
      { READER_FONT_UI: ' My Sans ', READER_FONT_READING: 'Noto Serif Hebrew' },
      IDS,
    );
    expect(config.fontRoles).toEqual({ ui: 'My Sans', reading: 'Noto Serif Hebrew' });
  });

  it.each([
    ["a'b", "a'b"],
    ['a"b', 'a\\"b'],
    ['a}b', 'a}b'],
    ['a;b', 'a;b'],
    ['a*/b', 'a*/b'],
    ['a<b', 'a<b'],
    ['url(x)', 'url(x)'],
    ['a\\b', 'a\\\\b'],
    ['a-b', 'a-b'],
    ['a\u202eb', 'a\u202eb'],
  ])('refuses the role value %s before any lookup', (value) => {
    const found = problems({ READER_FONT_UI: value, READER_FONT_READING: value });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatch(/^READER_FONT_UI ".*" must be a font family name/);
    expect(found[1]).toMatch(/^READER_FONT_READING ".*" must be a font family name/);
  });

  it('escapes control characters in an echoed role value', () => {
    expect(problems({ READER_FONT_UI: 'a\u001b[31mb' })).toEqual([
      'READER_FONT_UI "a?[31mb" must be a font family name (letters, digits, spaces)',
    ]);
  });

  it('warns, without an error, when a role is set in system mode (Q8)', () => {
    const config = parseReaderConfig(
      { READER_FONTS: 'system', READER_FONT_UI: 'My Sans', READER_FONT_READING: 'My Serif' },
      IDS,
    );
    expect(config.warnings).toEqual([
      'READER_FONT_UI is set but READER_FONTS is system, which uses no web fonts',
      'READER_FONT_READING is set but READER_FONTS is system, which uses no web fonts',
    ]);
  });

  it('names mounted books in two problems only when a folder was loaded', () => {
    const env = { READER_ENTRY: 'default-book', READER_BOOK: 'acme/missing' } as const;
    expect(problems(env)).toEqual(['READER_BOOK "acme/missing" is not a bundled book']);
    try {
      parseReaderConfig(env, IDS, { mounted: true });
      throw new Error('expected a config error');
    } catch (err) {
      expect((err as ConfigError).problems).toEqual([
        'READER_BOOK "acme/missing" is not a bundled or mounted book',
      ]);
    }
    try {
      parseReaderConfig({}, [], { mounted: true });
      throw new Error('expected a config error');
    } catch (err) {
      expect((err as ConfigError).problems).toEqual([
        'READER_LIBRARY is on but the library is empty (add books to READER_RESOURCES_DIR or set READER_LIBRARY=off)',
      ]);
    }
  });

  it('never reaches the public config sent to the browser (S11)', () => {
    const config = parseReaderConfig(
      {
        READER_RESOURCES_DIR: '/secret-place',
        READER_RESOURCES_MODE: 'replace',
        READER_FONT_UI: 'Secret Sans',
        READER_FONT_READING: 'Secret Serif',
      },
      IDS,
    );
    const shown = JSON.stringify(publicConfig(config));
    for (const value of ['secret-place', 'replace', 'Secret Sans', 'Secret Serif']) {
      expect(shown).not.toContain(value);
    }
    expect(Object.keys(publicConfig(config))).not.toContain('resources');
    expect(Object.keys(publicConfig(config))).not.toContain('fontRoles');
  });
});

describe('parseReaderConfig defaults (ADR 0005)', () => {
  it('defaults to the library entry with the library on and ?src disabled', () => {
    expect(parseReaderConfig({}, IDS)).toEqual({
      entry: 'library',
      book: null,
      library: 'on',
      uiLang: 'auto',
      srcOrigins: [],
      fetchTimeoutSeconds: 15,
      srcMaxBytes: 5_242_880,
      sync: null,
      fonts: 'self',
      resources: { dir: null, mode: 'add' },
      fontRoles: { ui: null, reading: null },
      port: 8080,
      host: '0.0.0.0',
      warnings: [],
    });
  });

  it('trims values and treats empty strings as unset', () => {
    const config = parseReaderConfig(
      { READER_ENTRY: '  error ', READER_BOOK: '', READER_UI_LANG: ' he ' },
      IDS,
    );
    expect(config).toMatchObject({ entry: 'error', book: null, uiLang: 'he', library: 'on' });
  });

  it('accepts each entry mode with its rules', () => {
    expect(parseReaderConfig({ READER_ENTRY: 'error', READER_LIBRARY: 'off' }, IDS)).toMatchObject({
      entry: 'error',
      library: 'off',
    });
    expect(
      parseReaderConfig({ READER_ENTRY: 'default-book', READER_BOOK: 'samples/psalms-he' }, IDS),
    ).toMatchObject({ entry: 'default-book', book: 'samples/psalms-he', library: 'on' });
    expect(
      parseReaderConfig({ READER_ENTRY: 'single-book', READER_BOOK: 'samples/psalms-he' }, IDS),
    ).toMatchObject({ entry: 'single-book', book: 'samples/psalms-he', library: 'off' });
  });

  it('allows the library off with zero books in single-book mode', () => {
    expect(parseReaderConfig({ READER_ENTRY: 'error', READER_LIBRARY: 'off' }, [])).toMatchObject({
      library: 'off',
    });
  });

  it('parses and de-duplicates source origins', () => {
    const config = parseReaderConfig(
      { READER_SRC_ORIGINS: 'https://a.example, https://b.example:8443,,https://a.example' },
      IDS,
    );
    expect(config.srcOrigins).toEqual(['https://a.example', 'https://b.example:8443']);
  });

  it('accepts the documented number ranges (AC34)', () => {
    expect(
      parseReaderConfig(
        {
          READER_FETCH_TIMEOUT_SECONDS: '3',
          READER_SRC_MAX_BYTES: '1024',
          PORT: '0',
          HOST: '127.0.0.1',
        },
        IDS,
      ),
    ).toMatchObject({ fetchTimeoutSeconds: 3, srcMaxBytes: 1024, port: 0, host: '127.0.0.1' });
  });
});

describe('parseReaderConfig errors (AC30, AC41)', () => {
  it.each<[string, EnvSource, ReadonlyArray<string | RegExp>]>([
    [
      'unknown entry',
      { READER_ENTRY: 'x' },
      [/^READER_ENTRY "x" must be one of: library, error, default-book, single-book$/],
    ],
    [
      'unknown library value',
      { READER_LIBRARY: 'yes' },
      [/^READER_LIBRARY "yes" must be one of: on, off$/],
    ],
    ['unknown UI language', { READER_UI_LANG: 'fr' }, [/^READER_UI_LANG "fr"/]],
    [
      'default-book without book',
      { READER_ENTRY: 'default-book' },
      ['READER_BOOK is required when READER_ENTRY is default-book'],
    ],
    [
      'single-book without book',
      { READER_ENTRY: 'single-book' },
      ['READER_BOOK is required when READER_ENTRY is single-book'],
    ],
    [
      'unknown book',
      { READER_ENTRY: 'default-book', READER_BOOK: 'acme/x' },
      ['READER_BOOK "acme/x" is not a bundled book'],
    ],
    [
      'malformed book',
      { READER_ENTRY: 'single-book', READER_BOOK: 'Not An ID' },
      [/^READER_BOOK "Not An ID" is not a content ID/],
    ],
    [
      'stray book with library',
      { READER_BOOK: 'samples/psalms-he' },
      [/^READER_BOOK is set but READER_ENTRY is library/],
    ],
    [
      'stray book with error',
      { READER_ENTRY: 'error', READER_BOOK: 'samples/psalms-he' },
      [/^READER_BOOK is set but READER_ENTRY is error/],
    ],
    [
      'library entry with library off',
      { READER_LIBRARY: 'off' },
      [/^READER_LIBRARY is off but READER_ENTRY is library/],
    ],
    [
      'single-book with library on',
      { READER_ENTRY: 'single-book', READER_BOOK: 'samples/psalms-he', READER_LIBRARY: 'on' },
      ['READER_LIBRARY must be off when READER_ENTRY is single-book'],
    ],
    [
      'bad timeout',
      { READER_FETCH_TIMEOUT_SECONDS: '0' },
      [/^READER_FETCH_TIMEOUT_SECONDS "0" must be an integer from 1 to 120$/],
    ],
    [
      'non-integer timeout',
      { READER_FETCH_TIMEOUT_SECONDS: '1.5' },
      [/^READER_FETCH_TIMEOUT_SECONDS/],
    ],
    ['too big byte cap', { READER_SRC_MAX_BYTES: '52428801' }, [/^READER_SRC_MAX_BYTES/]],
    ['bad port', { PORT: 'http' }, [/^PORT "http" must be an integer/]],
  ])('%s', (_name, env, expected) => {
    const list = problems(env);
    expect(list).toHaveLength(expected.length);
    expected.forEach((item, i) => {
      if (typeof item === 'string') expect(list[i]).toBe(item);
      else expect(list[i]).toMatch(item);
    });
  });

  it('refuses the library on with zero bundled books (AC41)', () => {
    expect(problems({}, [])).toEqual([
      'READER_LIBRARY is on but no books are bundled (add content or set READER_LIBRARY=off)',
    ]);
    expect(problems({ READER_ENTRY: 'error' }, [])).toHaveLength(1);
  });

  it.each([
    ['https://a.example/', 'must be an exact origin'],
    ['https://a.example; script-src *', 'is not a URL'],
    ['https://*.example', 'must not contain a wildcard'],
    ['http://a.example', 'http: is allowed only for localhost'],
    ['https://user:pw@a.example', 'must not contain a user name or password'],
    ['javascript:alert(1)', 'must use https:'],
  ])('refuses the origin %j (C2)', (origin, message) => {
    const [problem] = problems({ READER_SRC_ORIGINS: `https://ok.example,${origin}` });
    expect(problem).toContain('READER_SRC_ORIGINS entry');
    expect(problem).toContain(message);
  });

  it('lists every problem at once', () => {
    expect(problems({ READER_ENTRY: 'x', READER_UI_LANG: 'fr', PORT: '-1' })).toHaveLength(3);
  });

  it('quotes only the offending value, truncated', () => {
    const [problem] = problems({ READER_ENTRY: 'x'.repeat(100), TOKEN_SECRET: 'secret-value' });
    expect(problem).toContain(`"${'x'.repeat(40)}…"`);
    expect(problem).not.toContain('secret-value');
  });
});

describe('control characters in echoed values (#44)', () => {
  // eslint-disable-next-line no-control-regex
  const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

  it.each([
    ['LF', '\n'],
    ['CR', '\r'],
    ['CRLF', '\r\n'],
    ['U+2028', '\u2028'],
    ['U+2029', '\u2029'],
    ['NUL', '\u0000'],
    ['U+001F', '\u001f'],
    ['DEL', '\u007f'],
    ['NEL', '\u0085'],
    ['U+009F', '\u009f'],
  ])('shows %s as ? and keeps one problem on one line', (_name, char) => {
    for (const env of [
      { READER_FETCH_TIMEOUT_SECONDS: `a${char}b` },
      { READER_SRC_ORIGINS: `ftp://x${char}y.example` },
    ]) {
      const list = problems(env);
      expect(list).toHaveLength(1);
      expect(list[0]).not.toMatch(CONTROLS);
      expect(list[0]).toContain('"');
      expect(list[0]).toContain('?');
    }
  });

  it('keeps an injected fake line inside the quoted value', () => {
    const list = problems({ READER_FETCH_TIMEOUT_SECONDS: '1\nConfig error: fake' });
    expect(list).toHaveLength(1);
    expect(list[0]).toContain('"1?Config error: fake"');
  });

  it('escapes before truncating', () => {
    const [problem] = problems({ READER_ENTRY: `${'x'.repeat(10)}\n${'y'.repeat(100)}` });
    expect(problem).toContain(`"${'x'.repeat(10)}?${'y'.repeat(29)}…"`);
  });
});

describe('loopback origins in production (security F9)', () => {
  it('warns but starts', () => {
    const config = parseReaderConfig(
      { NODE_ENV: 'production', READER_SRC_ORIGINS: 'http://localhost:3000,https://a.example' },
      IDS,
    );
    expect(config.warnings).toHaveLength(1);
    expect(config.warnings[0]).toContain('http://localhost:3000');
  });

  it('does not warn in development', () => {
    expect(
      parseReaderConfig({ READER_SRC_ORIGINS: 'http://localhost:3000' }, IDS).warnings,
    ).toEqual([]);
  });
});

describe('publicConfig and parsePublicConfig (C5)', () => {
  const config = parseReaderConfig(
    { READER_SRC_ORIGINS: 'https://a.example', PORT: '9000', HOST: '127.0.0.1' },
    IDS,
  );

  it('exposes only the public fields', () => {
    expect(Object.keys(publicConfig(config)).sort()).toEqual([
      'book',
      'entry',
      'fetchTimeoutSeconds',
      'library',
      'srcMaxBytes',
      'srcOrigins',
      'sync',
      'uiLang',
    ]);
  });

  it('round-trips through the client parser', () => {
    const value = JSON.parse(JSON.stringify(publicConfig(config))) as unknown;
    expect(parsePublicConfig(value)).toEqual({ ok: true, config: publicConfig(config) });
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['an extra field', { ...publicConfig(config), port: 1 }],
    ['an unknown entry', { ...publicConfig(config), entry: 'x' }],
    ['a bad origin', { ...publicConfig(config), srcOrigins: ['https://a.example/'] }],
    ['default-book without a book', { ...publicConfig(config), entry: 'default-book' }],
    [
      'single-book with the library on',
      { ...publicConfig(config), entry: 'single-book', book: 'a/b' },
    ],
    ['a malformed book', { ...publicConfig(config), entry: 'default-book', book: '../x' }],
  ])('rejects %s', (_name, value) => {
    expect(parsePublicConfig(value)).toEqual({ ok: false, reason: 'config' });
  });
});
