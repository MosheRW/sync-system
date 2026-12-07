// @vitest-environment node
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FontBuildError, buildFontAssets } from '../plugins/fonts.js';
import { FACE_PATH_PATTERN, type FontsManifest } from '../src/fonts/manifest.js';
import { FONTS_DIR } from './helpers/server.js';

const temps: string[] = [];

/** A copy of apps/reader/fonts whose manifest `edit` may change. */
function fontsCopy(edit?: (manifest: FontsManifest) => void): string {
  const dir = mkdtempSync(join(tmpdir(), 'reader-fonts-'));
  temps.push(dir);
  cpSync(FONTS_DIR, dir, { recursive: true });
  if (edit) {
    const manifest = JSON.parse(readFileSync(join(dir, 'fonts.json'), 'utf8')) as FontsManifest;
    edit(manifest);
    writeFileSync(join(dir, 'fonts.json'), JSON.stringify(manifest));
  }
  return dir;
}

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('buildFontAssets (#176, security C7)', () => {
  it('builds the index and the files to emit from the committed fonts', () => {
    const { index, assets } = buildFontAssets(FONTS_DIR);
    expect(index.roles).toEqual({ ui: 'Noto Sans Hebrew', reading: 'Noto Serif Hebrew' });
    expect(index.faces).toHaveLength(8);
    for (const face of index.faces) {
      expect(face.path).toMatch(FACE_PATH_PATTERN);
      expect(face.path).toBe(
        `/assets/fonts/${face.slug}-${face.weight}-${face.subset}-${face.hash}.woff2`,
      );
      expect(assets.get(face.path)?.contentType).toBe('font/woff2');
    }
    expect(index.google).toEqual([
      { family: 'Noto Sans Hebrew', weights: [400, 700] },
      { family: 'Noto Serif Hebrew', weights: [400, 700] },
    ]);
    expect(index.licences.map((l) => l.path)).toEqual([
      '/fonts/noto-serif-hebrew/OFL.txt',
      '/fonts/noto-sans-hebrew/OFL.txt',
    ]);
    expect(assets.get('/fonts/noto-sans-hebrew/OFL.txt')?.contentType).toBe(
      'text/plain; charset=utf-8',
    );
    expect([...assets.keys()].every((p) => /^\/(assets\/fonts|fonts)\//.test(p))).toBe(true);
  });

  it.each([
    ['a slug with ../', (m: FontsManifest) => void (m.families[0]!.slug = '../content')],
    ['a slug with a slash', (m: FontsManifest) => void (m.families[0]!.slug = 'a/b')],
    ['a file with ../', (m: FontsManifest) => void (m.families[0]!.faces[0]!.file = '../x.woff2')],
    [
      'a file that is not woff2',
      (m: FontsManifest) => void (m.families[0]!.faces[0]!.file = 'fonts.json'),
    ],
    [
      'an absolute file',
      (m: FontsManifest) => void (m.families[0]!.faces[0]!.file = '/etc/passwd'),
    ],
    [
      'an unknown subset',
      (m: FontsManifest) => void ((m.families[0]!.faces[0] as { subset: string }).subset = 'greek'),
    ],
    [
      'an unknown key',
      (m: FontsManifest) => void ((m as unknown as Record<string, unknown>)['extra'] = 1),
    ],
    ['a family with a quote', (m: FontsManifest) => void (m.families[0]!.family = "Noto'")],
    ['a role naming no family', (m: FontsManifest) => void (m.roles.ui = 'Arial')],
    [
      'a copyright with */',
      (m: FontsManifest) => void (m.families[0]!.licence.copyright = 'x */ body{}'),
    ],
    ['a wildcard range', (m: FontsManifest) => void (m.subsets.latin = 'U+00??')],
  ])('refuses %s', (_name, edit) => {
    expect(() => buildFontAssets(fontsCopy(edit))).toThrow(FontBuildError);
  });

  it('refuses a font whose SHA-256 differs from the manifest', () => {
    const dir = fontsCopy((m) => {
      m.families[0]!.faces[0]!.sha256 = '0'.repeat(64);
    });
    expect(() => buildFontAssets(dir)).toThrow(/SHA-256/);
  });

  it('refuses a font whose size differs from the manifest', () => {
    const dir = fontsCopy((m) => {
      m.families[0]!.faces[0]!.bytes += 1;
    });
    expect(() => buildFontAssets(dir)).toThrow(/size/);
  });

  it('refuses a missing licence file', () => {
    const dir = fontsCopy();
    rmSync(join(dir, 'noto-sans-hebrew', 'OFL.txt'));
    expect(() => buildFontAssets(dir)).toThrow(FontBuildError);
  });
});
