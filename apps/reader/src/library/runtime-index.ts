import { RESOURCE_MODES, type ResourceMode } from '../config/schema.js';
import { isContentId } from '../content/content-id.js';
import { CONTENT_LIMITS } from '../content/limits.js';
import { lang } from '../content/schema.js';
import { z } from '../content/zod.js';
import type { LibraryEntry } from './types.js';

/**
 * The runtime library index (ADR 0035 A1, security S8): built by the server
 * when a folder is mounted, injected into `index.html` as
 * `<script type="application/json" id="reader-library">`, and re-validated
 * by the browser with the same strict schema. Never executed.
 */

export const LIBRARY_ELEMENT_ID = 'reader-library';

/** The served name of a mounted book: 32 hex of SHA-256 (L2). */
export const MOUNTED_FILE_PATTERN = /^[0-9a-f]{32}$/;

/** Most entries in the block (500 mounted plus the bundled books, with room). */
export const MAX_RUNTIME_ENTRIES = 2000;

/** One library entry; `file` only for a mounted book. */
export interface RuntimeEntry extends LibraryEntry {
  file?: string;
}

export interface RuntimeIndex {
  v: 1;
  mode: ResourceMode;
  entries: RuntimeEntry[];
}

const entrySchema = z.strictObject({
  contentId: z.string().refine(isContentId),
  title: z.string().min(1).max(CONTENT_LIMITS.titleLength).optional(),
  lang: lang.optional(),
  dir: z.enum(['ltr', 'rtl']),
  file: z.string().regex(MOUNTED_FILE_PATTERN).optional(),
});

export const runtimeIndexSchema = z
  .strictObject({
    v: z.literal(1),
    mode: z.enum(RESOURCE_MODES),
    entries: z.array(entrySchema).max(MAX_RUNTIME_ENTRIES),
  })
  .refine(
    (index) => new Set(index.entries.map((e) => e.contentId)).size === index.entries.length,
    'content IDs must be unique',
  );

/**
 * The block's value from an explicit field list (never a spread of the
 * entries), checked against the schema before it is serialised: a value
 * that the browser would refuse never leaves the server.
 */
export function runtimeIndex(mode: ResourceMode, entries: readonly RuntimeEntry[]): RuntimeIndex {
  const value: RuntimeIndex = {
    v: 1,
    mode,
    entries: entries.map((entry) => {
      const out: RuntimeEntry = { contentId: entry.contentId, dir: entry.dir };
      if (entry.title !== undefined) out.title = entry.title;
      if (entry.lang !== undefined) out.lang = entry.lang;
      if (entry.file !== undefined) out.file = entry.file;
      return out;
    }),
  };
  if (!runtimeIndexSchema.safeParse(value).success) {
    throw new Error('refusing an invalid runtime library index');
  }
  return value;
}

/** The browser's check of the injected block; `null` when invalid. */
export function parseRuntimeIndex(value: unknown): RuntimeIndex | null {
  const result = runtimeIndexSchema.safeParse(value);
  return result.success ? result.data : null;
}
