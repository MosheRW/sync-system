// @vitest-environment node
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BOOK_BUDGET, BOOK_SCAN, FONT_SCAN, type ReadBudget } from '../server/resources/limits.js';
import {
  NODE_SCAN_FS,
  OPEN_FLAGS,
  ResourceFolderError,
  type ScanFs,
  isContained,
  resolveRoot,
  scanSubfolder,
} from '../server/resources/scan.js';
import {
  type FixtureNode,
  POSIX,
  bookV1,
  makeResources,
  woff2Like,
} from './helpers/resources-fixture.js';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function tree(nodes: Record<string, FixtureNode>): string {
  const made = makeResources(nodes);
  cleanups.push(made.cleanup);
  return resolveRoot(made.dir)!;
}

const books = (root: string, fsImpl?: ScanFs, budget?: Partial<ReadBudget>) =>
  scanSubfolder(
    root,
    budget === undefined ? BOOK_SCAN : { ...BOOK_SCAN, budget: { ...BOOK_BUDGET, ...budget } },
    fsImpl,
  );

const reasons = (result: { rejected: Array<{ rel: string; reason: string }> }) =>
  Object.fromEntries(result.rejected.map((r) => [r.rel, r.reason]));

/** A spy over the real fs: counts opens and fails on any call that could write (S11). */
function spyFs(overrides: Partial<ScanFs> = {}): ScanFs & { opens: string[]; flags: number[] } {
  const opens: string[] = [];
  const flags: number[] = [];
  const base: ScanFs = {
    ...NODE_SCAN_FS,
    realpathSync: (p) => fs.realpathSync(p),
    lstatSync: (p) => fs.lstatSync(p),
    opendirSync: (p) => fs.opendirSync(p),
    fstatSync: (fd) => fs.fstatSync(fd),
    statSync: (p) => fs.statSync(p),
    readSync: (fd, b, o, l, pos) => fs.readSync(fd, b, o, l, pos),
    closeSync: (fd) => fs.closeSync(fd),
    openSync: (p, f) => {
      opens.push(p);
      flags.push(f);
      return fs.openSync(p, f);
    },
    ...overrides,
  };
  return Object.assign(base, { opens, flags });
}

describe('resolveRoot', () => {
  it('returns null for a missing folder', () => {
    expect(resolveRoot(join(tmpdir(), 'reader-no-such-folder-177'))).toBeNull();
  });

  it('refuses a file as the root', () => {
    const made = makeResources({ 'file.txt': 'x' });
    cleanups.push(made.cleanup);
    expect(() => resolveRoot(join(made.dir, 'file.txt'))).toThrow(ResourceFolderError);
  });
});

describe('isContained (S1)', () => {
  it('needs the separator after the root', () => {
    expect(isContained(`${sep}resources`, `${sep}resources`)).toBe(true);
    expect(isContained(`${sep}resources`, `${sep}resources${sep}books`)).toBe(true);
    expect(isContained(`${sep}resources`, `${sep}resources-evil${sep}x`)).toBe(false);
    expect(isContained(`${sep}resources`, `${sep}etc${sep}passwd`)).toBe(false);
  });
});

describe('scanSubfolder: shape and names (R3, R6)', () => {
  it('reads books two levels deep, sorted, skipping dotfiles silently', () => {
    const root = tree({
      'books/zeta/b.json': bookV1('zeta/b'),
      'books/acme/x.json': bookV1('acme/x'),
      'books/acme/a.json': bookV1('acme/a'),
      'books/acme/.hidden.json': 'x',
      'books/.git/config': 'x',
      'books/acme/deeper/y.json': bookV1('acme/y'),
    });
    const result = books(root);
    expect(result.present).toBe(true);
    expect(result.accepted.map((f) => f.rel)).toEqual([
      'books/acme/a.json',
      'books/acme/x.json',
      'books/zeta/b.json',
    ]);
    expect(result.accepted[0]!.bytes.toString('utf8')).toBe(bookV1('acme/a'));
    // No recursion past the fixed depth.
    expect(reasons(result)).toEqual({ 'books/acme/deeper': 'not a regular file' });
    expect(result.stop).toBeNull();
  });

  it('is not present when the subfolder is missing', () => {
    const root = tree({ 'fonts/A.woff2': woff2Like() });
    expect(books(root)).toEqual({ present: false, accepted: [], rejected: [], stop: null });
  });

  it('refuses a subfolder that is a file (Startup error)', () => {
    const root = tree({ books: 'not a folder' });
    expect(() => books(root)).toThrow(ResourceFolderError);
  });

  it('rejects names that are not content-ID parts or not .json', () => {
    const root = tree({
      'books/%2e%2e/x.json': bookV1('x/x'),
      'books/Other/x.json': bookV1('other/x'),
      'books/acme/Upper.json': 'x',
      'books/acme/sp ace.json': 'x',
      'books/acme/x.txt': 'x',
      'books/acme/x.JSON': 'x',
      'books/acme/-x.json': 'x',
      'books/loose.json': bookV1('acme/loose'),
      ...(POSIX ? { 'books/acme/a\\b.json': 'x', 'books/acme/c\nd.json': 'x' } : {}),
    });
    const result = books(root);
    expect(result.accepted).toEqual([]);
    expect(reasons(result)).toEqual({
      'books/%2e%2e': 'name not allowed',
      'books/Other': 'name not allowed',
      'books/acme/Upper.json': 'name not allowed',
      'books/acme/sp ace.json': 'name not allowed',
      'books/acme/x.txt': 'not a .json file',
      'books/acme/x.JSON': 'not a .json file',
      'books/acme/-x.json': 'name not allowed',
      'books/loose.json': 'not a folder',
      ...(POSIX
        ? { 'books/acme/a\\b.json': 'name not allowed', 'books/acme/c\nd.json': 'name not allowed' }
        : {}),
    });
  });

  it('reads fonts one level deep with the font name rule', () => {
    const root = tree({
      'fonts/My_Serif-700.woff2': woff2Like(),
      'fonts/My Serif.woff2': woff2Like(),
      'fonts/bad-name!.woff2': woff2Like(),
      'fonts/font.ttf': 'x',
      'fonts/sub/A.woff2': woff2Like(),
      'fonts/OFL.txt': 'licence',
    });
    const result = scanSubfolder(root, FONT_SCAN);
    expect(result.accepted.map((f) => f.rel)).toEqual([
      'fonts/My Serif.woff2',
      'fonts/My_Serif-700.woff2',
    ]);
    expect(reasons(result)).toEqual({
      'fonts/bad-name!.woff2': 'name not allowed',
      'fonts/font.ttf': 'not a .woff2 file',
      'fonts/sub': 'not a regular file',
      'fonts/OFL.txt': 'not a .woff2 file',
    });
  });
});

describe.skipIf(!POSIX)('scanSubfolder: symlinks and special files (F2, S1, S5)', () => {
  it('refuses every symlink: out of the folder, to a sibling, to the parent, and inside', () => {
    const sibling = makeResources({ 'acme/x.json': bookV1('acme/x') });
    cleanups.push(sibling.cleanup);
    const root = tree({
      'books/acme/host.json': { symlink: '/etc/hostname' },
      'books/acme/inside.json': { symlink: 'real.json' },
      'books/acme/real.json': bookV1('acme/real'),
      'books/acme/parent.json': { symlink: '../../..' },
      'books/sibling': { symlink: join(sibling.dir, 'acme') },
    });
    const result = books(root);
    expect(result.accepted.map((f) => f.rel)).toEqual(['books/acme/real.json']);
    expect(reasons(result)).toEqual({
      'books/acme/host.json': 'symlink not allowed',
      'books/acme/inside.json': 'symlink not allowed',
      'books/acme/parent.json': 'symlink not allowed',
      'books/sibling': 'symlink not allowed',
    });
  });

  it('refuses a symlinked subfolder (Startup error)', () => {
    const other = makeResources({ 'acme/x.json': bookV1('acme/x') });
    cleanups.push(other.cleanup);
    const root = tree({ books: { symlink: other.dir } });
    expect(() => books(root)).toThrow(ResourceFolderError);
  });

  it('rejects a FIFO without blocking', { timeout: 5_000 }, () => {
    const root = tree({ 'books/acme/pipe.json': { fifo: true }, 'fonts/P.woff2': { fifo: true } });
    expect(reasons(books(root))).toEqual({ 'books/acme/pipe.json': 'not a regular file' });
    expect(reasons(scanSubfolder(root, FONT_SCAN))).toEqual({
      'fonts/P.woff2': 'not a regular file',
    });
  });

  it('scans a read-only tree (works with :ro, R1)', () => {
    const made = makeResources({ 'books/acme/x.json': bookV1('acme/x') });
    cleanups.push(() => {
      fs.chmodSync(join(made.dir, 'books', 'acme'), 0o755);
      fs.chmodSync(join(made.dir, 'books'), 0o755);
      made.cleanup();
    });
    fs.chmodSync(join(made.dir, 'books', 'acme', 'x.json'), 0o444);
    fs.chmodSync(join(made.dir, 'books', 'acme'), 0o555);
    fs.chmodSync(join(made.dir, 'books'), 0o555);
    const result = books(resolveRoot(made.dir)!);
    expect(result.accepted.map((f) => f.rel)).toEqual(['books/acme/x.json']);
  });
});

describe('scanSubfolder: open, then verify the descriptor (S2)', () => {
  it('opens read-only with no write flag, and closes every descriptor', () => {
    const root = tree({ 'books/acme/x.json': bookV1('acme/x'), 'books/acme/y.json': '{' });
    const closed: number[] = [];
    const spy = spyFs({ closeSync: (fd) => (closed.push(fd), fs.closeSync(fd)) });
    books(root, spy);
    expect(spy.opens).toHaveLength(2);
    for (const flag of spy.flags) {
      expect(flag).toBe(OPEN_FLAGS);
      expect(flag & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT)).toBe(0);
    }
    expect(closed).toHaveLength(2);
  });

  it('rejects a file whose descriptor is not the checked path (dev/ino swap)', () => {
    const root = tree({ 'books/acme/x.json': bookV1('acme/x') });
    const spy = spyFs({
      statSync: (p) => {
        const st = fs.statSync(p);
        return { dev: st.dev, ino: st.ino === 7 ? 8 : 7 };
      },
    });
    expect(reasons(books(root, spy))).toEqual({ 'books/acme/x.json': 'outside the folder' });
  });

  it('rejects a file whose real path is outside after the open (intermediate swap)', () => {
    const root = tree({ 'books/acme/x.json': bookV1('acme/x') });
    const spy = spyFs({
      realpathSync: (p) =>
        p.endsWith('x.json') ? join(tmpdir(), 'elsewhere', 'x.json') : fs.realpathSync(p),
    });
    expect(reasons(books(root, spy))).toEqual({ 'books/acme/x.json': 'outside the folder' });
  });

  it('maps ELOOP from O_NOFOLLOW to a symlink rejection', () => {
    const root = tree({ 'books/acme/x.json': bookV1('acme/x') });
    const spy = spyFs({
      openSync: () => {
        throw Object.assign(new Error('loop'), { code: 'ELOOP' });
      },
    });
    expect(reasons(books(root, spy))).toEqual({ 'books/acme/x.json': 'symlink not allowed' });
  });

  it('rejects a descriptor that is not a regular file', () => {
    const root = tree({ 'books/acme/x.json': bookV1('acme/x') });
    const spy = spyFs({
      fstatSync: (fd) => {
        const st = fs.fstatSync(fd);
        return { isFile: () => false, dev: st.dev, ino: st.ino };
      },
    });
    expect(reasons(books(root, spy))).toEqual({ 'books/acme/x.json': 'not a regular file' });
  });

  it('caps the read whatever fstat says: a 0-size file with more bytes is too large', () => {
    const root = tree({ 'books/acme/x.json': 'x' });
    let served = 0;
    const spy = spyFs({
      fstatSync: (fd) => {
        const st = fs.fstatSync(fd);
        return { isFile: () => true, dev: st.dev, ino: st.ino, size: 0 } as never;
      },
      // An endless file (like procfs): always fills the buffer.
      readSync: (_fd, buffer, offset, length) => {
        buffer.fill(0x61, offset, offset + length);
        served += length;
        return length;
      },
    });
    const result = books(root, spy, { fileBytes: 1000 });
    expect(reasons(result)).toEqual({ 'books/acme/x.json': 'larger than 1000 bytes' });
    expect(served).toBe(1001);
  });

  it('reports an unreadable file and keeps going', () => {
    const root = tree({ 'books/acme/a.json': '1', 'books/acme/b.json': '2' });
    const spy = spyFs({
      openSync: (p, f) => {
        if (p.endsWith('a.json')) throw Object.assign(new Error('no'), { code: 'EACCES' });
        return fs.openSync(p, f);
      },
    });
    const result = books(root, spy);
    expect(reasons(result)).toEqual({ 'books/acme/a.json': 'cannot be read' });
    expect(result.accepted.map((f) => f.rel)).toEqual(['books/acme/b.json']);
  });
});

describe('scanSubfolder: read budgets (R8, S3)', () => {
  it('rejects a book one byte over 5 MiB', () => {
    const root = tree({
      'books/acme/big.json': { sparse: BOOK_BUDGET.fileBytes + 1 },
      'books/acme/max.json': { sparse: BOOK_BUDGET.fileBytes },
    });
    const result = books(root);
    expect(reasons(result)).toEqual({ 'books/acme/big.json': 'larger than 5242880 bytes' });
    expect(result.accepted.map((f) => [f.rel, f.bytes.byteLength])).toEqual([
      ['books/acme/max.json', BOOK_BUDGET.fileBytes],
    ]);
  });

  it('opens 500 books at most; the 501st is counted, not read', () => {
    const nodes: Record<string, FixtureNode> = {};
    for (let i = 0; i < 501; i += 1) nodes[`books/ns/b${String(i).padStart(3, '0')}.json`] = '{}';
    const root = tree(nodes);
    const spy = spyFs();
    const result = books(root, spy);
    expect(result.accepted).toHaveLength(500);
    expect(spy.opens).toHaveLength(500);
    expect(result.stop).toEqual({ kind: 'files', cap: 500, notRead: 1 });
  });

  it('charges rejected files too: 600 invalid books give at most 500 opens', () => {
    const nodes: Record<string, FixtureNode> = {};
    for (let i = 0; i < 600; i += 1) nodes[`books/ns/b${String(i).padStart(3, '0')}.json`] = '{';
    const spy = spyFs();
    const result = books(tree(nodes), spy);
    // The scanner accepts bytes; the content check comes later (books.ts) and
    // cannot give the budget back.
    expect(spy.opens).toHaveLength(500);
    expect(result.stop).toEqual({ kind: 'files', cap: 500, notRead: 100 });
  });

  it('stops at the total byte budget, counting bytes read', () => {
    const root = tree({
      'books/ns/a.json': 'a'.repeat(40),
      'books/ns/b.json': 'b'.repeat(40),
      'books/ns/c.json': 'c'.repeat(40),
      'books/ns/d.json': 'd',
    });
    const spy = spyFs();
    const result = books(root, spy, { totalBytes: 100 });
    expect(result.accepted.map((f) => f.rel)).toEqual(['books/ns/a.json', 'books/ns/b.json']);
    expect(reasons(result)).toEqual({ 'books/ns/c.json': 'limit reached (100 bytes in total)' });
    expect(result.stop).toEqual({ kind: 'bytes', cap: 100, notRead: 1 });
    expect(spy.opens).toHaveLength(3);
  });

  it('charges the bytes of a read that fails partway', () => {
    const root = tree({
      'books/ns/a.json': 'a'.repeat(60),
      'books/ns/b.json': 'b'.repeat(40),
      'books/ns/c.json': 'c',
    });
    let failing = -1;
    let reads = 0;
    const spy = spyFs({
      openSync: (p, f) => {
        const fd = fs.openSync(p, f);
        if (p.endsWith('a.json')) failing = fd;
        return fd;
      },
      // a.json: the first read returns its 60 bytes, the next one fails (EIO).
      readSync: (fd, b, o, l, pos) => {
        if (fd === failing && (reads += 1) > 1) {
          throw Object.assign(new Error('io'), { code: 'EIO' });
        }
        return fs.readSync(fd, b, o, l, pos);
      },
      closeSync: (fd) => {
        if (fd === failing) failing = -1;
        fs.closeSync(fd);
      },
    });
    const result = books(root, spy, { totalBytes: 100 });
    // 60 + 40 bytes read: b.json fits, then the budget is spent.
    expect(reasons(result)).toEqual({
      'books/ns/a.json': 'cannot be read',
      'books/ns/c.json': 'limit reached (100 bytes in total)',
    });
    expect(result.accepted.map((f) => f.rel)).toEqual(['books/ns/b.json']);
    expect(result.stop).toEqual({ kind: 'bytes', cap: 100, notRead: 0 });
  });

  it('stops at the total byte budget with the real caps (sparse files)', () => {
    const nodes: Record<string, FixtureNode> = {};
    for (let i = 0; i < 7; i += 1)
      nodes[`books/ns/b${String(i).padStart(2, '0')}.json`] = {
        sparse: BOOK_BUDGET.fileBytes,
      };
    const result = books(tree(nodes));
    expect(result.accepted).toHaveLength(6);
    expect(result.stop).toEqual({ kind: 'bytes', cap: 33_554_432, notRead: 0 });
    expect(reasons(result)).toEqual({
      'books/ns/b06.json': 'limit reached (33554432 bytes in total)',
    });
  });

  it('caps fonts at 20 files', () => {
    const nodes: Record<string, FixtureNode> = {};
    for (let i = 0; i < 21; i += 1)
      nodes[`fonts/F${String(i).padStart(2, '0')}.woff2`] = woff2Like();
    const result = scanSubfolder(tree(nodes), FONT_SCAN);
    expect(result.accepted).toHaveLength(20);
    expect(result.stop).toEqual({ kind: 'files', cap: 20, notRead: 1 });
  });

  it('stops listing at the entries budget and skips the folder that overflows it', () => {
    const root = tree({
      'books/a/x.json': '1',
      'books/b/1.json': '1',
      'books/b/2.json': '2',
      'books/b/3.json': '3',
    });
    // 2 top-level entries + 1 in `a` = 3; `b` needs 3 more.
    const spy = spyFs();
    const result = books(root, spy, { entries: 4 });
    expect(result.accepted.map((f) => f.rel)).toEqual(['books/a/x.json']);
    expect(result.stop).toEqual({ kind: 'entries', cap: 4, notRead: 0 });
    expect(spy.opens).toHaveLength(1);
  });

  it('skips the whole subfolder when its top level overflows the entries budget', () => {
    const nodes: Record<string, FixtureNode> = {};
    for (let i = 0; i < 6; i += 1) nodes[`books/n${i}/x.json`] = '1';
    const spy = spyFs();
    const result = books(tree(nodes), spy, { entries: 5 });
    expect(result.accepted).toEqual([]);
    expect(result.stop?.kind).toBe('entries');
    expect(spy.opens).toEqual([]);
  });
});
