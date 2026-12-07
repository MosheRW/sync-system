import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { FONT_INDEX_FILE, prepareFonts } from '../server/fonts.js';
import { parsePath } from '../server/handler.js';
import type { FontMode } from '../src/config/schema.js';
import {
  type FontIndex,
  type FontsManifest,
  faceUrlPath,
  fontIndexSchema,
  fontsManifestSchema,
  licenceUrlPath,
} from '../src/fonts/manifest.js';

export { FONT_INDEX_FILE };

export class FontBuildError extends Error {
  override readonly name = 'FontBuildError';
}

/** A file the build emits and the dev server serves, keyed by URL path. */
export interface FontAsset {
  body: Buffer;
  contentType: string;
}

export interface FontBuild {
  index: FontIndex;
  /** URL path (`/assets/fonts/...woff2`, `/fonts/<slug>/OFL.txt`) -> file. */
  assets: Map<string, FontAsset>;
}

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

/** `child` resolved under `parent`, refusing anything that leaves it (security C7). */
function inside(parent: string, child: string): string {
  const full = resolve(parent, child);
  const rel = relative(parent, full);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new FontBuildError(`font file outside ${parent}: ${child}`);
  }
  return full;
}

function readChecked(path: string, expectedSha: string, expectedBytes?: number): Buffer {
  let body: Buffer;
  try {
    body = readFileSync(path);
  } catch {
    throw new FontBuildError(`missing font file: ${path}`);
  }
  if (expectedBytes !== undefined && body.byteLength !== expectedBytes) {
    throw new FontBuildError(`size of ${path} differs from fonts.json`);
  }
  if (sha256(body) !== expectedSha)
    throw new FontBuildError(`SHA-256 of ${path} differs from fonts.json`);
  return body;
}

export function readFontsManifest(fontsDir: string): FontsManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(fontsDir, 'fonts.json'), 'utf8'));
  } catch {
    throw new FontBuildError(`${join(fontsDir, 'fonts.json')} is missing or not JSON`);
  }
  const parsed = fontsManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new FontBuildError(
      `fonts.json is invalid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
    );
  }
  return parsed.data;
}

/**
 * Validates the manifest and every font and licence file (hash, size), and
 * builds the font index and the files to emit (ADR 0034). Paths are built
 * from validated parts only; sources must stay inside `fonts/<slug>/` (C7).
 */
export function buildFontAssets(fontsDir: string): FontBuild {
  const root = resolve(fontsDir);
  const manifest = readFontsManifest(root);
  const assets = new Map<string, FontAsset>();
  const index: FontIndex = {
    v: 1,
    roles: { ui: manifest.roles.ui, reading: manifest.roles.reading },
    faces: [],
    google: [],
    licences: [],
  };

  for (const family of manifest.families) {
    const familyDir = inside(root, family.slug);
    for (const face of family.faces) {
      const body = readChecked(inside(familyDir, face.file), face.sha256, face.bytes);
      const hash = face.sha256.slice(0, 16);
      const path = faceUrlPath(family.slug, face.weight, face.subset, hash);
      assets.set(path, { body, contentType: 'font/woff2' });
      index.faces.push({
        family: family.family,
        slug: family.slug,
        weight: face.weight,
        style: 'normal',
        subset: face.subset,
        unicodeRange: manifest.subsets[face.subset],
        hash,
        path,
      });
    }
    const licence = readChecked(inside(familyDir, family.licence.file), family.licence.sha256);
    const licencePath = licenceUrlPath(family.slug);
    assets.set(licencePath, { body: licence, contentType: 'text/plain; charset=utf-8' });
    index.licences.push({
      family: family.family,
      spdx: family.licence.spdx,
      copyright: family.licence.copyright,
      path: licencePath,
    });
    index.google.push({ family: family.google, weights: [...manifest.weights] });
  }
  index.google.sort((a, b) => (a.family < b.family ? -1 : a.family > b.family ? 1 : 0));

  return { index: fontIndexSchema.parse(index), assets };
}

export interface ReaderFontsOptions {
  /** Absolute path of `apps/reader/fonts`. */
  fontsDir: string;
}

/**
 * Vite plugin (ADR 0034): checks the committed fonts against the manifest
 * and emits each WOFF2 to `assets/fonts/<slug>-<weight>-<subset>-<hash16>.woff2`,
 * each licence to `fonts/<slug>/OFL.txt`, and `font-index.json` for the
 * server.
 */
export function readerFonts(options: ReaderFontsOptions): Plugin {
  let fonts: FontBuild | undefined;
  const getFonts = () => (fonts ??= buildFontAssets(options.fontsDir));

  return {
    name: 'reader-fonts',
    buildStart() {
      fonts = undefined;
      getFonts();
      this.addWatchFile(options.fontsDir);
    },
    generateBundle() {
      const build = getFonts();
      for (const [path, asset] of build.assets) {
        this.emitFile({ type: 'asset', fileName: path.slice(1), source: asset.body });
      }
      this.emitFile({
        type: 'asset',
        fileName: FONT_INDEX_FILE,
        source: `${JSON.stringify(build.index, null, 2)}\n`,
      });
    },
  };
}

/** The `<link>` tags and in-memory font files for the dev and preview servers. */
export interface DevFonts {
  links: string;
  /** URL path -> file: the fonts, licences and the rendered stylesheet. */
  assets: Map<string, FontAsset>;
}

/**
 * Fonts for `vite` and `vite preview`, from the same functions as the
 * production server (`prepareFonts`), so dev renders the same links, CSS
 * and CSP for each `READER_FONTS` mode.
 */
export function devFonts(fontsDir: string, mode: FontMode): DevFonts {
  const build = buildFontAssets(fontsDir);
  const prepared = prepareFonts(mode, build.index, build.assets);
  const assets = new Map(build.assets);
  if (prepared.stylesheet !== null) {
    assets.set(prepared.stylesheet.path, {
      body: prepared.stylesheet.file.body,
      contentType: prepared.stylesheet.file.contentType,
    });
  }
  return { links: prepared.links, assets };
}

/** The URL prefixes the font middleware owns in dev and preview. */
const FONT_PREFIXES = ['/assets/fonts/', '/fonts/'];

/**
 * Connect middleware serving the font files by exact key from memory
 * (#176 security C12, L6): never joins a request path with a directory.
 * GET and HEAD only; anything else under the font prefixes is a 404.
 */
export function fontAssetsMiddleware(
  assets: ReadonlyMap<string, FontAsset>,
  headers: Readonly<Record<string, string>>,
) {
  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const path = parsePath(req.url);
    if (path === null || !FONT_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      next();
      return;
    }
    const asset = req.method === 'GET' || req.method === 'HEAD' ? assets.get(path) : undefined;
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    if (asset === undefined) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end('Not found\n');
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Length', asset.body.byteLength);
    res.end(req.method === 'HEAD' ? undefined : asset.body);
  };
}
