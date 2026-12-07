import { afterEach, describe, expect, it } from 'vitest';
import { CONFIG_ELEMENT_ID, boot } from '../src/app/boot.js';
import { resolveEntry } from '../src/app/resolve-entry.js';
import type { FetchLike } from '../src/content/fetch-text.js';
import { createContentLoader } from '../src/content/loader.js';
import { readLibrarySource } from '../src/library/library-source.js';
import { LIBRARY_ELEMENT_ID } from '../src/library/runtime-index.js';
import type { LibraryEntry } from '../src/library/types.js';
import { testConfig } from './helpers/app.js';
import { docText, validDoc } from './helpers/content.js';

const VIRTUAL: LibraryEntry[] = [
  { contentId: 'samples/a', dir: 'ltr', title: 'A' },
  { contentId: 'samples/b', dir: 'rtl' },
];
const bundledText = (id: string) => docText({ ...validDoc(), contentId: id });
const VIRTUAL_LOADERS = {
  'samples/a': () => Promise.resolve(bundledText('samples/a')),
  'samples/b': () => Promise.resolve(bundledText('samples/b')),
};
const FILE = '0123456789abcdef0123456789abcdef';
const ORIGIN = 'https://reader.example.org';

function inject(id: string, text: string, type = 'application/json') {
  const script = document.createElement('script');
  script.id = id;
  script.type = type;
  script.textContent = text;
  document.head.append(script);
}

afterEach(() => {
  document.getElementById(LIBRARY_ELEMENT_ID)?.remove();
  document.getElementById(CONFIG_ELEMENT_ID)?.remove();
});

function source(fetchImpl?: FetchLike) {
  return readLibrarySource(document, VIRTUAL, VIRTUAL_LOADERS, {
    origin: ORIGIN,
    fetchTimeoutSeconds: 15,
    ...(fetchImpl ? { fetchImpl } : {}),
  });
}

const block = (entries: unknown[], mode = 'add') => JSON.stringify({ v: 1, mode, entries });

describe('readLibrarySource (#177, ADR 0035 A1, security S8)', () => {
  it('uses the build-time library when there is no block (unchanged path)', () => {
    const result = source();
    expect(result).toEqual({ entries: VIRTUAL, loaders: VIRTUAL_LOADERS, issue: null });
    expect(result.loaders).toBe(VIRTUAL_LOADERS);
  });

  it('uses the block: bundled loaders for bundled entries, same-origin fetches for mounted', async () => {
    inject(
      LIBRARY_ELEMENT_ID,
      block([
        { contentId: 'samples/a', dir: 'ltr', title: 'A' },
        { contentId: 'acme/x', dir: 'rtl', title: 'X', lang: 'he', file: FILE },
      ]),
    );
    const requested: string[] = [];
    const fetchImpl: FetchLike = (input, init) => {
      requested.push(input);
      expect(init.credentials).toBe('omit');
      expect(init.redirect).toBe('error');
      return Promise.resolve(new Response(bundledText('acme/x')));
    };
    const result = source(fetchImpl);
    expect(result.issue).toBeNull();
    expect(result.entries).toEqual([
      { contentId: 'samples/a', dir: 'ltr', title: 'A' },
      { contentId: 'acme/x', dir: 'rtl', title: 'X', lang: 'he' },
    ]);
    expect(Object.keys(result.loaders)).toEqual(['samples/a', 'acme/x']);
    expect(result.loaders['samples/a']).toBe(VIRTUAL_LOADERS['samples/a']);
    expect(await result.loaders['acme/x']!()).toBe(bundledText('acme/x'));
    expect(requested).toEqual([`${ORIGIN}/assets/books/${FILE}.json`]);
  });

  it('replace: a bundled book left out of the block has no loader and no route', async () => {
    inject(LIBRARY_ELEMENT_ID, block([{ contentId: 'acme/x', dir: 'ltr', file: FILE }], 'replace'));
    const result = source();
    expect(result.entries.map((e) => e.contentId)).toEqual(['acme/x']);
    const config = testConfig('library', 'on');
    const route = resolveEntry(
      config,
      { pathname: '/', search: '?book=samples%2Fa' },
      result.entries.map((e) => e.contentId),
    );
    expect(route).toMatchObject({ kind: 'book-not-found' });
    const loader = createContentLoader({
      bundled: result.loaders,
      config: { srcOrigins: [], fetchTimeoutSeconds: 15, srcMaxBytes: 5_242_880 },
    });
    expect(await loader.load({ kind: 'bundled', contentId: 'samples/a' })).toEqual({
      ok: false,
      error: { kind: 'not-found', contentId: 'samples/a' },
    });
  });

  it.each([
    ['not JSON', '{'],
    ['wrong version', JSON.stringify({ v: 2, mode: 'add', entries: [] })],
    ['unknown mode', block([], 'merge')],
    ['extra field', JSON.stringify({ v: 1, mode: 'add', entries: [], extra: 1 })],
    ['extra entry field', block([{ contentId: 'acme/x', dir: 'ltr', file: FILE, path: '/x' }])],
    ['16-hex file', block([{ contentId: 'acme/x', dir: 'ltr', file: '0123456789abcdef' }])],
    ['path in file', block([{ contentId: 'acme/x', dir: 'ltr', file: '../../etc/passwd' }])],
    ['bad content ID', block([{ contentId: '../x', dir: 'ltr', file: FILE }])],
    ['bad dir', block([{ contentId: 'acme/x', dir: 'auto', file: FILE }])],
    [
      'long title',
      block([{ contentId: 'acme/x', dir: 'ltr', title: 'x'.repeat(201), file: FILE }]),
    ],
    [
      'duplicate IDs',
      block([
        { contentId: 'acme/x', dir: 'ltr', file: FILE },
        { contentId: 'acme/x', dir: 'ltr', file: FILE },
      ]),
    ],
    ['bundled entry not in this build', block([{ contentId: 'samples/zzz', dir: 'ltr' }])],
    [
      'too many entries',
      block(
        Array.from({ length: 2001 }, (_, i) => ({ contentId: `a/b${i}`, dir: 'ltr', file: FILE })),
      ),
    ],
  ])('an invalid block (%s) is "not set up"', (_name, text) => {
    inject(LIBRARY_ELEMENT_ID, text);
    expect(source()).toEqual({ entries: [], loaders: {}, issue: 'config' });
  });

  it('a block with another type is "not set up"', () => {
    inject(LIBRARY_ELEMENT_ID, block([]), 'text/plain');
    expect(source().issue).toBe('config');
  });

  it('a failed mounted fetch rejects, which the loader maps to a retryable network error', async () => {
    inject(LIBRARY_ELEMENT_ID, block([{ contentId: 'acme/x', dir: 'ltr', file: FILE }]));
    const result = source(() => Promise.resolve(new Response('nope', { status: 500 })));
    const loader = createContentLoader({
      bundled: result.loaders,
      config: { srcOrigins: [], fetchTimeoutSeconds: 15, srcMaxBytes: 5_242_880 },
    });
    expect(await loader.load({ kind: 'bundled', contentId: 'acme/x' })).toEqual({
      ok: false,
      error: { kind: 'network' },
    });
  });

  it('a mounted file that holds another book is invalid content (L7)', async () => {
    inject(LIBRARY_ELEMENT_ID, block([{ contentId: 'acme/x', dir: 'ltr', file: FILE }]));
    const result = source(() => Promise.resolve(new Response(bundledText('acme/other'))));
    const loader = createContentLoader({
      bundled: result.loaders,
      config: { srcOrigins: [], fetchTimeoutSeconds: 15, srcMaxBytes: 5_242_880 },
    });
    expect(await loader.load({ kind: 'bundled', contentId: 'acme/x' })).toMatchObject({
      ok: false,
      error: { kind: 'invalid-content', code: 'invalid-content-id' },
    });
  });

  it('boot shows "not set up" for an invalid block even with a valid config', () => {
    inject(CONFIG_ELEMENT_ID, JSON.stringify(testConfig('library', 'on')));
    inject(LIBRARY_ELEMENT_ID, '{');
    const result = source();
    const booted = boot(document, ['en'], { pathname: '/', search: '' }, [], result.issue);
    expect(booted).toMatchObject({ config: null, configIssue: 'config', route: null });
    const fine = boot(document, ['en'], { pathname: '/', search: '' }, ['samples/a'], null);
    expect(fine.config).not.toBeNull();
  });
});
