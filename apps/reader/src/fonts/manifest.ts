import { z } from '../content/zod.js';

/**
 * Font manifest (`apps/reader/fonts/fonts.json`) and build output
 * (`dist/font-index.json`) of ADR 0034. Shared by the font tool, the Vite
 * plugin, the server and the tests. Every string that later reaches CSS,
 * HTML or a file path has a strict, anchored pattern here (#176 security
 * C1-C5, C7); the server checks the faces again before rendering, because
 * #177 will add faces from a mounted folder.
 */

/** CSS family name (C1): letters, digits and single spaces, no quotes or punctuation. */
export const FAMILY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ]{0,63}$/;
/** File and URL slug (C3, C7). */
export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** WOFF2 file name inside `fonts/<slug>/` (C7). */
export const FONT_FILE_PATTERN = /^[a-z0-9-]+\.woff2$/;
/** Subsets of the bundled faces (C3). */
export const SUBSETS = ['hebrew', 'latin'] as const;
export type Subset = (typeof SUBSETS)[number];
export const SHA256_PATTERN = /^[0-9a-f]{64}$/;
/** The content-hash part of a served file name (C3, C5). */
export const HASH16_PATTERN = /^[0-9a-f]{16}$/;
/** SPDX licence identifier (C2). */
export const SPDX_PATTERN = /^[A-Za-z0-9.+-]{1,32}$/;
/**
 * The copyright line shown in the stylesheet's licence comment (C2): no `*`
 * (so no `/*` or `*\/`), no quotes, braces, `;`, `\`, `<`, `>` or controls.
 */
export const COPYRIGHT_PATTERN = /^[A-Za-z0-9 .,:()/@&+-]{1,200}$/;
/** A `google/fonts` commit, full length (C9). */
export const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
/** A path inside the `google/fonts` repository (C9). */
export const SOURCE_PATH_PATTERN = /^ofl\/[a-z0-9]+\/[A-Za-z0-9,[\]-]+\.(ttf|txt)$/;
/** One `unicode-range` entry (C1): no wildcards, upper-case hex. */
const RANGE_ENTRY = /^U\+([0-9A-F]{1,6})(?:-([0-9A-F]{1,6}))?$/;
/** Most entries in one `unicode-range` (C1). */
export const MAX_RANGE_ENTRIES = 64;
export const MIN_WEIGHT = 1;
export const MAX_WEIGHT = 1000;
/** Upper bound of one bundled file; the total budget is a test constant (ADR 0034). */
export const MAX_FONT_FILE_BYTES = 1_048_576;

/**
 * Whether `value` is a strict `unicode-range` list: `U+hex[-hex]` entries
 * separated by `, `, at most `MAX_RANGE_ENTRIES`, each start <= end <= 10FFFF.
 */
export function isUnicodeRange(value: string): boolean {
  if (typeof value !== 'string' || value.length > 1024) return false;
  const entries = value.split(', ');
  if (entries.length === 0 || entries.length > MAX_RANGE_ENTRIES) return false;
  for (const entry of entries) {
    const match = RANGE_ENTRY.exec(entry);
    if (match === null) return false;
    const start = Number.parseInt(match[1]!, 16);
    const end = match[2] === undefined ? start : Number.parseInt(match[2], 16);
    if (start > end || end > 0x10ffff) return false;
  }
  return true;
}

/** The code points of a strict `unicode-range` list, as `[start, end]` pairs. */
export function rangeEntries(value: string): Array<[number, number]> {
  if (!isUnicodeRange(value)) throw new Error('not a strict unicode-range');
  return value.split(', ').map((entry) => {
    const match = RANGE_ENTRY.exec(entry)!;
    const start = Number.parseInt(match[1]!, 16);
    return [start, match[2] === undefined ? start : Number.parseInt(match[2], 16)];
  });
}

export const familyName = z.string().regex(FAMILY_PATTERN);
const weight = z.number().int().min(MIN_WEIGHT).max(MAX_WEIGHT);
const sha256 = z.string().regex(SHA256_PATTERN);
const unicodeRange = z.string().refine(isUnicodeRange);

/** One committed WOFF2 file of a family. */
export const manifestFaceSchema = z.strictObject({
  weight,
  subset: z.enum(SUBSETS),
  file: z.string().regex(FONT_FILE_PATTERN),
  sha256,
  bytes: z.number().int().positive().max(MAX_FONT_FILE_BYTES),
});

const familyFields = {
  family: familyName,
  slug: z.string().regex(SLUG_PATTERN),
  /** The Google Fonts family name used in `google` mode. */
  google: familyName,
  licence: z.strictObject({
    spdx: z.string().regex(SPDX_PATTERN),
    /** Always `OFL.txt` next to the faces (ADR 0034 5a). */
    file: z.literal('OFL.txt'),
    sha256,
    copyright: z.string().regex(COPYRIGHT_PATTERN),
  }),
  source: z.strictObject({
    repository: z.literal('https://github.com/google/fonts'),
    commit: z.string().regex(COMMIT_PATTERN),
    font: z.strictObject({ path: z.string().regex(SOURCE_PATH_PATTERN), sha256 }),
    licence: z.strictObject({ path: z.string().regex(SOURCE_PATH_PATTERN), sha256 }),
  }),
  /** Claimed mark coverage of the `hebrew` files, checked by a test against their cmap. */
  coverage: z.strictObject({ niqqud: z.boolean(), cantillation: z.boolean() }),
};

const manifestBase = {
  v: z.literal(1),
  weights: z.array(weight).min(1).max(4),
  subsets: z.strictObject({ hebrew: unicodeRange, latin: unicodeRange }),
  roles: z.strictObject({ ui: familyName, reading: familyName }),
};

function rolesNameFamilies(manifest: {
  roles: { ui: string; reading: string };
  families: Array<{ family: string }>;
}): boolean {
  const names = manifest.families.map((entry) => entry.family);
  return names.includes(manifest.roles.ui) && names.includes(manifest.roles.reading);
}

function uniqueFamilies(manifest: { families: Array<{ family: string; slug: string }> }): boolean {
  const families = new Set(manifest.families.map((entry) => entry.family));
  const slugs = new Set(manifest.families.map((entry) => entry.slug));
  return families.size === manifest.families.length && slugs.size === manifest.families.length;
}

/** `fonts.json` as the font tool reads it: faces may still be missing. */
export const manifestSourceSchema = z
  .strictObject({
    ...manifestBase,
    families: z
      .array(z.strictObject({ ...familyFields, faces: z.array(manifestFaceSchema).max(16) }))
      .min(1)
      .max(8),
  })
  .refine(rolesNameFamilies, 'roles must name families of the manifest')
  .refine(uniqueFamilies, 'family names and slugs must be unique');

/** `fonts.json` as committed: every family has its faces. */
export const fontsManifestSchema = z
  .strictObject({
    ...manifestBase,
    families: z
      .array(z.strictObject({ ...familyFields, faces: z.array(manifestFaceSchema).min(1).max(16) }))
      .min(1)
      .max(8),
  })
  .refine(rolesNameFamilies, 'roles must name families of the manifest')
  .refine(uniqueFamilies, 'family names and slugs must be unique');

export type FontsManifestSource = z.infer<typeof manifestSourceSchema>;
export type FontsManifest = z.infer<typeof fontsManifestSchema>;
export type ManifestFamily = FontsManifest['families'][number];
export type ManifestFace = z.infer<typeof manifestFaceSchema>;

/** The committed file name of a face: `<slug>-<weight>-<subset>.woff2`. */
export function faceFileName(slug: string, weightValue: number, subset: Subset): string {
  return `${slug}-${weightValue}-${subset}.woff2`;
}

/** The served path of a face (C3): built from validated parts only. */
export function faceUrlPath(
  slug: string,
  weightValue: number,
  subset: string,
  hash16: string,
): string {
  if (
    !SLUG_PATTERN.test(slug) ||
    !Number.isInteger(weightValue) ||
    weightValue < MIN_WEIGHT ||
    weightValue > MAX_WEIGHT ||
    !(SUBSETS as readonly string[]).includes(subset) ||
    !HASH16_PATTERN.test(hash16)
  ) {
    throw new Error('refusing to build a font path from unchecked parts');
  }
  return `/assets/fonts/${slug}-${weightValue}-${subset}-${hash16}.woff2`;
}

/** The served path of a family's licence text: `/fonts/<slug>/OFL.txt`. */
export function licenceUrlPath(slug: string): string {
  if (!SLUG_PATTERN.test(slug)) throw new Error('refusing to build a licence path from a bad slug');
  return `/fonts/${slug}/OFL.txt`;
}

/** Strict pattern of a face path in `font-index.json` (C3). */
export const FACE_PATH_PATTERN =
  /^\/assets\/fonts\/[a-z0-9]+(-[a-z0-9]+)*-[0-9]{1,4}-(hebrew|latin)-[0-9a-f]{16}\.woff2$/;
/** Strict pattern of a licence path in `font-index.json` (C2, C3). */
export const LICENCE_PATH_PATTERN = /^\/fonts\/[a-z0-9]+(-[a-z0-9]+)*\/OFL\.txt$/;

/** `dist/font-index.json`: what the server reads at startup (never served, C7). */
export const fontIndexSchema = z.strictObject({
  v: z.literal(1),
  roles: z.strictObject({ ui: familyName, reading: familyName }),
  faces: z
    .array(
      z.strictObject({
        family: familyName,
        slug: z.string().regex(SLUG_PATTERN),
        weight,
        style: z.literal('normal'),
        subset: z.enum(SUBSETS),
        unicodeRange,
        hash: z.string().regex(HASH16_PATTERN),
        path: z.string().regex(FACE_PATH_PATTERN),
      }),
    )
    .max(64),
  google: z
    .array(z.strictObject({ family: familyName, weights: z.array(weight).min(1).max(4) }))
    .max(8),
  licences: z
    .array(
      z.strictObject({
        family: familyName,
        spdx: z.string().regex(SPDX_PATTERN),
        copyright: z.string().regex(COPYRIGHT_PATTERN),
        path: z.string().regex(LICENCE_PATH_PATTERN),
      }),
    )
    .max(8),
});

export type FontIndex = z.infer<typeof fontIndexSchema>;
export type FontIndexFace = FontIndex['faces'][number];
