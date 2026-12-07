// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en.js';
import { he } from '../src/i18n/he.js';
import { type Subset, fontsManifestSchema, rangeEntries } from '../src/fonts/manifest.js';
import { cmapCodePoints, layoutFeatureTags, readWoff2 } from './helpers/woff2-cmap.js';

/**
 * Integrity, size budget, licences and mark coverage of the committed fonts
 * (#176, ADR 0034, security C9-C10). The budget is a constant here, never in
 * the manifest, so a pairing switch cannot raise it silently.
 */
const BUDGET_BYTES = 307_200;

const fontsDir = join(import.meta.dirname, '..', 'fonts');
const manifest = fontsManifestSchema.parse(
  JSON.parse(readFileSync(join(fontsDir, 'fonts.json'), 'utf8')),
);
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const range = (start: number, end: number) =>
  Array.from({ length: end - start + 1 }, (_, i) => start + i);
const hex = (code: number) => `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
const missing = (points: Set<number>, wanted: number[]) =>
  wanted.filter((code) => !points.has(code)).map(hex);

const NIQQUD = range(0x05b0, 0x05c7);
const CANTILLATION = range(0x0591, 0x05af);
const HEBREW_LETTERS = range(0x05d0, 0x05ea);
const LATIN_REQUIRED = [...range(0x20, 0x7e), 0xab, 0xbb, ...range(0x201c, 0x201e)];

const faces = manifest.families.flatMap((family) =>
  family.faces.map((face) => {
    const body = readFileSync(join(fontsDir, family.slug, face.file));
    const font = readWoff2(body);
    return { family, face, body, font, cmap: cmapCodePoints(font.table('cmap')!) };
  }),
);

function inRange(subset: Subset, code: number): boolean {
  return rangeEntries(manifest.subsets[subset]).some(
    ([start, end]) => code >= start && code <= end,
  );
}

describe('font files match the manifest (C9, C10)', () => {
  it('has every face of every family, weight and subset', () => {
    for (const family of manifest.families) {
      const keys = family.faces.map((face) => `${face.weight}-${face.subset}`).sort();
      const wanted = manifest.weights.flatMap((w) => [`${w}-hebrew`, `${w}-latin`]).sort();
      expect(keys, family.slug).toEqual(wanted);
    }
  });

  it.each(faces.map((entry) => [entry.face.file, entry] as const))(
    '%s has the committed SHA-256 and size',
    (_file, { face, body }) => {
      expect(sha256(body)).toBe(face.sha256);
      expect(body.byteLength).toBe(face.bytes);
    },
  );

  it('has no unlisted file in apps/reader/fonts', () => {
    const listed = new Set(['fonts.json', 'README.md']);
    for (const family of manifest.families) {
      listed.add(`${family.slug}/OFL.txt`);
      for (const face of family.faces) listed.add(`${family.slug}/${face.file}`);
    }
    const found = readdirSync(fontsDir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? readdirSync(join(fontsDir, entry.name)).map((name) => `${entry.name}/${name}`)
        : [entry.name],
    );
    expect(found.filter((name) => !listed.has(name))).toEqual([]);
  });

  it(`stays within the ${BUDGET_BYTES}-byte budget`, () => {
    const total = faces.reduce((sum, entry) => sum + entry.body.byteLength, 0);
    expect(total).toBeLessThanOrEqual(BUDGET_BYTES);
  });
});

describe('licences (OFL 1.1)', () => {
  it.each(manifest.families.map((family) => [family.slug, family] as const))(
    '%s ships its OFL.txt from the pinned source',
    (_slug, family) => {
      const text = readFileSync(join(fontsDir, family.slug, 'OFL.txt'));
      expect(text.toString('utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1');
      expect(sha256(text)).toBe(family.licence.sha256);
      expect(family.licence.sha256).toBe(family.source.licence.sha256);
      expect(family.licence.spdx).toBe('OFL-1.1');
      expect(text.toString('utf8')).toContain(family.licence.copyright);
    },
  );
});

describe('glyph coverage (cmap)', () => {
  it.each(faces.filter((e) => e.face.subset === 'hebrew').map((e) => [e.face.file, e] as const))(
    '%s covers Hebrew letters, niqqud and its claimed cantillation, with mark positioning',
    (_file, { family, font, cmap }) => {
      expect(missing(cmap, HEBREW_LETTERS)).toEqual([]);
      expect(missing(cmap, NIQQUD)).toEqual([]);
      expect(family.coverage.niqqud).toBe(true);
      expect(missing(cmap, CANTILLATION).length === 0).toBe(family.coverage.cantillation);
      const features = layoutFeatureTags(font.table('GPOS')!);
      // `mark` places niqqud and cantillation on letters. The sources' `mkmk`
      // only stacks marks on Latin combining marks (U+0300-030C, U+0326-0328),
      // which neither subset contains, so the subsetter rightly drops it.
      expect(features.has('mark')).toBe(true);
    },
  );

  it.each(faces.filter((e) => e.face.subset === 'latin').map((e) => [e.face.file, e] as const))(
    '%s covers printable ASCII and the quotes',
    (_file, { cmap }) => {
      expect(missing(cmap, LATIN_REQUIRED)).toEqual([]);
    },
  );

  it.each(faces.map((e) => [e.face.file, e] as const))(
    '%s maps only code points inside its unicode-range',
    (_file, { face, cmap }) => {
      expect([...cmap].filter((code) => !inRange(face.subset, code)).map(hex)).toEqual([]);
    },
  );

  it('covers every non-ASCII character of the en and he interface strings in the ui family', () => {
    const ui = faces.filter((e) => e.family.family === manifest.roles.ui);
    const covered = new Set(ui.flatMap((e) => [...e.cmap]));
    const used = new Set<number>();
    for (const text of [...Object.values(en), ...Object.values(he)]) {
      for (const char of String(text)) {
        const code = char.codePointAt(0)!;
        if (code > 0x7e) used.add(code);
      }
    }
    expect(missing(covered, [...used])).toEqual([]);
  });
});

describe('WOFF2 test reader is bounds-checked', () => {
  const sample = faces[0]!.body;

  it('refuses a file that is not WOFF2', () => {
    expect(() =>
      readWoff2(Buffer.from('not a font at all, just some text here....................')),
    ).toThrow();
  });

  it('refuses a truncated file', () => {
    expect(() => readWoff2(sample.subarray(0, 60))).toThrow();
  });

  it('refuses a file whose length field lies', () => {
    const copy = Buffer.from(sample);
    copy.writeUInt32BE(copy.length + 10, 8);
    expect(() => readWoff2(copy)).toThrow();
  });

  it('refuses a cmap whose subtable offset is out of range', () => {
    const cmap = Buffer.alloc(12);
    cmap.writeUInt16BE(1, 2);
    cmap.writeUInt16BE(3, 4);
    cmap.writeUInt16BE(1, 6);
    cmap.writeUInt32BE(10_000, 8);
    expect(() => cmapCodePoints(cmap)).toThrow(RangeError);
  });
});
