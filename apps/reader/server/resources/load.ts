import type { ResourceMode, ResourceSettings } from '../../src/config/schema.js';
import type { LibraryEntry } from '../../src/library/types.js';
import { type MergedEntry, type MountedBook, mergeLibrary, validateBooks } from './books.js';
import { type MountedFont, validateFonts } from './fonts.js';
import { BOOK_SCAN, FONT_SCAN, MAX_LOG_LINE, MAX_REJECTION_LINES } from './limits.js';
import {
  type BudgetStop,
  NODE_SCAN_FS,
  type Rejection,
  ResourceFolderError,
  type ScanFs,
  type ScanResult,
  resolveRoot,
  scanSubfolder,
} from './scan.js';

/**
 * Loading the host-mounted folder at startup (ADR 0035, security S1-S6):
 * scan, validate, merge with the bundled library, and the operator's log
 * lines and `/health` counts. Runs once, before `listen`; nothing here is
 * reachable from a request.
 */

/** The `/health` counts (ADR 0035 E1): integers and the mode, never a name. */
export interface ResourceCounts {
  mode: ResourceMode;
  books: { loaded: number; rejected: number };
  fonts: { loaded: number; rejected: number };
}

export interface LoadedResources {
  kind: 'loaded';
  mode: ResourceMode;
  /** The merged library, in order. */
  entries: MergedEntry[];
  /** Validated mounted books that are listed (served at `/assets/books/<file>.json`). */
  books: MountedBook[];
  /** Validated mounted fonts (served unless `READER_FONTS=system`). */
  fonts: MountedFont[];
  counts: ResourceCounts;
  /** `Resources: ...` lines for stderr, already escaped and cut (S6). */
  logs: string[];
}

export type LoadOutcome =
  | { kind: 'none' }
  | LoadedResources
  | { kind: 'error'; problem: 'root' | 'subfolder' | 'replace-missing' };

/**
 * Control, line-separator, bidi and other invisible format characters (S6):
 * a host file name must not split a log line or make it read differently.
 */
const UNSAFE_IN_LOG =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu;

/** A whole log line, escaped, then cut to `MAX_LOG_LINE` code points (S6). */
export function logLine(text: string): string {
  const chars = Array.from(text.replace(UNSAFE_IN_LOG, '?'));
  return chars.length <= MAX_LOG_LINE
    ? chars.join('')
    : `${chars.slice(0, MAX_LOG_LINE - 1).join('')}…`;
}

function stopLine(subfolder: string, stop: BudgetStop): string {
  switch (stop.kind) {
    case 'files':
      return `Resources: ${subfolder}: limit reached (${stop.cap} files), ${stop.notRead} more not read`;
    case 'bytes':
      return `Resources: ${subfolder}: limit reached (${stop.cap} bytes in total), ${stop.notRead} more not read`;
    case 'entries':
      return `Resources: ${subfolder}: limit reached (${stop.cap} folder entries), the rest not read`;
  }
}

/** One line per rejection, at most `MAX_REJECTION_LINES`, then one count line (S3). */
function rejectionLines(subfolder: string, rejected: readonly Rejection[]): string[] {
  const lines = rejected
    .slice(0, MAX_REJECTION_LINES)
    .map((r) => `Resources: ${r.rel} skipped: ${r.reason}`);
  if (rejected.length > MAX_REJECTION_LINES) {
    lines.push(
      `Resources: ${subfolder}: ${rejected.length - MAX_REJECTION_LINES} more skipped files not listed`,
    );
  }
  return lines;
}

const looked = (scan: ScanResult) =>
  scan.accepted.length + scan.rejected.length + (scan.stop?.notRead ?? 0);

/**
 * Reads `settings.dir` (ADR 0035 C1, R12): unset or missing is `none` (a
 * missing folder in `replace` is an error, Gate 2 Q7); in `add` an empty
 * folder is `none` too, so the reader behaves exactly as before. A folder
 * that is not readable is an error with a fixed message. Bad files are
 * skipped and logged, never errors.
 */
export function loadResources(
  settings: ResourceSettings,
  bundled: readonly LibraryEntry[],
  fs: ScanFs = NODE_SCAN_FS,
): LoadOutcome {
  if (settings.dir === null) return { kind: 'none' };
  let rootReal: string | null;
  let bookScan: ScanResult;
  let fontScan: ScanResult;
  try {
    rootReal = resolveRoot(settings.dir, fs);
    if (rootReal === null) {
      return settings.mode === 'replace'
        ? { kind: 'error', problem: 'replace-missing' }
        : { kind: 'none' };
    }
    bookScan = scanSubfolder(rootReal, BOOK_SCAN, fs);
    fontScan = scanSubfolder(rootReal, FONT_SCAN, fs);
  } catch (err) {
    if (err instanceof ResourceFolderError) return { kind: 'error', problem: err.kind };
    throw err;
  }
  if (settings.mode === 'add' && looked(bookScan) === 0 && looked(fontScan) === 0) {
    return { kind: 'none' };
  }

  const validated = validateBooks(bookScan.accepted);
  // Distinct served names (L2): a clash rejects the later file, never the server.
  const seen = new Set<string>();
  const books: MountedBook[] = [];
  const rejected: Rejection[] = [...bookScan.rejected, ...validated.rejected];
  for (const book of validated.books) {
    if (seen.has(book.file)) {
      rejected.push({ rel: book.rel, reason: 'same content hash as another file' });
      continue;
    }
    seen.add(book.file);
    books.push(book);
  }
  rejected.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const merged = mergeLibrary(bundled, books, settings.mode);

  const fontsChecked = validateFonts(fontScan.accepted);
  const fonts = fontsChecked.fonts;
  const fontRejected = [...fontScan.rejected, ...fontsChecked.rejected].sort((a, b) =>
    a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0,
  );

  const notRead = bookScan.stop?.notRead ?? 0;
  const fontsNotRead = fontScan.stop?.notRead ?? 0;
  const booksSeen = books.length + rejected.length + notRead;
  const fontsSeen = fonts.length + fontRejected.length + fontsNotRead;
  const logs = [
    ...rejectionLines('books', rejected),
    ...(bookScan.stop === null ? [] : [stopLine('books', bookScan.stop)]),
    ...rejectionLines('fonts', fontRejected),
    ...(fontScan.stop === null ? [] : [stopLine('fonts', fontScan.stop)]),
    ...merged.overrides.map((o) => `Resources: ${o.rel} replaces the bundled book ${o.contentId}`),
    `Resources: ${books.length} of ${booksSeen} books and ${fonts.length} of ${fontsSeen} fonts loaded from ${settings.dir} (mode ${settings.mode})`,
  ].map(logLine);

  return {
    kind: 'loaded',
    mode: settings.mode,
    entries: merged.entries,
    books,
    fonts,
    counts: {
      mode: settings.mode,
      books: { loaded: books.length, rejected: rejected.length + notRead },
      fonts: { loaded: fonts.length, rejected: fontRejected.length + fontsNotRead },
    },
    logs,
  };
}
