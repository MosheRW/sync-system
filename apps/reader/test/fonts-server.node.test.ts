// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildFontAssets } from '../plugins/fonts.js';
import {
  type FaceInput,
  FontDataError,
  GOOGLE_STYLE_SOURCE,
  escapeAttribute,
  fontLinksHtml,
  fontStylesheetFile,
  googleStylesheetUrl,
  prepareFonts,
  renderFontCss,
  validateFace,
  validateLicence,
  validateRoles,
} from '../server/fonts.js';
import { contentSecurityPolicy } from '../server/headers.js';
import type { FontIndex } from '../src/fonts/manifest.js';
import { FONTS_DIR } from './helpers/server.js';

const { index, assets } = buildFontAssets(FONTS_DIR);
const HASH = '0123456789abcdef';
const FACE: FaceInput = {
  family: 'Noto Sans Hebrew',
  slug: 'noto-sans-hebrew',
  weight: 400,
  style: 'normal',
  subset: 'hebrew',
  unicodeRange: 'U+0591-05C7, U+05D0-05EA',
  hash: HASH,
  path: `/assets/fonts/noto-sans-hebrew-400-hebrew-${HASH}.woff2`,
};
const LICENCE = {
  family: 'Noto Sans Hebrew',
  spdx: 'OFL-1.1',
  copyright: 'Copyright 2022 The Noto Project Authors (https://github.com/notofonts/hebrew)',
  path: '/fonts/noto-sans-hebrew/OFL.txt',
};
const ROLES = { ui: 'Noto Sans Hebrew', reading: 'Noto Serif Hebrew' };

/** The CSP of every release before #176, for the same inputs (literal, security C8). */
const TODAY =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'";
const TODAY_WITH_SOURCES =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self' https://a.example wss://sync.example; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'";

describe('validateFace: the one gate for every face (C1, C3)', () => {
  it('accepts a valid face and returns only the rendered fields', () => {
    expect(validateFace(FACE)).toEqual({
      family: 'Noto Sans Hebrew',
      weight: 400,
      style: 'normal',
      unicodeRange: 'U+0591-05C7, U+05D0-05EA',
      path: FACE.path,
    });
  });

  it.each([
    ['a quote', "Noto'Sans"],
    ['a double quote', 'Noto"Sans'],
    ['a brace', 'Noto}Sans'],
    ['a semicolon', 'Noto;Sans'],
    ['a newline', 'Noto\nSans'],
    ['a backslash', 'Noto\\Sans'],
    ['a comment end', 'Noto*/Sans'],
    ['an angle bracket', 'Noto<Sans'],
    ['url(', 'url(x)'],
    ['a leading space', ' Noto'],
    ['65 characters', `N${'o'.repeat(64)}`],
    ['nothing', ''],
  ])('refuses a family with %s', (_name, family) => {
    expect(() => validateFace({ ...FACE, family })).toThrow(FontDataError);
  });

  it.each([0, 1001, 400.5, -400, Number.NaN])('refuses weight %s', (weight) => {
    expect(() => validateFace({ ...FACE, weight })).toThrow(FontDataError);
  });

  it.each(['italic', 'oblique', 'normal;', ''])('refuses style %j', (style) => {
    expect(() => validateFace({ ...FACE, style })).toThrow(FontDataError);
  });

  it.each([
    ['a wildcard', 'U+05??'],
    ['lower-case hex', 'U+05d0'],
    ['a missing U+', '05D0'],
    ['a reversed range', 'U+05EA-05D0'],
    ['a range past U+10FFFF', 'U+110000'],
    ['a semicolon', 'U+05D0; } body { color: red'],
    ['a brace', 'U+05D0}'],
    ['a newline', 'U+05D0,\nU+05D1'],
    ['no space after the comma', 'U+05D0,U+05D1'],
    [
      '65 entries',
      Array.from({ length: 65 }, (_, i) => `U+${(0x100 + i).toString(16).toUpperCase()}`).join(
        ', ',
      ),
    ],
  ])('refuses a unicode-range with %s', (_name, unicodeRange) => {
    expect(() => validateFace({ ...FACE, unicodeRange })).toThrow(FontDataError);
  });

  it.each([
    ['an absolute URL', 'https://evil.example/x.woff2'],
    ['a protocol-relative URL', '//evil.example/x.woff2'],
    ['a url( break-out', `/assets/fonts/x") ; } body { color: red } x{ ("`],
    ['another slug', `/assets/fonts/evil-400-hebrew-${HASH}.woff2`],
    ['another weight', `/assets/fonts/noto-sans-hebrew-700-hebrew-${HASH}.woff2`],
    ['a traversal', `/assets/fonts/../../etc/passwd`],
    ['a data: URL', 'data:font/woff2;base64,AAAA'],
  ])('refuses a claimed path that is %s', (_name, path) => {
    expect(() => validateFace({ ...FACE, path })).toThrow(FontDataError);
  });

  it.each([
    ['slug', { slug: '../x' }],
    ['subset', { subset: 'greek' }],
    ['hash', { hash: 'XYZ' }],
  ])('refuses a bad %s part', (_name, change) => {
    expect(() => validateFace({ ...FACE, ...change })).toThrow(FontDataError);
  });
});

describe('licences and roles (C2, C4)', () => {
  it('accepts the bundled licence entries', () => {
    for (const licence of index.licences) expect(validateLicence(licence)).toEqual(licence);
  });

  it.each([
    ['a comment end in the copyright', { copyright: 'Copyright */ body{}' }],
    ['a comment start in the copyright', { copyright: 'Copyright /* x' }],
    ['a backslash in the copyright', { copyright: 'Copyright \\2a/' }],
    ['a newline in the copyright', { copyright: 'Copyright\nx' }],
    ['a brace in the copyright', { copyright: 'Copyright {}' }],
    ['a quote in the copyright', { copyright: 'Copyright "x"' }],
    ['a bad SPDX id', { spdx: 'OFL 1.1' }],
    ['a licence path elsewhere', { path: '/etc/passwd' }],
    ['a licence path with traversal', { path: '/fonts/../OFL.txt' }],
    ['a bad family', { family: 'x;y' }],
  ])('refuses %s', (_name, change) => {
    expect(() => validateLicence({ ...LICENCE, ...change })).toThrow(FontDataError);
  });

  it('refuses a role naming no known family', () => {
    expect(validateRoles(ROLES, [ROLES.ui, ROLES.reading])).toEqual(ROLES);
    expect(() => validateRoles({ ...ROLES, ui: 'Arial' }, [ROLES.ui, ROLES.reading])).toThrow(
      FontDataError,
    );
    expect(() =>
      validateRoles({ ...ROLES, reading: "x'; } body {" }, [ROLES.ui, "x'; } body {"]),
    ).toThrow(FontDataError);
  });
});

describe('renderFontCss (ADR 0034)', () => {
  const css = renderFontCss({
    faces: [validateFace(FACE)],
    roles: ROLES,
    licences: [LICENCE],
  });

  it('declares swap, one same-origin url() and the range for every face; no local()', () => {
    expect(css).toContain(
      `@font-face { font-family: "Noto Sans Hebrew"; font-style: normal; font-weight: 400; font-display: swap; src: url("${FACE.path}") format("woff2"); unicode-range: U+0591-05C7, U+05D0-05EA; }`,
    );
    expect(css).not.toContain('local(');
    expect(css).not.toMatch(/url\("?(https?:)?\/\//);
  });

  it('sets the role variables over the fallback stack', () => {
    expect(css).toContain(
      ':root { --font-ui: "Noto Sans Hebrew", var(--font-fallback); --font-reading: "Noto Serif Hebrew", var(--font-fallback); }',
    );
  });

  it('names the licence in a comment that the data cannot close', () => {
    expect(css.startsWith('/*\n * Web fonts of the reader (ADR 0034).\n')).toBe(true);
    expect(css).toContain(`OFL-1.1: /fonts/noto-sans-hebrew/OFL.txt`);
    expect(css.match(/\*\//g)).toHaveLength(1);
  });

  it('re-validates what it is given (a caller cannot skip the gate)', () => {
    const bad = { ...validateFace(FACE), family: 'x"; } body { color: red' };
    expect(() => renderFontCss({ faces: [bad], roles: null, licences: [] })).toThrow(FontDataError);
    expect(() =>
      renderFontCss({ faces: [], roles: { ui: "x'", reading: 'y' }, licences: [] }),
    ).toThrow(FontDataError);
    expect(() =>
      renderFontCss({
        faces: [],
        roles: null,
        licences: [{ ...LICENCE, copyright: 'a */ body{}' }],
      }),
    ).toThrow(FontDataError);
  });

  it('accepts an appended face list (open list for #177)', () => {
    const extra: FaceInput = {
      ...FACE,
      family: 'Mounted Font',
      slug: 'mounted-font',
      path: `/assets/fonts/mounted-font-400-hebrew-${HASH}.woff2`,
    };
    const out = renderFontCss({
      faces: [validateFace(FACE), validateFace(extra)],
      roles: null,
      licences: [],
    });
    expect(out.match(/@font-face/g)).toHaveLength(2);
  });
});

describe('googleStylesheetUrl and fontLinksHtml (C5)', () => {
  it('builds the URL from the constant base and validated families', () => {
    const url = googleStylesheetUrl(index.google);
    expect(url).toBe(
      'https://fonts.googleapis.com/css2?family=Noto+Sans+Hebrew:wght@400;700&family=Noto+Serif+Hebrew:wght@400;700&display=swap',
    );
    expect(new URL(url).origin).toBe('https://fonts.googleapis.com');
    // The link and the CSP source can't drift apart (#180, R9).
    expect(`${new URL(url).origin}${new URL(url).pathname}`).toBe(GOOGLE_STYLE_SOURCE);
    expect(GOOGLE_STYLE_SOURCE).toBe('https://fonts.googleapis.com/css2');
  });

  it.each(["Noto'", 'Noto"', 'Noto>', 'Noto\nSans', 'Noto&x=1', 'Noto#x', 'a/b'])(
    'refuses the family %j before rendering',
    (family) => {
      expect(() => googleStylesheetUrl([{ family, weights: [400] }])).toThrow(FontDataError);
    },
  );

  it('refuses bad weights and an empty list', () => {
    expect(() => googleStylesheetUrl([{ family: 'Noto', weights: [0] }])).toThrow(FontDataError);
    expect(() => googleStylesheetUrl([{ family: 'Noto', weights: [] }])).toThrow(FontDataError);
    expect(() => googleStylesheetUrl([])).toThrow(FontDataError);
  });

  const cssPath = `/assets/fonts/fonts-${HASH}.css`;
  const googleUrl = googleStylesheetUrl(index.google);

  it('links only the served stylesheet in self mode', () => {
    expect(fontLinksHtml('self', cssPath, null)).toBe(`<link rel="stylesheet" href="${cssPath}">`);
  });

  it('links preconnect, Google (no referrer) and then the served stylesheet in google mode', () => {
    expect(
      fontLinksHtml('google', cssPath, googleUrl)
        .split('\n')
        .map((l) => l.trim()),
    ).toEqual([
      '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
      `<link rel="stylesheet" href="${escapeAttribute(googleUrl)}" referrerpolicy="no-referrer">`,
      `<link rel="stylesheet" href="${cssPath}">`,
    ]);
    expect(escapeAttribute(googleUrl)).toContain('&amp;family=');
  });

  it('links nothing in system mode', () => {
    expect(fontLinksHtml('system', null, null)).toBe('');
  });

  it.each([
    '/assets/fonts/fonts-x.css',
    '/assets/fonts/fonts-0123456789abcdef.css"><script>',
    'https://evil.example/fonts-0123456789abcdef.css',
  ])('refuses the stylesheet path %j', (path) => {
    expect(() => fontLinksHtml('self', path, null)).toThrow(FontDataError);
  });

  it.each([
    'https://evil.example/css2?family=x',
    'https://fonts.googleapis.com.evil.example/css2?family=x',
    'https://fonts.googleapis.com/css?family=x',
    'javascript:alert(1)',
  ])('refuses the Google URL %j', (url) => {
    expect(() => fontLinksHtml('google', cssPath, url)).toThrow(FontDataError);
  });

  it('escapes & < > " and quote in attribute values', () => {
    expect(escapeAttribute(`a&b<c>d"e'f`)).toBe('a&amp;b&lt;c&gt;d&quot;e&#39;f');
  });

  it('refuses an unknown mode', () => {
    expect(() => fontLinksHtml('other' as 'self', cssPath, null)).toThrow(FontDataError);
  });
});

describe('prepareFonts per mode', () => {
  it('self: faces and roles in a hashed same-origin stylesheet', () => {
    const fonts = prepareFonts('self', index, assets);
    expect(fonts.stylesheet?.path).toMatch(/^\/assets\/fonts\/fonts-[0-9a-f]{16}\.css$/);
    const css = fonts.stylesheet!.file.body.toString('utf8');
    expect(css.match(/@font-face/g)).toHaveLength(8);
    expect(css.match(/font-display: swap/g)).toHaveLength(8);
    expect(css.match(/unicode-range: U\+/g)).toHaveLength(8);
    expect(css).toContain('--font-ui: "Noto Sans Hebrew"');
    expect(css).not.toMatch(/googleapis|gstatic/);
    expect(fonts.links).toBe(`<link rel="stylesheet" href="${fonts.stylesheet!.path}">`);
    expect(fonts.stylesheet!.file.contentType).toBe('text/css; charset=utf-8');
    expect(fonts.stylesheet!.file.cacheControl).toBe('public, max-age=31536000, immutable');
  });

  it('google: roles only (no bundled face competes with Google)', () => {
    const fonts = prepareFonts('google', index, assets);
    const css = fonts.stylesheet!.file.body.toString('utf8');
    expect(css).not.toContain('@font-face');
    expect(css).toContain('--font-reading: "Noto Serif Hebrew"');
    expect(fonts.links).toContain('https://fonts.googleapis.com/css2?');
    expect(fonts.links).toContain(fonts.stylesheet!.path);
  });

  it('system: no links and no stylesheet', () => {
    expect(prepareFonts('system', index, assets)).toEqual({
      links: '',
      stylesheet: null,
      replaced: [],
    });
  });

  it('refuses a face whose file is not served', () => {
    expect(() => prepareFonts('self', index, new Map())).toThrow(FontDataError);
  });

  it('refuses roles naming an unknown family', () => {
    const broken: FontIndex = { ...index, roles: { ...index.roles, ui: 'Arial' } };
    expect(() => prepareFonts('self', broken, assets)).toThrow(FontDataError);
    expect(() => prepareFonts('google', broken, assets)).toThrow(FontDataError);
  });

  it('validates appended faces too (#177)', () => {
    expect(() => prepareFonts('self', index, assets, [{ ...FACE, family: 'x"}' }])).toThrow(
      FontDataError,
    );
  });

  it('hashes the stylesheet by content', () => {
    expect(fontStylesheetFile('a').path).not.toBe(fontStylesheetFile('b').path);
    expect(fontStylesheetFile('a').path).toBe(fontStylesheetFile('a').path);
  });
});

describe('CSP per font mode (ADR 0034, security C8)', () => {
  const sources = { srcOrigins: ['https://a.example'], syncUrl: 'wss://sync.example/ws' };

  it('self and system are byte-identical to the CSP before #176', () => {
    expect(contentSecurityPolicy({ srcOrigins: [] })).toBe(TODAY);
    expect(contentSecurityPolicy({ srcOrigins: [], fonts: 'self' })).toBe(TODAY);
    expect(contentSecurityPolicy({ srcOrigins: [], fonts: 'system' })).toBe(TODAY);
    expect(contentSecurityPolicy({ ...sources, fonts: 'self' })).toBe(TODAY_WITH_SOURCES);
    expect(contentSecurityPolicy({ ...sources, fonts: 'system' })).toBe(TODAY_WITH_SOURCES);
  });

  it('google changes only style-src and font-src, by exactly the two Google sources', () => {
    const self = contentSecurityPolicy({ ...sources, fonts: 'self' }).split('; ');
    const google = contentSecurityPolicy({ ...sources, fonts: 'google' }).split('; ');
    expect(google).toHaveLength(self.length);
    const changed = google.filter((directive, i) => directive !== self[i]);
    expect(changed).toEqual([
      "style-src 'self' https://fonts.googleapis.com/css2",
      "font-src 'self' https://fonts.gstatic.com",
    ]);
    for (const name of ['default-src', 'script-src', 'img-src', 'connect-src']) {
      expect(google.find((d) => d.startsWith(`${name} `))).toBe(
        self.find((d) => d.startsWith(`${name} `)),
      );
    }
  });

  it.each(['self', 'google', 'system'] as const)(
    '%s keeps Trusted Types enforced with no policy',
    (fonts) => {
      expect(contentSecurityPolicy({ srcOrigins: [], fonts })).toMatch(
        /; require-trusted-types-for 'script'; trusted-types 'none'$/,
      );
    },
  );

  it('throws on an unknown mode (no env string reaches the CSP)', () => {
    expect(() =>
      contentSecurityPolicy({ srcOrigins: [], fonts: 'https://evil.example' as 'self' }),
    ).toThrow();
  });
});
