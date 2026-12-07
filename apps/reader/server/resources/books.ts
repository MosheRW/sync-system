import { createHash } from 'node:crypto';
import type { ResourceMode } from '../../src/config/schema.js';
import { parseContentText } from '../../src/content/parse.js';
import { describeContentError, libraryEntry } from '../../src/library/entry.js';
import type { LibraryEntry } from '../../src/library/types.js';
import type { Rejection, ScannedFile } from './scan.js';

/**
 * Mounted books (ADR 0035 R7, B1): the bytes the scanner read pass exactly
 * the build-time validation (strict UTF-8, `parseContentText`, path equal
 * to `<contentId>.json`) and are kept as they are, to be served at a
 * content-hashed path. The parsed document is dropped right away (S4).
 */

/** A validated mounted book. */
export interface MountedBook {
  /** `books/acme/x.json`, for logs only. */
  rel: string;
  entry: LibraryEntry;
  /** 32 lowercase hex characters of the bytes' SHA-256 (security L2). */
  file: string;
  /** Exactly the validated bytes; served as they are. */
  bytes: Buffer;
}

/** A library entry of the merged library; `file` only for a mounted book. */
export interface MergedEntry extends LibraryEntry {
  file?: string;
}

/** 128 bits of SHA-256, lowercase hex: the served name of a mounted file. */
export function hash32(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 32);
}

export const BOOK_REASONS = {
  notUtf8: 'not valid JSON or not UTF-8',
  pathMismatch: (contentId: string) => `path must be books/${contentId}.json`,
} as const;

/** Validates the scanned book files; never throws (R12). */
export function validateBooks(files: readonly ScannedFile[]): {
  books: MountedBook[];
  rejected: Rejection[];
} {
  const books: MountedBook[] = [];
  const rejected: Rejection[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const { rel, bytes } of files) {
    let text: string;
    try {
      text = decoder.decode(bytes);
    } catch {
      rejected.push({ rel, reason: BOOK_REASONS.notUtf8 });
      continue;
    }
    const parsed = parseContentText(text);
    if (!parsed.ok) {
      rejected.push({
        rel,
        reason:
          parsed.error.kind === 'invalid-json'
            ? BOOK_REASONS.notUtf8
            : describeContentError(parsed.error),
      });
      continue;
    }
    const { contentId } = parsed.document;
    if (rel !== `books/${contentId}.json`) {
      rejected.push({ rel, reason: BOOK_REASONS.pathMismatch(contentId) });
      continue;
    }
    books.push({ rel, entry: libraryEntry(parsed.document), file: hash32(bytes), bytes });
  }
  return { books, rejected };
}

export interface MergedLibrary {
  entries: MergedEntry[];
  /** Mounted books that replaced a bundled one (`add` mode), for the log. */
  overrides: Array<{ rel: string; contentId: string }>;
}

/**
 * The library the server serves (ADR 0035 "Library", Gate 1 decision 3):
 * `add` keeps the bundled order, a mounted book with a bundled ID takes
 * that entry's place, the other mounted books follow in path order;
 * `replace` lists the mounted books only.
 */
export function mergeLibrary(
  bundled: readonly LibraryEntry[],
  mounted: readonly MountedBook[],
  mode: ResourceMode,
): MergedLibrary {
  const withFile = (book: MountedBook): MergedEntry => ({ ...book.entry, file: book.file });
  if (mode === 'replace') return { entries: mounted.map(withFile), overrides: [] };
  const byId = new Map(mounted.map((book) => [book.entry.contentId, book]));
  const overrides: MergedLibrary['overrides'] = [];
  const entries: MergedEntry[] = bundled.map((entry) => {
    const book = byId.get(entry.contentId);
    if (book === undefined) return { ...entry };
    byId.delete(entry.contentId);
    overrides.push({ rel: book.rel, contentId: entry.contentId });
    return withFile(book);
  });
  for (const book of mounted) {
    if (byId.has(book.entry.contentId)) entries.push(withFile(book));
  }
  return { entries, overrides };
}
