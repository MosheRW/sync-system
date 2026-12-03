// Unit tests of the Node image bump content check (#139, ADR 0029 D2 option C,
// security C2-C5, C9-C12). Run with Node's built-in runner:
// node --test "scripts/release/*.test.ts".
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it, type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import { PUBLISHED, readManifest, readTarball, tarballName, type TarEntry } from './lib.ts';
import {
  INTEGRITY_FILE,
  MAX_TARBALL_BYTES,
  checkDir,
  compareContent,
  contentDigest,
  contentEntries,
  expectedTarballs,
  main,
  sameContent,
} from './same-content.ts';

function header(name: string, type: string, size: number): Buffer {
  const block = Buffer.alloc(512);
  block.write(name, 0, 'utf8');
  block.write(size.toString(8).padStart(11, '0'), 124, 'latin1');
  block.write(type, 156, 'latin1');
  block.write('ustar\0', 257, 'latin1');
  return block;
}

interface Spec {
  path: string;
  type?: string;
  content?: string;
}

/** A gzip'd ustar file like `pnpm pack` writes, at the given gzip level. */
function tarball(specs: readonly Spec[], level = 9): Buffer {
  const parts: Buffer[] = [];
  for (const spec of specs) {
    const content = Buffer.from(spec.content ?? '');
    parts.push(header(spec.path, spec.type ?? '0', content.length));
    const padded = Buffer.alloc(Math.ceil(content.length / 512) * 512);
    content.copy(padded);
    parts.push(padded);
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts), { level });
}

const SPECS: Spec[] = [
  { path: 'package/package.json', content: '{"name":"x","version":"1.0.0"}' },
  { path: 'package/README.md', content: '# x\n'.repeat(200) },
  { path: 'package/dist/index.js', content: 'export const x = 1;\n'.repeat(300) },
];

function entries(specs: readonly Spec[]): TarEntry[] {
  return readTarball(tarball(specs));
}

const tmp: string[] = [];
after(() => {
  for (const dir of tmp) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'same-content-'));
  tmp.push(dir);
  return dir;
}

const NAMES = PUBLISHED.map((pkg) => tarballName(pkg.name, '1.0.0'));

/** A step 2 `out` folder: INTEGRITY.txt plus the three tarballs. */
function outDir(level: number, specs: readonly Spec[] = SPECS): string {
  const dir = tempDir();
  writeFileSync(join(dir, INTEGRITY_FILE), 'not read\n');
  for (const name of NAMES) writeFileSync(join(dir, name), tarball(specs, level));
  return dir;
}

function trySymlink(t: TestContext, target: string, path: string): boolean {
  try {
    symlinkSync(target, path);
    return true;
  } catch {
    t.skip('symlinks are not allowed on this host');
    return false;
  }
}

describe('contentEntries, contentDigest, compareContent', () => {
  it('ignores zlib-only differences (gzip level 1 vs 9)', () => {
    const fast = tarball(SPECS, 1);
    const best = tarball(SPECS, 9);
    assert.notDeepEqual(fast, best);
    const a = contentEntries(readTarball(fast));
    const b = contentEntries(readTarball(best));
    assert.equal(contentDigest(a), contentDigest(b));
    assert.match(contentDigest(a), /^content-sha512-[A-Za-z0-9+/]{86}==$/);
    assert.deepEqual(compareContent('a.tgz', a, b), []);
  });

  it('reports a changed file by path', () => {
    const a = contentEntries(entries(SPECS));
    const changed = SPECS.map((s) =>
      s.path === 'package/dist/index.js' ? { ...s, content: 'export const x = 2;\n' } : s,
    );
    const b = contentEntries(entries(changed));
    assert.notEqual(contentDigest(a), contentDigest(b));
    assert.deepEqual(compareContent('a.tgz', a, b), [
      'a.tgz: "package/dist/index.js": content differs',
    ]);
  });

  it('reports missing, extra and type-changed entries', () => {
    const a = contentEntries(entries([...SPECS, { path: 'package/dist/old.js' }]));
    const b = contentEntries(
      entries([
        ...SPECS.filter((s) => s.path !== 'package/README.md'),
        { path: 'package/README.md', type: '5' },
        { path: 'package/dist/new.js' },
      ]),
    );
    assert.deepEqual(compareContent('a.tgz', a, b), [
      'a.tgz: "package/README.md": type differs (0 -> 5)',
      'a.tgz: "package/dist/new.js": extra in the new build',
      'a.tgz: "package/dist/old.js": missing in the new build',
    ]);
  });

  it('fails on a duplicate path', () => {
    assert.throws(
      () => contentEntries(entries([...SPECS, { path: 'package/README.md', content: 'y' }])),
      /"package\/README\.md": duplicate path/,
    );
  });

  it('accepts only files and directories (C2)', () => {
    assert.throws(
      () => contentEntries(entries([...SPECS, { path: 'package/link', type: '2' }])),
      /"package\/link": entry type "2" is not 0 or 5/,
    );
    assert.throws(
      () => contentEntries(entries([...SPECS, { path: 'package/hard', type: '1' }])),
      /entry type "1"/,
    );
    assert.equal(contentEntries(entries([{ path: 'package/dist', type: '5' }])).size, 1);
  });

  it('rejects a path with a newline or another control character (C4)', () => {
    const entry = (path: string): TarEntry => ({ path, type: '0', content: Buffer.alloc(0) });
    assert.throws(() => contentEntries([entry('package/a\nb')]), /"package\/a\\nb": path has/);
    assert.throws(() => contentEntries([entry('package/\x1b[2Jx')]), /control character/);
    assert.throws(() => contentEntries([entry('package/\x7f')]), /control character/);
  });
});

describe('expectedTarballs', () => {
  it('names the three published tarballs from the repo versions', () => {
    assert.deepEqual(
      expectedTarballs(),
      PUBLISHED.map((pkg) => tarballName(pkg.name, String(readManifest(pkg.dir).version))),
    );
  });

  it('rejects a version that is not x.y.z (C3)', () => {
    for (const bad of ['../x', '1.0.0/../../x', '1.0.0-next.1', '', 1]) {
      assert.throws(() => expectedTarballs(() => bad), /is not x\.y\.z/);
    }
  });
});

describe('checkDir and sameContent', () => {
  it('passes two folders with the same content at different gzip levels', () => {
    const result = sameContent(outDir(1), outDir(9), NAMES);
    assert.deepEqual(result.problems, []);
    assert.equal(result.lines.length, 3);
    for (const [i, line] of result.lines.entries()) {
      assert.match(line, new RegExp(`^${NAMES[i]?.replaceAll('.', '\\.')} content-sha512-`));
    }
  });

  it('reports every tarball that differs, not only the first (C12)', () => {
    const changed = SPECS.map((s) => ({ ...s, content: `${s.content ?? ''}!` }));
    const result = sameContent(outDir(9), outDir(9, changed), NAMES);
    assert.equal(result.problems.length, 9);
    for (const name of NAMES) {
      assert.ok(result.problems.some((p) => p.startsWith(`${name}: `)));
    }
  });

  it('fails on a missing tarball', () => {
    const dir = outDir(9);
    rmSync(join(dir, NAMES[1] as string));
    assert.deepEqual(checkDir(dir, NAMES), [`${JSON.stringify(dir)}: ${NAMES[1]}: missing`]);
    assert.notDeepEqual(sameContent(outDir(9), dir, NAMES).problems, []);
  });

  it('fails on an extra file, with an escaped name (C9)', () => {
    const dir = outDir(9);
    writeFileSync(join(dir, 'extra.tgz'), '');
    assert.deepEqual(checkDir(dir, NAMES), [
      `${JSON.stringify(dir)}: "extra.tgz": unexpected file`,
    ]);
  });

  it('fails on an oversized tarball before reading it', () => {
    const dir = outDir(9);
    writeFileSync(join(dir, NAMES[0] as string), Buffer.alloc(MAX_TARBALL_BYTES + 1));
    assert.deepEqual(checkDir(dir, NAMES), [
      `${JSON.stringify(dir)}: ${NAMES[0]}: larger than ${MAX_TARBALL_BYTES} bytes`,
    ]);
  });

  it('fails on a symlinked tarball', (t) => {
    const dir = outDir(9);
    const other = outDir(9);
    const name = NAMES[2] as string;
    rmSync(join(dir, name));
    if (!trySymlink(t, join(other, name), join(dir, name))) return;
    assert.deepEqual(checkDir(dir, NAMES), [`${JSON.stringify(dir)}: ${name}: not a regular file`]);
  });

  it('fails on a symlinked or missing folder', (t) => {
    const missing = join(tempDir(), 'nope');
    assert.deepEqual(checkDir(missing, NAMES), [`${JSON.stringify(missing)}: not found`]);
    const link = join(tempDir(), 'link');
    if (!trySymlink(t, outDir(9), link)) return;
    assert.deepEqual(checkDir(link, NAMES), [`${JSON.stringify(link)}: not a directory`]);
  });

  it('fails closed on a tarball that does not unpack', () => {
    const dir = outDir(9);
    writeFileSync(join(dir, NAMES[0] as string), 'not gzip');
    const result = sameContent(outDir(9), dir, NAMES);
    assert.equal(result.problems.length, 1);
    assert.match(result.problems[0] as string, new RegExp(`^${NAMES[0]}: new build: `));
  });
});

describe('main', () => {
  it('needs exactly two arguments', (t) => {
    const errors = t.mock.method(console, 'error', () => undefined);
    assert.equal(main([]), 1);
    assert.equal(main(['a']), 1);
    assert.equal(main(['a', 'b', 'c']), 1);
    assert.match(String(errors.mock.calls[0]?.arguments[0]), /^usage: /);
  });

  it('never prints ok when a folder is wrong', (t) => {
    const logs = t.mock.method(console, 'log', () => undefined);
    t.mock.method(console, 'error', () => undefined);
    assert.equal(main([join(tempDir(), 'nope'), tempDir()]), 1);
    assert.equal(logs.mock.calls.length, 0);
  });
});
