import { FAMILY_PATTERN } from '../../src/fonts/manifest.js';
import { type FaceInput, mountedFaceUrlPath } from '../fonts.js';
import { hash32 } from './books.js';
import { FONT_FILE_NAME_PATTERN } from './limits.js';
import type { Rejection, ScannedFile } from './scan.js';

/**
 * Mounted fonts (ADR 0035 R6, R7, R9, R10): the family and weight come from
 * the file name only (`My_Serif-700.woff2`), the bytes must look like WOFF2,
 * and the face handed to the #176 gate (`validateFace`) has a server-built
 * path with no file name in it. Nothing else is read from `fonts/` (no
 * licence text, no metadata).
 */

/** The constant `unicode-range` of a mounted face (R9). */
export const MOUNTED_UNICODE_RANGE = 'U+0-10FFFF';

export interface MountedFont {
  /** `fonts/My_Serif-700.woff2`, for logs only. */
  rel: string;
  family: string;
  weight: number;
  /** The served path, `/assets/fonts/mounted-<weight>-<hash32>.woff2`. */
  path: string;
  bytes: Buffer;
  /** The face for `prepareFonts` (validated again there, C1/C3). */
  face: FaceInput;
}

/**
 * Family and weight from a file name (Gate 2 Q4): `_` becomes a space; the
 * family must then pass the #176 family pattern with no double or trailing
 * space; no suffix means 400. `null` when the name is not allowed.
 */
export function parseFontFileName(name: string): { family: string; weight: number } | null {
  const match = FONT_FILE_NAME_PATTERN.exec(name);
  if (match === null) return null;
  const family = match[1]!.replaceAll('_', ' ');
  if (!FAMILY_PATTERN.test(family) || family.includes('  ') || family.endsWith(' ')) return null;
  return { family, weight: match[2] === undefined ? 400 : Number(match[2]) };
}

/** WOFF2 header size (signature to privOffset). */
const WOFF2_HEADER_BYTES = 48;

/**
 * The WOFF2 sniff of R7: `wOF2` signature, the header's `length` equal to
 * the file size, `numTables` 1-64. The browser's font sanitiser does the rest.
 */
export function looksLikeWoff2(bytes: Buffer): boolean {
  if (bytes.byteLength < WOFF2_HEADER_BYTES) return false;
  if (bytes.toString('latin1', 0, 4) !== 'wOF2') return false;
  if (bytes.readUInt32BE(8) !== bytes.byteLength) return false;
  const tables = bytes.readUInt16BE(12);
  return tables >= 1 && tables <= 64;
}

export const FONT_REASONS = {
  nameNotAllowed: 'name not allowed',
  notWoff2: 'not a WOFF2 file',
  duplicate: (family: string, weight: number) => `duplicate font ${family} ${weight}`,
  samePath: 'same content hash as another file',
} as const;

/** Validates the scanned font files in path order; the first of a family and weight wins. */
export function validateFonts(files: readonly ScannedFile[]): {
  fonts: MountedFont[];
  rejected: Rejection[];
} {
  const fonts: MountedFont[] = [];
  const rejected: Rejection[] = [];
  const seen = new Set<string>();
  const paths = new Set<string>();
  for (const { rel, bytes } of files) {
    const parsed = parseFontFileName(rel.slice('fonts/'.length));
    if (parsed === null) {
      rejected.push({ rel, reason: FONT_REASONS.nameNotAllowed });
      continue;
    }
    if (!looksLikeWoff2(bytes)) {
      rejected.push({ rel, reason: FONT_REASONS.notWoff2 });
      continue;
    }
    const key = `${parsed.family}\u0000${parsed.weight}`;
    if (seen.has(key)) {
      rejected.push({ rel, reason: FONT_REASONS.duplicate(parsed.family, parsed.weight) });
      continue;
    }
    const hash = hash32(bytes);
    const path = mountedFaceUrlPath(parsed.weight, hash);
    if (paths.has(path)) {
      rejected.push({ rel, reason: FONT_REASONS.samePath });
      continue;
    }
    seen.add(key);
    paths.add(path);
    fonts.push({
      rel,
      family: parsed.family,
      weight: parsed.weight,
      path,
      bytes,
      face: {
        family: parsed.family,
        slug: '',
        weight: parsed.weight,
        style: 'normal',
        subset: '',
        unicodeRange: MOUNTED_UNICODE_RANGE,
        hash,
        path,
        mounted: true,
      },
    });
  }
  return { fonts, rejected };
}
