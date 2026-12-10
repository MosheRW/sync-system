// @vitest-environment node
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, expectTypeOf, it } from 'vitest';
import {
  LibraryBuildError,
  buildLibraryIndex,
  libraryModuleSource,
  loadDevConfig,
  readerLibrary,
} from '../plugins/library.js';
import { parseContentText } from '../src/content/parse.js';
import type { LibraryEntry } from '../src/library/types.js';
import type { entries as virtualEntries } from 'virtual:reader-library';

const fixtures = join(import.meta.dirname, 'fixtures');
const samples = join(import.meta.dirname, '..', 'content');
const temp = mkdtempSync(join(tmpdir(), 'reader-library-'));

afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});

function problemsOf(dir: string): readonly string[] {
  try {
    buildLibraryIndex(dir);
  } catch (err) {
    if (err instanceof LibraryBuildError) return err.problems;
    throw err;
  }
  throw new Error('expected the index build to fail');
}

describe('buildLibraryIndex (AC38, AC39, ADR 0005 D1)', () => {
  it('lists every valid book with title, lang and effective direction', () => {
    expect(buildLibraryIndex(join(fixtures, 'library-valid')).entries).toEqual([
      { contentId: 'acme/arabic', title: 'كتاب عربي', lang: 'ar', dir: 'rtl' },
      { contentId: 'acme/english', title: 'An English Book', lang: 'en', dir: 'ltr' },
      { contentId: 'other/untitled', dir: 'ltr' },
    ]);
  });

  it('fails the build naming every invalid file and its reason', () => {
    const dir = join(temp, 'invalid');
    cpSync(join(fixtures, 'library-invalid'), dir, { recursive: true });
    writeFileSync(join(dir, 'acme', 'not-json.json'), '{ nope');
    const problems = problemsOf(dir);
    expect(problems).toEqual([
      'acme/broken.json: Page 2: has no blocks',
      'acme/not-json.json: not valid JSON (or not UTF-8)',
      'acme/wrong-id.json: contentId "acme/other" must match its path (acme/other.json)',
      'top.json: contentId "top/top" must match its path (top/top.json)',
    ]);
    expect(() => buildLibraryIndex(dir)).toThrow(/Invalid bundled content \(4\)/);
  });

  it('fails the build with a typed reason for malformed v2 files, never a crash (#123 L1)', () => {
    const dir = join(temp, 'invalid-v2');
    const v2 = (id: string, extra: Record<string, unknown>, blocks: unknown[]) =>
      JSON.stringify({ schemaVersion: 2, contentId: `v2/${id}`, ...extra, pages: [{ blocks }] });
    const write = (id: string, text: string) => {
      cpSync(join(fixtures, 'library-empty'), join(dir, 'v2'), { recursive: true });
      writeFileSync(join(dir, 'v2', `${id}.json`), text);
    };
    write('flags-number', v2('flags-number', { flags: 5 }, [{ text: 'a', when: 'x' }]));
    write('flag-string', v2('flag-string', { flags: ['x'] }, [{ text: 'a', when: 'x' }]));
    write('parts-string', v2('parts-string', {}, [{ type: 'verse', parts: 'ab' }]));
    write('unknown-when', v2('unknown-when', {}, [{ text: 'a', when: 'x' }]));
    const problems = problemsOf(dir);
    expect(problems).toEqual([
      'v2/flag-string.json: flag 1: flag must be an object, not a string',
      'v2/flags-number.json: flags must be a list, not a number',
      'v2/parts-string.json: Page 1, block 1: parts must be a list of two texts, not a string',
      'v2/unknown-when.json: Page 1, block 1: unknown flag "x"',
    ]);
  });

  it('returns no entries for an empty directory (the config decides, AC41)', () => {
    expect(buildLibraryIndex(join(fixtures, 'library-empty')).entries).toEqual([]);
  });

  it('validates the bundled samples (AC20)', () => {
    const { entries } = buildLibraryIndex(samples);
    expect(entries.map((e) => e.contentId)).toEqual([
      'samples/emphasis-mixed',
      'samples/layout-mixed',
      'samples/mixed-en-he',
      'samples/mixed-he-en',
      'samples/notes-mixed',
      'samples/pointed-he',
      'samples/pride-and-prejudice-en',
      'samples/psalms-he',
      'samples/repeat-he',
      'samples/sections-mixed',
      'samples/untitled',
      'samples/verses-he',
    ]);
    expect(entries.find((e) => e.contentId === 'samples/psalms-he')).toMatchObject({
      lang: 'he',
      dir: 'rtl',
    });
    expect(entries.find((e) => e.contentId === 'samples/untitled')).toEqual({
      contentId: 'samples/untitled',
      dir: 'ltr',
    });
  });
});

describe('the verse sample (#123 AC20)', () => {
  it('is a valid v2 book, listed with its language and direction', () => {
    const { entries } = buildLibraryIndex(samples);
    expect(entries.find((e) => e.contentId === 'samples/verses-he')).toEqual({
      contentId: 'samples/verses-he',
      title: 'תהילים: פסוקים',
      lang: 'he',
      dir: 'rtl',
    });
  });
});

describe('the repeat counter sample (#124 AC19)', () => {
  it('is a valid v2 book with two counted verses, one labelled', () => {
    const { entries } = buildLibraryIndex(samples);
    expect(entries.find((e) => e.contentId === 'samples/repeat-he')).toMatchObject({
      contentId: 'samples/repeat-he',
      lang: 'he',
      dir: 'rtl',
    });
    const result = parseContentText(
      readFileSync(join(samples, 'samples', 'repeat-he.json'), 'utf8'),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    const counted = result.document.pages.flatMap((page) =>
      page.blocks.filter((block) => 'repeat' in block && block.repeat !== undefined),
    );
    expect(counted.map((block) => ('repeat' in block ? block.repeat : 0))).toEqual([3, 7]);
    expect(counted.map((block) => ('label' in block ? block.label : undefined))).toEqual([
      'א',
      undefined,
    ]);
  });
});

describe('virtual:reader-library', () => {
  it('exports the entries and one lazy ?raw loader per book', () => {
    const source = libraryModuleSource(
      buildLibraryIndex(join(fixtures, 'library-valid')),
      '/content',
    );
    expect(source).toContain('export const entries = [{"contentId":"acme/arabic"');
    expect(source).toContain(
      '"acme/english": () => import("/content/acme/english.json?raw").then((m) => m.default),',
    );
  });

  it('is served by the plugin', () => {
    const plugin = readerLibrary({ contentDir: join(fixtures, 'library-valid') });
    const resolveId = plugin.resolveId as (id: string) => string | null;
    const load = plugin.load as (id: string) => string | null;
    const resolved = resolveId('virtual:reader-library');
    expect(resolved).toBe('\0virtual:reader-library');
    expect(load(resolved!)).toContain('export const loaders');
    expect(resolveId('other')).toBeNull();
  });
});

describe('dev and preview servers check the config (AC30)', () => {
  const index = buildLibraryIndex(join(fixtures, 'library-valid'));

  it('accepts a valid env', () => {
    expect(loadDevConfig({ READER_ENTRY: 'error' }, index).entry).toBe('error');
  });

  it('fails to start with a bad env, listing every problem', () => {
    expect(() => loadDevConfig({ READER_ENTRY: 'x', READER_UI_LANG: 'fr' }, index)).toThrow(
      /^Config error: READER_ENTRY "x"[^\n]*\nConfig error: READER_UI_LANG "fr"/,
    );
  });

  it('fails with the library on and zero books (AC41)', () => {
    const empty = buildLibraryIndex(join(fixtures, 'library-empty'));
    expect(() => loadDevConfig({}, empty)).toThrow(/no books are bundled/);
  });

  it('runs when the preview server starts', () => {
    const plugin = readerLibrary({
      contentDir: join(fixtures, 'library-valid'),
      env: { READER_ENTRY: 'nope' },
    });
    const hook = plugin.configurePreviewServer as (server: unknown) => void;
    expect(() => hook({ config: { root: '.', build: { outDir: 'dist' } } })).toThrow(
      /READER_ENTRY "nope"/,
    );
  });
});

describe('virtual module typing', () => {
  it('declares entries with exactly the LibraryEntry shape', () => {
    type Declared = (typeof virtualEntries)[number];
    expectTypeOf<Declared>().toEqualTypeOf<LibraryEntry>();
  });
});
