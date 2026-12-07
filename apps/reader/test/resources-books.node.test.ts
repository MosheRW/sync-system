// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { buildLibraryIndex } from '../plugins/library.js';
import {
  type MountedBook,
  hash32,
  mergeLibrary,
  validateBooks,
} from '../server/resources/books.js';
import { BOOK_SCAN } from '../server/resources/limits.js';
import { resolveRoot, scanSubfolder } from '../server/resources/scan.js';
import type { LibraryEntry } from '../src/library/types.js';
import { bookV1, bookV2, makeResources } from './helpers/resources-fixture.js';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const file = (rel: string, text: string | Buffer) => ({
  rel,
  bytes: typeof text === 'string' ? Buffer.from(text, 'utf8') : text,
});

describe('validateBooks (ADR 0035 R7)', () => {
  it('accepts v1 and v2 books and builds the same entries as the build-time index', () => {
    const made = makeResources({
      'books/acme/one.json': bookV1('acme/one'),
      'books/acme/two.json': bookV2('acme/two'),
    });
    cleanups.push(made.cleanup);
    const scanned = scanSubfolder(resolveRoot(made.dir)!, BOOK_SCAN);
    const { books, rejected } = validateBooks(scanned.accepted);
    expect(rejected).toEqual([]);
    // The build-time plugin over the same files (books/ as its content dir).
    const built = buildLibraryIndex(`${made.dir}/books`);
    expect(books.map((b) => b.entry)).toEqual(built.entries);
    expect(books.map((b) => b.entry)).toEqual([
      { contentId: 'acme/one', dir: 'ltr', title: 'Book acme/one', lang: 'en' },
      { contentId: 'acme/two', dir: 'rtl', title: 'Verses acme/two', lang: 'he' },
    ]);
  });

  it('keeps the exact bytes and names them by 32 hex of their SHA-256 (L2)', () => {
    const text = `${String.fromCharCode(0xfeff)}${bookV1('acme/x')}`;
    const { books } = validateBooks([file('books/acme/x.json', text)]);
    const bytes = Buffer.from(text, 'utf8');
    expect(books[0]!.bytes.equals(bytes)).toBe(true);
    expect(books[0]!.file).toBe(createHash('sha256').update(bytes).digest('hex').slice(0, 32));
    expect(books[0]!.file).toMatch(/^[0-9a-f]{32}$/);
    expect(hash32(bytes)).toBe(books[0]!.file);
  });

  it('rejects each invalid file with its reason and keeps going', () => {
    const v1 = JSON.parse(bookV1('acme/bad')) as Record<string, unknown>;
    const { books, rejected } = validateBooks([
      file('books/acme/json.json', '{"schemaVersion": 1,'),
      file('books/acme/latin1.json', Buffer.from([0x7b, 0xe9, 0x7d])),
      file('books/acme/bad.json', JSON.stringify({ ...v1, extra: true })),
      file('books/acme/v9.json', JSON.stringify({ ...v1, schemaVersion: 9 })),
      file('books/acme/moved.json', bookV1('acme/elsewhere')),
      file('books/acme/ok.json', bookV1('acme/ok')),
    ]);
    expect(books.map((b) => b.rel)).toEqual(['books/acme/ok.json']);
    const reasons = Object.fromEntries(rejected.map((r) => [r.rel, r.reason]));
    expect(Object.keys(reasons)).toEqual([
      'books/acme/json.json',
      'books/acme/latin1.json',
      'books/acme/bad.json',
      'books/acme/v9.json',
      'books/acme/moved.json',
    ]);
    expect(reasons['books/acme/json.json']).toBe('not valid JSON or not UTF-8');
    expect(reasons['books/acme/latin1.json']).toBe('not valid JSON or not UTF-8');
    expect(reasons['books/acme/bad.json']).toMatch(/extra|unrecognized|key/i);
    expect(reasons['books/acme/v9.json']).toMatch(
      /^schema version 9 is outside the supported range/,
    );
    expect(reasons['books/acme/moved.json']).toBe('path must be books/acme/elsewhere.json');
  });
});

const bundled: LibraryEntry[] = [
  { contentId: 'samples/a', dir: 'ltr', title: 'A' },
  { contentId: 'samples/b', dir: 'rtl' },
];
const mounted = (contentId: string, file: string): MountedBook => ({
  rel: `books/${contentId}.json`,
  entry: { contentId, dir: 'ltr', title: `Mounted ${contentId}` },
  file,
  bytes: Buffer.from('{}'),
});

describe('mergeLibrary (ADR 0035, Gate 1 decisions 1 and 3)', () => {
  it('add: bundled first, a mounted ID replaces the bundled entry in place, logged', () => {
    const result = mergeLibrary(
      bundled,
      [mounted('acme/new', 'f'.repeat(32)), mounted('samples/b', 'e'.repeat(32))],
      'add',
    );
    expect(result.entries).toEqual([
      { contentId: 'samples/a', dir: 'ltr', title: 'A' },
      { contentId: 'samples/b', dir: 'ltr', title: 'Mounted samples/b', file: 'e'.repeat(32) },
      { contentId: 'acme/new', dir: 'ltr', title: 'Mounted acme/new', file: 'f'.repeat(32) },
    ]);
    expect(result.overrides).toEqual([{ rel: 'books/samples/b.json', contentId: 'samples/b' }]);
  });

  it('add with nothing mounted is the bundled library', () => {
    expect(mergeLibrary(bundled, [], 'add')).toEqual({ entries: bundled, overrides: [] });
  });

  it('replace: only the mounted books, no overrides', () => {
    const result = mergeLibrary(bundled, [mounted('samples/b', 'e'.repeat(32))], 'replace');
    expect(result.entries.map((e) => e.contentId)).toEqual(['samples/b']);
    expect(result.overrides).toEqual([]);
    expect(mergeLibrary(bundled, [], 'replace').entries).toEqual([]);
  });
});
