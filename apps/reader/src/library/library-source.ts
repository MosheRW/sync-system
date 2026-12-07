import { type FetchLike, fetchText } from '../content/fetch-text.js';
import type { BundledLoaders } from '../content/loader.js';
import { LIBRARY_ELEMENT_ID, MOUNTED_FILE_PATTERN, parseRuntimeIndex } from './runtime-index.js';
import type { LibraryEntry } from './types.js';

/**
 * Which books this page lists and how their text is loaded (ADR 0035 A1,
 * B1). Without a `#reader-library` block: the build-time library, as before.
 * With a valid block: its entries; bundled books keep their build-time
 * loaders, mounted ones are fetched from the reader's own origin at
 * `/assets/books/<file>.json`. An invalid block is "not set up" (S8).
 */

/** The cap of a mounted book (ADR 0035 limits: 5 MiB, as `?src`). */
export const MOUNTED_BOOK_MAX_BYTES = 5_242_880;

export interface LibrarySource {
  entries: LibraryEntry[];
  loaders: BundledLoaders;
  /** `config`: the block is present but invalid; the app shows "not set up". */
  issue: 'config' | null;
}

export interface LibrarySourceOptions {
  /** The page's origin (`location.origin`); mounted books are fetched from it only. */
  origin: string;
  /** `READER_FETCH_TIMEOUT_SECONDS`, from the injected config. */
  fetchTimeoutSeconds: number;
  fetchImpl?: FetchLike;
}

/** The server failed to deliver a mounted book; the loader maps it to `network` (retryable). */
export class MountedBookUnavailable extends Error {
  override readonly name = 'MountedBookUnavailable';
}

const INVALID: LibrarySource = { entries: [], loaders: {}, issue: 'config' };

/** Never throws. */
export function readLibrarySource(
  doc: Document,
  virtualEntries: readonly LibraryEntry[],
  virtualLoaders: BundledLoaders,
  options: LibrarySourceOptions,
): LibrarySource {
  const element = doc.getElementById(LIBRARY_ELEMENT_ID);
  if (element === null) {
    return { entries: [...virtualEntries], loaders: virtualLoaders, issue: null };
  }
  if (element.getAttribute('type') !== 'application/json') return INVALID;
  let index;
  try {
    index = parseRuntimeIndex(JSON.parse(element.textContent ?? ''));
  } catch {
    return INVALID;
  }
  if (index === null) return INVALID;

  const entries: LibraryEntry[] = [];
  const loaders: Record<string, () => Promise<string>> = {};
  for (const item of index.entries) {
    const entry: LibraryEntry = { contentId: item.contentId, dir: item.dir };
    if (item.title !== undefined) entry.title = item.title;
    if (item.lang !== undefined) entry.lang = item.lang;
    entries.push(entry);
    if (item.file === undefined) {
      // A bundled entry must be a book of this build.
      if (!Object.hasOwn(virtualLoaders, item.contentId)) return INVALID;
      loaders[item.contentId] = virtualLoaders[item.contentId]!;
      continue;
    }
    if (!MOUNTED_FILE_PATTERN.test(item.file)) return INVALID;
    const url = new URL(`/assets/books/${item.file}.json`, options.origin);
    loaders[item.contentId] = async () => {
      const result = await fetchText(url, {
        timeoutMs: options.fetchTimeoutSeconds * 1000,
        maxBytes: MOUNTED_BOOK_MAX_BYTES,
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });
      if (!result.ok) throw new MountedBookUnavailable(result.error.kind);
      return result.text;
    };
  }
  return { entries, loaders, issue: null };
}
