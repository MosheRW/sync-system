// @vitest-environment node
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { hash32 } from '../server/resources/books.js';
import { MAX_REJECTION_LINES } from '../server/resources/limits.js';
import { NODE_SCAN_FS, OPEN_FLAGS, type ScanFs } from '../server/resources/scan.js';
import { type RunIO, run } from '../server/run.js';
import { type RuntimeIndex, parseRuntimeIndex } from '../src/library/runtime-index.js';
import {
  type FixtureNode,
  POSIX,
  bookV1,
  bookV2,
  makeResources,
  woff2Like,
} from './helpers/resources-fixture.js';
import { makeDist } from './helpers/server.js';

/**
 * `run()` with a mounted folder (#177, ADR 0035): what the server serves,
 * logs and reports, and that nothing changes without a folder.
 */

const dist = makeDist([
  { contentId: 'samples/psalms-he', dir: 'rtl' },
  { contentId: 'samples/untitled', dir: 'ltr' },
]);
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});
afterAll(() => dist.cleanup());

function folder(nodes: Record<string, FixtureNode>): string {
  const made = makeResources(nodes);
  cleanups.push(made.cleanup);
  return made.dir;
}

interface Served {
  base: string;
  stderr: string;
  html: string;
  csp: string;
  health: string;
  close: () => Promise<void>;
}

async function start(env: Record<string, string>, io: Partial<RunIO> = {}) {
  let stderr = '';
  const result = await run(
    { PORT: '0', HOST: '127.0.0.1', ...env },
    { distDir: dist.dir, stderr: (t) => (stderr += t), stdout: () => undefined, ...io },
  );
  return { result, stderr: () => stderr };
}

async function serve(env: Record<string, string>, io: Partial<RunIO> = {}): Promise<Served> {
  const { result, stderr } = await start(env, io);
  if (!result.ok) throw new Error(`server did not start:\n${stderr()}`);
  const base = `http://127.0.0.1:${result.port}`;
  const page = await fetch(`${base}/`);
  return {
    base,
    stderr: stderr(),
    html: await page.text(),
    csp: page.headers.get('content-security-policy')!,
    health: await (await fetch(`${base}/health`)).text(),
    close: result.close,
  };
}

function libraryOf(html: string): RuntimeIndex | null {
  const match = /<script type="application\/json" id="reader-library">(.*?)<\/script>/s.exec(html);
  return match === null ? null : parseRuntimeIndex(JSON.parse(match[1]!));
}

describe('no folder: the reader behaves exactly as before (AC1)', () => {
  it('unset, missing and empty folders give the same page, health, CSP and files', async () => {
    const baseline = await serve({});
    await baseline.close();
    const empty = folder({ 'books/.keep': '', 'fonts/.keep': '' });
    for (const dir of [null, join(tmpdir(), 'reader-missing-177'), folder({}), empty]) {
      const s = await serve(dir === null ? {} : { READER_RESOURCES_DIR: dir });
      try {
        expect(s.html).toBe(baseline.html);
        expect(s.html).not.toContain('reader-library');
        expect(s.health).toBe(baseline.health);
        expect(s.health).not.toContain('resources');
        expect(s.csp).toBe(baseline.csp);
        expect(s.stderr).toBe('');
        expect((await fetch(`${s.base}/assets/books/x.json`)).status).toBe(404);
      } finally {
        await s.close();
      }
    }
  });
});

describe('mounted books (AC2, AC5, AC6)', () => {
  it('lists valid v1 and v2 books, serves their exact bytes, and reports the rest', async () => {
    const v1 = bookV1('acme/one');
    const v2 = bookV2('acme/two');
    const dir = folder({
      'books/acme/one.json': v1,
      'books/acme/two.json': v2,
      'books/acme/broken.json': '{',
      'books/acme/notes.txt': 'x',
    });
    const s = await serve({ READER_RESOURCES_DIR: dir });
    try {
      const library = libraryOf(s.html)!;
      expect(library.mode).toBe('add');
      expect(library.entries.map((e) => [e.contentId, e.file ?? null])).toEqual([
        ['samples/psalms-he', null],
        ['samples/untitled', null],
        ['acme/one', hash32(Buffer.from(v1))],
        ['acme/two', hash32(Buffer.from(v2))],
      ]);
      for (const [id, text] of [
        ['acme/one', v1],
        ['acme/two', v2],
      ] as const) {
        const file = library.entries.find((e) => e.contentId === id)!.file!;
        const response = await fetch(`${s.base}/assets/books/${file}.json`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
        expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
        expect(await response.text()).toBe(text);
      }
      expect(JSON.parse(s.health)).toMatchObject({
        status: 'ok',
        resources: {
          mode: 'add',
          books: { loaded: 2, rejected: 2 },
          fonts: { loaded: 0, rejected: 0 },
        },
      });
      const lines = s.stderr.split('\n').filter(Boolean);
      expect(lines.slice(0, 2)).toEqual([
        'Resources: books/acme/broken.json skipped: not valid JSON or not UTF-8',
        'Resources: books/acme/notes.txt skipped: not a .json file',
      ]);
      expect(lines).toHaveLength(3);
      expect(lines[2]).toMatch(/^Resources: 2 of 4 books and 0 of 0 fonts loaded from /);
      expect(s.health).not.toMatch(/acme|broken|notes/);
    } finally {
      await s.close();
    }
  });

  it('add: a mounted book with a bundled ID replaces it, logged (AC4)', async () => {
    const text = bookV1('samples/untitled', 'Mounted untitled');
    const s = await serve({
      READER_RESOURCES_DIR: folder({ 'books/samples/untitled.json': text }),
    });
    try {
      const entries = libraryOf(s.html)!.entries;
      expect(entries.map((e) => e.contentId)).toEqual(['samples/psalms-he', 'samples/untitled']);
      expect(entries[1]).toEqual({
        contentId: 'samples/untitled',
        dir: 'ltr',
        title: 'Mounted untitled',
        lang: 'en',
        file: hash32(Buffer.from(text)),
      });
      expect(s.stderr).toContain(
        'Resources: books/samples/untitled.json replaces the bundled book samples/untitled\n',
      );
    } finally {
      await s.close();
    }
  });

  it('replace: only the mounted books are listed (AC5)', async () => {
    const s = await serve({
      READER_RESOURCES_DIR: folder({ 'books/acme/one.json': bookV1('acme/one') }),
      READER_RESOURCES_MODE: 'replace',
    });
    try {
      const library = libraryOf(s.html)!;
      expect(library.mode).toBe('replace');
      expect(library.entries.map((e) => e.contentId)).toEqual(['acme/one']);
      expect(s.health).toContain('"resources":{"mode":"replace"');
    } finally {
      await s.close();
    }
  });

  it('READER_BOOK may name a mounted book; the error names mounted books too', async () => {
    const dir = folder({ 'books/acme/one.json': bookV1('acme/one') });
    const s = await serve({
      READER_RESOURCES_DIR: dir,
      READER_ENTRY: 'default-book',
      READER_BOOK: 'acme/one',
    });
    await s.close();
    const missing = await start({
      READER_RESOURCES_DIR: dir,
      READER_ENTRY: 'default-book',
      READER_BOOK: 'acme/two',
    });
    expect(missing.result).toEqual({ ok: false, exitCode: 1 });
    expect(missing.stderr()).toContain(
      'Config error: READER_BOOK "acme/two" is not a bundled or mounted book\n',
    );
  });
});

describe('folder-level problems (ADR 0035 R12, Gate 2 Q7)', () => {
  it('replace with a missing folder is a Startup error', async () => {
    const { result, stderr } = await start({
      READER_RESOURCES_DIR: join(tmpdir(), 'reader-missing-177'),
      READER_RESOURCES_MODE: 'replace',
    });
    expect(result).toEqual({ ok: false, exitCode: 1 });
    expect(stderr()).toBe(
      'Startup error: READER_RESOURCES_MODE is replace but READER_RESOURCES_DIR does not exist\n',
    );
  });

  it('replace with no valid book and the library on is the empty-library Config error', async () => {
    const { result, stderr } = await start({
      READER_RESOURCES_DIR: folder({ 'books/acme/bad.json': '{' }),
      READER_RESOURCES_MODE: 'replace',
    });
    expect(result).toEqual({ ok: false, exitCode: 1 });
    expect(stderr()).toContain(
      'Config error: READER_LIBRARY is on but the library is empty (add books to READER_RESOURCES_DIR or set READER_LIBRARY=off)\n',
    );
    expect(stderr()).toContain('Resources: books/acme/bad.json skipped:');
  });

  it('a root or subfolder that is a file is a Startup error with no file data', async () => {
    const dir = folder({ 'file.txt': 'secret-content', 'other/books': 'x' });
    const root = await start({ READER_RESOURCES_DIR: join(dir, 'file.txt') });
    expect(root.result).toEqual({ ok: false, exitCode: 1 });
    expect(root.stderr()).toBe(
      'Startup error: READER_RESOURCES_DIR is not a readable folder (check the mount and that uid 1000 can read it)\n',
    );
    const sub = await start({ READER_RESOURCES_DIR: join(dir, 'other') });
    expect(sub.result).toEqual({ ok: false, exitCode: 1 });
    expect(sub.stderr()).toBe(
      'Startup error: READER_RESOURCES_DIR books/ or fonts/ is not a readable folder\n',
    );
  });

  it('a mounted book or font at the path of a built file is a Startup error', async () => {
    const book = bookV1('acme/one');
    const font = woff2Like();
    const cases: Array<{ nodes: Record<string, FixtureNode>; built: string }> = [
      {
        nodes: { 'books/acme/one.json': book },
        built: `assets/books/${hash32(Buffer.from(book))}.json`,
      },
      {
        nodes: { 'fonts/My_Serif.woff2': font },
        built: `assets/fonts/mounted-400-${hash32(Buffer.from(font))}.woff2`,
      },
    ];
    for (const { nodes, built } of cases) {
      const clashing = makeDist();
      try {
        fs.mkdirSync(join(clashing.dir, built, '..'), { recursive: true });
        fs.writeFileSync(join(clashing.dir, built), 'built');
        const { result, stderr } = await start(
          { READER_RESOURCES_DIR: folder(nodes) },
          { distDir: clashing.dir },
        );
        expect(result).toEqual({ ok: false, exitCode: 1 });
        expect(stderr().split('\n').filter(Boolean).at(-1)).toBe(
          'Startup error: a mounted book or font has the path of a file in dist/ (rebuild the reader)',
        );
        expect(stderr()).not.toContain(built);
      } finally {
        clashing.cleanup();
      }
    }
  });

  it('lists every config problem when a resource setting is bad', async () => {
    const { result, stderr } = await start({
      READER_RESOURCES_DIR: 'relative',
      READER_ENTRY: 'nope',
    });
    expect(result).toEqual({ ok: false, exitCode: 1 });
    expect(stderr()).toBe(
      [
        'Config error: READER_ENTRY "nope" must be one of: library, error, default-book, single-book',
        'Config error: READER_RESOURCES_DIR "relative" must be an absolute path',
        '',
      ].join('\n'),
    );
  });
});

describe('read budgets and logs (S3, S6)', () => {
  it('600 invalid books: at most 500 opens and a bounded log', async () => {
    const nodes: Record<string, FixtureNode> = {};
    for (let i = 0; i < 600; i += 1) nodes[`books/ns/b${String(i).padStart(3, '0')}.json`] = '{';
    let opens = 0;
    const counting: ScanFs = {
      ...NODE_SCAN_FS,
      openSync: (path, flags) => {
        opens += 1;
        return fs.openSync(path, flags);
      },
    };
    const { result, stderr } = await start(
      { READER_RESOURCES_DIR: folder(nodes) },
      { resourcesFs: counting },
    );
    if (result.ok) await result.close();
    expect(opens).toBe(500);
    const lines = stderr().split('\n').filter(Boolean);
    // 100 file lines, one "more skipped" line, the limit line, the summary.
    expect(lines).toHaveLength(MAX_REJECTION_LINES + 3);
    expect(lines).toContain('Resources: books: 400 more skipped files not listed');
    expect(lines).toContain('Resources: books: limit reached (500 files), 100 more not read');
  });

  it('escapes control and bidi characters in a whole line, one line per file', async () => {
    const names = [
      'a\u202eb.json',
      'c\u200fd.json',
      ...(POSIX ? ['e\u001b[31mf.json', 'g\nh.json'] : []),
    ];
    const nodes: Record<string, FixtureNode> = {};
    for (const name of names) nodes[`books/ns/${name}`] = 'x';
    const { result, stderr } = await start({ READER_RESOURCES_DIR: folder(nodes) });
    if (result.ok) await result.close();
    const lines = stderr()
      .split('\n')
      .filter((l) => l.includes('skipped'));
    expect(lines).toHaveLength(names.length);
    for (const line of lines) {
      expect(line).not.toMatch(
        // eslint-disable-next-line no-control-regex
        /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069]/,
      );
      expect(Array.from(line).length).toBeLessThanOrEqual(120);
    }
    expect(lines).toContain('Resources: books/ns/a?b.json skipped: name not allowed');
  });
});

describe('read-only, startup-only (R1, S11, AC10, AC13)', () => {
  it('never calls a writing fs function and opens read-only', async () => {
    const allowed = new Set([
      'realpathSync',
      'lstatSync',
      'opendirSync',
      'openSync',
      'fstatSync',
      'statSync',
      'readSync',
      'closeSync',
    ]);
    const used = new Set<string>();
    const guarded = new Proxy(fs, {
      get(target, name: string) {
        if (!allowed.has(name)) throw new Error(`fs.${name} must not be used on the mount`);
        used.add(name);
        if (name === 'openSync') {
          return (path: string, flags: number) => {
            expect(flags).toBe(OPEN_FLAGS);
            return fs.openSync(path, flags);
          };
        }
        return Reflect.get(target, name) as unknown;
      },
    }) as unknown as ScanFs;
    const s = await serve(
      { READER_RESOURCES_DIR: folder({ 'books/acme/one.json': bookV1('acme/one') }) },
      { resourcesFs: guarded },
    );
    await s.close();
    expect(used.has('openSync')).toBe(true);
  });

  it('serves what it read at startup; a change needs a restart (AC13)', async () => {
    const dir = folder({ 'books/acme/one.json': bookV1('acme/one', 'First') });
    const s = await serve({ READER_RESOURCES_DIR: dir });
    try {
      const file = libraryOf(s.html)!.entries.find((e) => e.contentId === 'acme/one')!.file!;
      fs.writeFileSync(join(dir, 'books', 'acme', 'one.json'), bookV1('acme/one', 'Second'));
      fs.writeFileSync(join(dir, 'books', 'acme', 'new.json'), bookV1('acme/new'));
      expect(await (await fetch(`${s.base}/assets/books/${file}.json`)).text()).toBe(
        bookV1('acme/one', 'First'),
      );
      const again = await (await fetch(`${s.base}/`)).text();
      expect(libraryOf(again)!.entries.map((e) => e.title)).not.toContain('Second');
    } finally {
      await s.close();
    }
    const restarted = await serve({ READER_RESOURCES_DIR: dir });
    try {
      const entries = libraryOf(restarted.html)!.entries;
      expect(entries.find((e) => e.contentId === 'acme/one')?.title).toBe('Second');
      expect(entries.map((e) => e.contentId)).toContain('acme/new');
    } finally {
      await restarted.close();
    }
  });
});

describe('CSP and headers do not change with a mounted folder (AC12, S10)', () => {
  it.each(['self', 'google', 'system'])('READER_FONTS=%s', async (mode) => {
    const plain = await serve({ READER_FONTS: mode });
    await plain.close();
    const mounted = await serve({
      READER_FONTS: mode,
      READER_RESOURCES_DIR: folder({
        'books/acme/one.json': bookV1('acme/one'),
        'fonts/My_Serif-700.woff2': woff2Like(),
      }),
    });
    try {
      expect(mounted.csp).toBe(plain.csp);
      const file = libraryOf(mounted.html)!.entries.find((e) => e.contentId === 'acme/one')!.file!;
      const response = await fetch(`${mounted.base}/assets/books/${file}.json`);
      expect(response.headers.get('content-security-policy')).toBe(plain.csp);
    } finally {
      await mounted.close();
    }
  });
});

function stylesheetOf(html: string): string | null {
  return /href="(\/assets\/fonts\/fonts-[0-9a-f]{16}\.css)"/.exec(html)?.[1] ?? null;
}

describe('mounted fonts (AC11, ADR 0035 D1, Gate 2 Q8)', () => {
  const fonts = () =>
    folder({
      'fonts/My_Serif-700.woff2': woff2Like(),
      'fonts/My_Serif.woff2': woff2Like(96),
      'fonts/bad!.woff2': woff2Like(),
      'fonts/OFL.txt': 'licence text from the host',
    });

  it('self: registered, served from the reader, selectable by role', async () => {
    const s = await serve({ READER_RESOURCES_DIR: fonts(), READER_FONT_READING: 'My Serif' });
    try {
      const css = await (await fetch(`${s.base}${stylesheetOf(s.html)!}`)).text();
      const urls = [...css.matchAll(/url\("(\/assets\/fonts\/mounted-[^"]+)"\)/g)].map(
        (m) => m[1]!,
      );
      expect(urls).toHaveLength(2);
      for (const url of urls) {
        const response = await fetch(`${s.base}${url}`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('font/woff2');
        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      }
      expect(css).toContain('--font-reading: "My Serif"');
      expect(css).toContain("Operator-provided fonts: licensing is the operator's responsibility.");
      expect(css).not.toContain('licence text from the host');
      expect(css).not.toContain('bad');
      expect(s.html).not.toContain('My_Serif');
      expect(s.html).not.toContain('My Serif');
      expect(JSON.parse(s.health)).toMatchObject({
        resources: { fonts: { loaded: 2, rejected: 2 } },
      });
      expect(s.stderr).toContain('Resources: fonts/OFL.txt skipped: not a .woff2 file\n');
      expect(s.stderr).toContain('Resources: fonts/bad!.woff2 skipped: name not allowed\n');
      expect(s.stderr).toMatch(/Resources: 0 of 0 books and 2 of 4 fonts loaded from /);
    } finally {
      await s.close();
    }
  });

  it('self: replacing a bundled family is logged', async () => {
    const s = await serve({
      READER_RESOURCES_DIR: folder({ 'fonts/Noto_Sans_Hebrew.woff2': woff2Like() }),
    });
    try {
      expect(s.stderr).toContain(
        'Resources: fonts/Noto_Sans_Hebrew.woff2 replaces the bundled font family Noto Sans Hebrew\n',
      );
    } finally {
      await s.close();
    }
  });

  it('google: mounted names never reach the Google URL', async () => {
    const s = await serve({
      READER_FONTS: 'google',
      READER_RESOURCES_DIR: fonts(),
      READER_FONT_UI: 'My Serif',
    });
    try {
      const google = /href="(https:\/\/fonts\.googleapis\.com[^"]+)"/.exec(s.html)![1]!;
      expect(google).not.toMatch(/My/);
      const css = await (await fetch(`${s.base}${stylesheetOf(s.html)!}`)).text();
      expect(css.match(/@font-face/g)).toHaveLength(2);
    } finally {
      await s.close();
    }
  });

  it('system: mounted fonts are not used or served; roles only warn', async () => {
    const s = await serve({
      READER_FONTS: 'system',
      READER_RESOURCES_DIR: fonts(),
      READER_FONT_UI: 'Nothing Like This',
    });
    try {
      expect(s.html).not.toContain('/assets/fonts/');
      expect(s.stderr).toContain('Resources: READER_FONTS=system, 2 mounted fonts not used\n');
      expect(s.stderr).toContain(
        'Warning: READER_FONT_UI is set but READER_FONTS is system, which uses no web fonts\n',
      );
    } finally {
      await s.close();
    }
  });

  it('a role naming no known family is a Config error', async () => {
    const { result, stderr } = await start({
      READER_RESOURCES_DIR: fonts(),
      READER_FONT_UI: 'Unknown Sans',
      READER_FONT_READING: 'My Serif',
    });
    expect(result).toEqual({ ok: false, exitCode: 1 });
    expect(stderr()).toContain(
      'Config error: READER_FONT_UI "Unknown Sans" is not a bundled or mounted font family\n',
    );
    expect(stderr()).not.toContain('READER_FONT_READING "My Serif"');
    const noMount = await start({ READER_FONT_READING: 'My Serif' });
    expect(noMount.result).toEqual({ ok: false, exitCode: 1 });
    expect(noMount.stderr()).toBe(
      'Config error: READER_FONT_READING "My Serif" is not a bundled or mounted font family\n',
    );
  });

  it('a bundled family name in a role works without a mount', async () => {
    const s = await serve({ READER_FONT_READING: 'Noto Sans Hebrew' });
    try {
      const css = await (await fetch(`${s.base}${stylesheetOf(s.html)!}`)).text();
      expect(css).toContain('--font-reading: "Noto Sans Hebrew"');
    } finally {
      await s.close();
    }
  });
});
