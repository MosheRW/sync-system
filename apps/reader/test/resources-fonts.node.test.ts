// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildFontAssets } from '../plugins/fonts.js';
import {
  type FaceInput,
  FontDataError,
  MOUNTED_FACE_PATH_PATTERN,
  MOUNTED_LICENCE_LINE,
  knownFamilies,
  mountedFaceUrlPath,
  prepareFonts,
  validateFace,
} from '../server/fonts.js';
import { hash32 } from '../server/resources/books.js';
import {
  MOUNTED_UNICODE_RANGE,
  looksLikeWoff2,
  parseFontFileName,
  validateFonts,
} from '../server/resources/fonts.js';
import { woff2Like } from './helpers/resources-fixture.js';
import { FONTS_DIR } from './helpers/server.js';

const { index, assets } = buildFontAssets(FONTS_DIR);

describe('parseFontFileName (Gate 2 Q4, ADR 0035 R6, R9)', () => {
  it.each([
    ['My_Serif-700.woff2', { family: 'My Serif', weight: 700 }],
    ['My Serif-100.woff2', { family: 'My Serif', weight: 100 }],
    ['Inter.woff2', { family: 'Inter', weight: 400 }],
    ['Noto_Serif_Hebrew-900.woff2', { family: 'Noto Serif Hebrew', weight: 900 }],
    ['A1_B2.woff2', { family: 'A1 B2', weight: 400 }],
  ])('reads %s', (name, expected) => {
    expect(parseFontFileName(name)).toEqual(expected);
  });

  it.each([
    '-700.woff2',
    '_Serif.woff2',
    'My__Serif.woff2',
    'My_.woff2',
    'Serif-750.woff2',
    'Serif-1000.woff2',
    'Serif-050.woff2',
    'Serif-0.woff2',
    'Serif-bold.woff2',
    'My-Serif-700.woff2',
    'Serif.woff',
    'Serif.WOFF2',
    "Evil'.woff2",
    'Evil".woff2',
    'Evil}.woff2',
    'Evil;.woff2',
    'Evil*/.woff2',
    'Evil<.woff2',
    'Evil\n.woff2',
    'url(x).woff2',
    'Evil\\.woff2',
    'É.woff2',
    `${'a'.repeat(65)}.woff2`,
  ])('refuses %j', (name) => {
    expect(parseFontFileName(name)).toBeNull();
  });

  it('allows a 64-character family', () => {
    expect(parseFontFileName(`${'a'.repeat(64)}.woff2`)?.family).toHaveLength(64);
  });
});

describe('looksLikeWoff2 (R7)', () => {
  it('accepts the signature with a matching length and 1-64 tables', () => {
    expect(looksLikeWoff2(woff2Like())).toBe(true);
    expect(looksLikeWoff2(woff2Like(4096))).toBe(true);
  });

  it('accepts the committed bundled fonts', () => {
    for (const [path, asset] of assets) {
      if (path.endsWith('.woff2')) expect(looksLikeWoff2(asset.body), path).toBe(true);
    }
  });

  it('refuses a wrong signature, length, table count or a short file', () => {
    const wrongMagic = woff2Like();
    wrongMagic.write('wOFF', 0, 'latin1');
    const wrongLength = woff2Like();
    wrongLength.writeUInt32BE(65, 8);
    const noTables = woff2Like();
    noTables.writeUInt16BE(0, 12);
    const manyTables = woff2Like();
    manyTables.writeUInt16BE(65, 12);
    for (const bytes of [wrongMagic, wrongLength, noTables, manyTables, woff2Like(47)]) {
      expect(looksLikeWoff2(bytes)).toBe(false);
    }
    expect(looksLikeWoff2(Buffer.from('<svg/>'))).toBe(false);
  });
});

describe('validateFonts', () => {
  it('builds faces with server-built paths, never the file name', () => {
    const bytes = woff2Like();
    const { fonts, rejected } = validateFonts([{ rel: 'fonts/My_Serif-700.woff2', bytes }]);
    expect(rejected).toEqual([]);
    expect(fonts[0]).toMatchObject({
      family: 'My Serif',
      weight: 700,
      path: `/assets/fonts/mounted-700-${hash32(bytes)}.woff2`,
    });
    expect(fonts[0]!.path).toMatch(MOUNTED_FACE_PATH_PATTERN);
    expect(fonts[0]!.path).not.toMatch(/serif/i);
    expect(fonts[0]!.face).toEqual({
      family: 'My Serif',
      slug: '',
      weight: 700,
      style: 'normal',
      subset: '',
      unicodeRange: MOUNTED_UNICODE_RANGE,
      hash: hash32(bytes),
      path: fonts[0]!.path,
      mounted: true,
    });
    expect(validateFace(fonts[0]!.face).path).toBe(fonts[0]!.path);
  });

  it('rejects names, non-WOFF2 bytes and duplicates; the first in path order wins', () => {
    const other = woff2Like(80);
    const { fonts, rejected } = validateFonts([
      { rel: 'fonts/A.woff2', bytes: woff2Like() },
      { rel: 'fonts/A-400.woff2', bytes: other },
      { rel: 'fonts/B.woff2', bytes: Buffer.from('not a font') },
      { rel: 'fonts/C.woff2', bytes: woff2Like() },
      { rel: 'fonts/D__x.woff2', bytes: woff2Like() },
    ]);
    expect(fonts.map((f) => f.rel)).toEqual(['fonts/A.woff2']);
    expect(rejected).toEqual([
      { rel: 'fonts/A-400.woff2', reason: 'duplicate font A 400' },
      { rel: 'fonts/B.woff2', reason: 'not a WOFF2 file' },
      // Same bytes and weight as A.woff2: the same served path.
      { rel: 'fonts/C.woff2', reason: 'same content hash as another file' },
      { rel: 'fonts/D__x.woff2', reason: 'name not allowed' },
    ]);
  });
});

const mountedFace = (
  family: string,
  weight = 400,
  size = 64,
): { face: FaceInput; served: string } => {
  const bytes = woff2Like(size);
  const hash = hash32(bytes);
  const path = mountedFaceUrlPath(weight, hash);
  return {
    face: {
      family,
      slug: '',
      weight,
      style: 'normal',
      subset: '',
      unicodeRange: MOUNTED_UNICODE_RANGE,
      hash,
      path,
      mounted: true,
    },
    served: path,
  };
};

const servedWith = (...paths: string[]) => ({
  has: (path: string) => assets.has(path) || paths.includes(path),
});

describe('validateFace for mounted faces (C1, C3)', () => {
  const { face } = mountedFace('My Serif', 700);

  it.each([
    ['a slug', { slug: 'x' }],
    ['a subset', { subset: 'latin' }],
    ['a weight off the hundreds', { weight: 750 }],
    ['a 16-hex hash', { hash: '0123456789abcdef' }],
    ['a different path', { path: '/assets/fonts/mounted-700-x.woff2' }],
    ['a family with a quote', { family: 'x"' }],
  ])('refuses %s', (_name, change) => {
    expect(() => validateFace({ ...face, ...change })).toThrow(FontDataError);
  });

  it('refuses a mounted path that is not built from weight and hash', () => {
    expect(() => mountedFaceUrlPath(750, 'a'.repeat(32))).toThrow(FontDataError);
    expect(() => mountedFaceUrlPath(700, '../../x')).toThrow(FontDataError);
  });
});

describe('prepareFonts with mounted faces (ADR 0035 D1, R10, S7)', () => {
  const serif = mountedFace('My Serif', 700, 72);

  it('self: declares the mounted face, adds the constant licence line, applies roles', () => {
    const fonts = prepareFonts('self', index, servedWith(serif.served), [serif.face], {
      ui: null,
      reading: 'My Serif',
    });
    const css = fonts.stylesheet!.file.body.toString('utf8');
    expect(css.match(/@font-face/g)).toHaveLength(9);
    expect(css).toContain(
      `@font-face { font-family: "My Serif"; font-style: normal; font-weight: 700; font-display: swap; src: url("${serif.served}") format("woff2"); unicode-range: U+0-10FFFF; }`,
    );
    expect(css).toContain(` * ${MOUNTED_LICENCE_LINE}`);
    expect(css).toContain(
      ':root { --font-ui: "Noto Sans Hebrew", var(--font-fallback); --font-reading: "My Serif", var(--font-fallback); }',
    );
    expect(fonts.replaced).toEqual([]);
  });

  it('self: no licence line without mounted faces', () => {
    const css = prepareFonts('self', index, assets).stylesheet!.file.body.toString('utf8');
    expect(css).not.toContain('Operator-provided');
  });

  it('self: a mounted family with a bundled name replaces all its bundled faces', () => {
    const sans = mountedFace('Noto Sans Hebrew', 400, 88);
    const fonts = prepareFonts('self', index, servedWith(sans.served), [sans.face]);
    const css = fonts.stylesheet!.file.body.toString('utf8');
    const sansRules = css
      .split('\n')
      .filter((line) => line.includes('"Noto Sans Hebrew"; font-style'));
    expect(sansRules).toHaveLength(1);
    expect(sansRules[0]).toContain(sans.served);
    expect(css).toContain('"Noto Serif Hebrew"; font-style');
    expect(fonts.replaced).toEqual(['Noto Sans Hebrew']);
  });

  it('google: mounted faces in the self stylesheet; mounted names never reach the Google URL', () => {
    const fonts = prepareFonts('google', index, servedWith(serif.served), [serif.face], {
      ui: 'My Serif',
      reading: null,
    });
    expect(fonts.links).toContain('family=Noto+Sans+Hebrew');
    expect(fonts.links).not.toMatch(/My\+Serif|My Serif|My%20Serif/);
    const css = fonts.stylesheet!.file.body.toString('utf8');
    expect(css.match(/@font-face/g)).toHaveLength(1);
    expect(css).toContain('--font-ui: "My Serif"');
  });

  it('google: a replaced bundled family is dropped from the Google URL', () => {
    const sans = mountedFace('Noto Sans Hebrew', 400, 88);
    const fonts = prepareFonts('google', index, servedWith(sans.served), [sans.face]);
    expect(fonts.links).not.toContain('Noto+Sans+Hebrew');
    expect(fonts.links).toContain('family=Noto+Serif+Hebrew');
    expect(fonts.replaced).toEqual(['Noto Sans Hebrew']);
  });

  it('google: every bundled family replaced links only the self stylesheet', () => {
    const sans = mountedFace('Noto Sans Hebrew', 400, 88);
    const serifSame = mountedFace('Noto Serif Hebrew', 400, 96);
    const fonts = prepareFonts('google', index, servedWith(sans.served, serifSame.served), [
      sans.face,
      serifSame.face,
    ]);
    expect(fonts.links).not.toMatch(/googleapis|gstatic/);
    expect(fonts.links).toBe(`<link rel="stylesheet" href="${fonts.stylesheet!.path}">`);
  });

  it('system: mounted faces are ignored', () => {
    expect(prepareFonts('system', index, servedWith(serif.served), [serif.face])).toEqual({
      links: '',
      stylesheet: null,
      replaced: [],
    });
  });

  it('refuses a mounted face that is not served, or a role naming no known family', () => {
    expect(() => prepareFonts('self', index, assets, [serif.face])).toThrow(FontDataError);
    expect(() =>
      prepareFonts('self', index, assets, [], { ui: 'My Serif', reading: null }),
    ).toThrow(FontDataError);
  });

  it('knows the families a role may name per mode', () => {
    expect(knownFamilies('self', index, [serif.face])).toEqual([
      'My Serif',
      'Noto Sans Hebrew',
      'Noto Serif Hebrew',
    ]);
    expect(knownFamilies('google', index, [serif.face])).toEqual([
      'My Serif',
      'Noto Sans Hebrew',
      'Noto Serif Hebrew',
    ]);
    expect(knownFamilies('system', index, [serif.face])).toEqual([]);
  });
});
