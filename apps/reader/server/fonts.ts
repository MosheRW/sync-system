import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FontMode } from '../src/config/schema.js';
import {
  COPYRIGHT_PATTERN,
  FAMILY_PATTERN,
  type FontIndex,
  LICENCE_PATH_PATTERN,
  MAX_WEIGHT,
  MIN_WEIGHT,
  SPDX_PATTERN,
  faceUrlPath,
  fontIndexSchema,
  isUnicodeRange,
} from '../src/fonts/manifest.js';
import type { StaticFile } from './static-files.js';

/**
 * Web fonts on the server (ADR 0034, #176 security C1-C6, C12, C14): reads
 * the build's font index, validates every face again (bundled now, mounted
 * in #177), renders the same-origin stylesheet and the `<link>` tags for
 * the `READER_FONTS` mode. Nothing here reads a request or the env.
 */

/** Build output with the bundled faces; never served (security C7). */
export const FONT_INDEX_FILE = 'font-index.json';
/**
 * The Google Fonts stylesheet endpoint: the `style-src` source in google mode,
 * path-restricted so no other path on the host can load a stylesheet (#180).
 */
export const GOOGLE_STYLE_SOURCE = 'https://fonts.googleapis.com/css2';
/** The only Google Fonts stylesheet URL prefix used (google mode, C5); derived, so link and CSP can't drift. */
export const GOOGLE_CSS_BASE = `${GOOGLE_STYLE_SOURCE}?`;
/** What a CSP path-restricted source compares: origin and path, no query (R9). */
const styleSourceOf = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
};
const GOOGLE_FONT_ORIGIN = 'https://fonts.gstatic.com';
/** Served path of the startup-rendered stylesheet. */
export const FONT_CSS_PATH_PATTERN = /^\/assets\/fonts\/fonts-[0-9a-f]{16}\.css$/;
const IMMUTABLE = 'public, max-age=31536000, immutable';

/** A face, bundled or (#177) from a mounted folder, before validation. */
export interface FaceInput {
  family: string;
  slug: string;
  weight: number;
  style: string;
  subset: string;
  unicodeRange: string;
  hash: string;
  /** The path the source claims; must equal the path the server builds (C3). */
  path: string;
  /**
   * A face from the mounted folder (#177, ADR 0035 R9): `slug` and `subset`
   * are empty, `hash` has 32 hex characters, and the path is
   * `/assets/fonts/mounted-<weight>-<hash>.woff2`.
   */
  mounted?: true;
}

/** Served path of a mounted face (ADR 0035 R9): weight and content hash only, never a name. */
export const MOUNTED_FACE_PATH_PATTERN =
  /^\/assets\/fonts\/mounted-([1-9]00)-([0-9a-f]{32})\.woff2$/;

/** The served path of a mounted face, from validated parts only (C3). */
export function mountedFaceUrlPath(weight: number, hash32: string): string {
  if (
    !Number.isInteger(weight) ||
    weight < 100 ||
    weight > 900 ||
    weight % 100 !== 0 ||
    !/^[0-9a-f]{32}$/.test(hash32)
  ) {
    throw new FontDataError('refusing to build a mounted font path from unchecked parts');
  }
  return `/assets/fonts/mounted-${weight}-${hash32}.woff2`;
}

/** The licence line for mounted faces (ADR 0035 R10): constant, no mounted text. */
export const MOUNTED_LICENCE_LINE =
  "Operator-provided fonts: licensing is the operator's responsibility.";

/** A face that passed `validateFace`: safe to render into CSS. */
export interface ValidFace {
  family: string;
  weight: number;
  style: 'normal';
  unicodeRange: string;
  path: string;
}

export interface Licence {
  family: string;
  spdx: string;
  copyright: string;
  path: string;
}

export class FontDataError extends Error {
  override readonly name = 'FontDataError';
}

/** `dist/font-index.json`, strictly parsed; `null` when missing or invalid (C14: no detail kept). */
export function readFontIndex(distDir: string): FontIndex | null {
  try {
    const parsed = fontIndexSchema.safeParse(
      JSON.parse(readFileSync(join(distDir, FONT_INDEX_FILE), 'utf8')),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const isFamily = (value: unknown): value is string =>
  typeof value === 'string' && FAMILY_PATTERN.test(value);
const isWeight = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= MIN_WEIGHT &&
  value <= MAX_WEIGHT;

/**
 * The one validator gate for every face (C1, C3): family, weight, style and
 * `unicode-range` by strict patterns, and the `url()` path rebuilt from
 * validated parts; a claimed path that differs is refused.
 */
export function validateFace(face: FaceInput): ValidFace {
  if (!isFamily(face.family)) throw new FontDataError('invalid font family name');
  if (!isWeight(face.weight)) throw new FontDataError('invalid font weight');
  if (face.style !== 'normal') throw new FontDataError('invalid font style');
  if (!isUnicodeRange(face.unicodeRange)) throw new FontDataError('invalid unicode-range');
  let path: string;
  try {
    path =
      face.mounted === true
        ? mountedFacePath(face)
        : faceUrlPath(face.slug, face.weight, face.subset, face.hash);
  } catch {
    throw new FontDataError('invalid font path parts');
  }
  if (face.path !== path) throw new FontDataError('font path differs from the built path');
  return {
    family: face.family,
    weight: face.weight,
    style: 'normal',
    unicodeRange: face.unicodeRange,
    path,
  };
}

function mountedFacePath(face: FaceInput): string {
  if (face.slug !== '' || face.subset !== '') throw new FontDataError('invalid mounted face');
  return mountedFaceUrlPath(face.weight, face.hash);
}

/** A licence entry for the stylesheet comment (C2): every field by strict pattern. */
export function validateLicence(licence: Licence): Licence {
  if (
    !isFamily(licence.family) ||
    typeof licence.spdx !== 'string' ||
    !SPDX_PATTERN.test(licence.spdx) ||
    typeof licence.copyright !== 'string' ||
    !COPYRIGHT_PATTERN.test(licence.copyright) ||
    typeof licence.path !== 'string' ||
    !LICENCE_PATH_PATTERN.test(licence.path)
  ) {
    throw new FontDataError('invalid licence entry');
  }
  return { ...licence };
}

export interface Roles {
  ui: string;
  reading: string;
}

/** Roles name a known family (C4). */
export function validateRoles(roles: Roles, families: readonly string[]): Roles {
  for (const name of [roles.ui, roles.reading]) {
    if (!isFamily(name) || !families.includes(name)) {
      throw new FontDataError('font role names no known family');
    }
  }
  return { ui: roles.ui, reading: roles.reading };
}

export interface FontCssInput {
  /** Validated faces; rendered as `@font-face` rules (self mode only). */
  faces: readonly ValidFace[];
  roles: Roles | null;
  licences: readonly Licence[];
  /** Mounted faces are rendered: add the constant operator line (ADR 0035 R10). */
  mountedNotice?: boolean;
}

/**
 * The served stylesheet: a licence comment, the `@font-face` rules
 * (`font-display: swap`, one same-origin `url()`, no `local()`) and the
 * role variables. Re-checks every value it writes, so a caller can't skip
 * the validators (C1-C4).
 */
export function renderFontCss({
  faces,
  roles,
  licences,
  mountedNotice = false,
}: FontCssInput): string {
  const lines: string[] = ['/*', ' * Web fonts of the reader (ADR 0034).'];
  for (const licence of licences.map(validateLicence)) {
    lines.push(
      ` * ${licence.family}: ${licence.copyright}. Licence ${licence.spdx}: ${licence.path}`,
    );
  }
  if (mountedNotice) lines.push(` * ${MOUNTED_LICENCE_LINE}`);
  lines.push(' */');
  for (const input of faces) {
    const face = validateFace({
      ...input,
      ...splitFacePath(input.path),
    });
    lines.push(
      `@font-face { font-family: "${face.family}"; font-style: normal; font-weight: ${face.weight}; font-display: swap; src: url("${face.path}") format("woff2"); unicode-range: ${face.unicodeRange}; }`,
    );
  }
  if (roles !== null) {
    for (const name of [roles.ui, roles.reading]) {
      if (!isFamily(name)) throw new FontDataError('invalid font role');
    }
    lines.push(
      `:root { --font-ui: "${roles.ui}", var(--font-fallback); --font-reading: "${roles.reading}", var(--font-fallback); }`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** The parts of a served face path, for re-validation (strict pattern, else refused). */
function splitFacePath(path: string): {
  slug: string;
  subset: string;
  hash: string;
  mounted?: true;
} {
  const mounted = MOUNTED_FACE_PATH_PATTERN.exec(path);
  if (mounted !== null) return { slug: '', subset: '', hash: mounted[2]!, mounted: true };
  const match =
    /^\/assets\/fonts\/([a-z0-9]+(?:-[a-z0-9]+)*)-[0-9]{1,4}-(hebrew|latin)-([0-9a-f]{16})\.woff2$/.exec(
      path,
    );
  if (match === null) throw new FontDataError('invalid font path');
  return { slug: match[1]!, subset: match[2]!, hash: match[3]! };
}

export interface GoogleFamily {
  family: string;
  weights: readonly number[];
}

/**
 * The Google Fonts stylesheet URL (C5): the constant base plus validated
 * family names (spaces become `+`) and integer weights, sorted.
 */
export function googleStylesheetUrl(families: readonly GoogleFamily[]): string {
  if (families.length === 0) throw new FontDataError('no Google font family');
  const parts = [...families]
    .map((entry) => {
      if (!isFamily(entry.family)) throw new FontDataError('invalid Google font family');
      if (entry.weights.length === 0 || !entry.weights.every(isWeight)) {
        throw new FontDataError('invalid Google font weight');
      }
      const weights = [...new Set(entry.weights)].sort((a, b) => a - b);
      return `family=${entry.family.replaceAll(' ', '+')}:wght@${weights.join(';')}`;
    })
    .sort();
  return `${GOOGLE_CSS_BASE}${parts.join('&')}&display=swap`;
}

const ATTRIBUTE_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** An HTML attribute value with `& < > " '` escaped (C5). */
export function escapeAttribute(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ATTRIBUTE_ESCAPES[char]!);
}

/**
 * The `<link>` tags for `index.html` (C5): `self` links the served
 * stylesheet; `google` adds the preconnect and Google's stylesheet first;
 * `system` links nothing. Values are checked, then attribute-escaped.
 */
export function fontLinksHtml(
  mode: FontMode,
  cssPath: string | null,
  googleUrl: string | null,
): string {
  const self = () => {
    if (cssPath === null || !FONT_CSS_PATH_PATTERN.test(cssPath)) {
      throw new FontDataError('invalid font stylesheet path');
    }
    return `<link rel="stylesheet" href="${escapeAttribute(cssPath)}">`;
  };
  switch (mode) {
    case 'self':
      return self();
    case 'google': {
      if (
        googleUrl === null ||
        !googleUrl.startsWith(GOOGLE_CSS_BASE) ||
        styleSourceOf(googleUrl) !== GOOGLE_STYLE_SOURCE
      ) {
        throw new FontDataError('invalid Google stylesheet URL');
      }
      return [
        `<link rel="preconnect" href="${GOOGLE_FONT_ORIGIN}" crossorigin>`,
        `<link rel="stylesheet" href="${escapeAttribute(googleUrl)}" referrerpolicy="no-referrer">`,
        self(),
      ].join('\n    ');
    }
    case 'system':
      return '';
    default:
      throw new FontDataError('unknown font mode');
  }
}

/** The stylesheet as an in-memory file at `/assets/fonts/fonts-<sha256:16>.css`. */
export function fontStylesheetFile(css: string): { path: string; file: StaticFile } {
  const body = Buffer.from(css, 'utf8');
  const hash = createHash('sha256').update(body).digest('hex').slice(0, 16);
  return {
    path: `/assets/fonts/fonts-${hash}.css`,
    file: { body, contentType: 'text/css; charset=utf-8', cacheControl: IMMUTABLE },
  };
}

export interface PreparedFonts {
  /** The `<link>` tags for the fonts placeholder (empty for `system`). */
  links: string;
  /** The stylesheet to serve, or `null` in `system` mode. */
  stylesheet: { path: string; file: StaticFile } | null;
  /** Bundled families a mounted family of the same name replaced (#177 D1), sorted. */
  replaced: string[];
}

/** Role overrides (`READER_FONT_UI`, `READER_FONT_READING`); `null`: the manifest role. */
export interface RoleOverrides {
  ui: string | null;
  reading: string | null;
}

const NO_OVERRIDES: RoleOverrides = { ui: null, reading: null };

/**
 * The families a role may name in a mode (#177 D1): in `self` every face's
 * family (bundled and mounted), in `google` the Google families left after
 * replacement plus the mounted ones; none in `system`.
 */
export function knownFamilies(
  mode: FontMode,
  index: FontIndex,
  mounted: readonly FaceInput[] = [],
): string[] {
  const mountedFamilies = new Set(mounted.map((face) => face.family));
  const names =
    mode === 'self'
      ? [...index.faces.map((face) => face.family), ...mountedFamilies]
      : mode === 'google'
        ? [
            ...index.google
              .map((entry) => entry.family)
              .filter((family) => !mountedFamilies.has(family)),
            ...mountedFamilies,
          ]
        : [];
  return [...new Set(names)].sort();
}

/**
 * Everything the server needs for a font mode, from the font index and the
 * mounted faces (#177). Every face is validated and its path must be a
 * served file (C1, C3); roles must name a known family (C4). A mounted
 * family with a bundled family's name replaces all its bundled faces, and
 * in `google` its Google family (D1); mounted names never reach the Google
 * URL (S7). `system` renders nothing. Throws `FontDataError`.
 */
export function prepareFonts(
  mode: FontMode,
  index: FontIndex,
  served: { has(path: string): boolean },
  mountedFaces: readonly FaceInput[] = [],
  overrides: RoleOverrides = NO_OVERRIDES,
): PreparedFonts {
  const bundledFaces = index.faces.map(validateFace);
  const mounted = mountedFaces.map(validateFace);
  for (const face of [...bundledFaces, ...mounted]) {
    if (!served.has(face.path)) throw new FontDataError('font face is not a served file');
  }
  const licences = index.licences.map(validateLicence);
  if (mode === 'system') return { links: '', stylesheet: null, replaced: [] };

  const mountedFamilies = new Set(mounted.map((face) => face.family));
  const replaced = [
    ...new Set(
      (mode === 'self'
        ? bundledFaces.map((face) => face.family)
        : index.google.map((entry) => entry.family)
      ).filter((family) => mountedFamilies.has(family)),
    ),
  ].sort();
  const roles = validateRoles(
    { ui: overrides.ui ?? index.roles.ui, reading: overrides.reading ?? index.roles.reading },
    knownFamilies(mode, index, mountedFaces),
  );

  if (mode === 'self') {
    const faces = [...bundledFaces.filter((face) => !mountedFamilies.has(face.family)), ...mounted];
    const stylesheet = fontStylesheetFile(
      renderFontCss({ faces, roles, licences, mountedNotice: mounted.length > 0 }),
    );
    return { links: fontLinksHtml('self', stylesheet.path, null), stylesheet, replaced };
  }
  if (mode === 'google') {
    // Only bundled, manifest-listed families go to Google (S7).
    const google = index.google.filter((entry) => !mountedFamilies.has(entry.family));
    // Bundled faces are not declared: Google's and ours never compete (ADR 0034).
    const stylesheet = fontStylesheetFile(
      renderFontCss({ faces: mounted, roles, licences, mountedNotice: mounted.length > 0 }),
    );
    const links =
      google.length === 0
        ? fontLinksHtml('self', stylesheet.path, null)
        : fontLinksHtml('google', stylesheet.path, googleStylesheetUrl(google));
    return { links, stylesheet, replaced };
  }
  throw new FontDataError('unknown font mode');
}

/** The two CSP directives `READER_FONTS` decides (C8): constants only, by enum. */
export function fontDirectives(mode: FontMode): { styleSrc: string; fontSrc: string } {
  switch (mode) {
    case 'self':
    case 'system':
      return { styleSrc: "style-src 'self'", fontSrc: "font-src 'self'" };
    case 'google':
      return {
        styleSrc: `style-src 'self' ${GOOGLE_STYLE_SOURCE}`,
        fontSrc: `font-src 'self' ${GOOGLE_FONT_ORIGIN}`,
      };
    default:
      throw new Error('refusing an unknown font mode in the CSP');
  }
}
