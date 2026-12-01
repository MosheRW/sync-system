// node scripts/release/same-content.ts <oldDir> <newDir> (#139, ADR 0029 D2
// option C). The Node image bump runs it in a container of the OLD pinned
// image (`--network none`, read-only mounts), after one step 2 run on the old
// digest (<oldDir>) and two on the new one (<newDir>). It checks that both
// folders hold the same packed content: per published tarball, the same entry
// paths, the same entry types and the same sha512 per file. Gzip bytes are
// not compared, so a new zlib (ADR 0020) does not fail it.
//
// Scope (security M1): a regression check that the new image packs the same
// content. It is not a defence against a hostile image: `readTarball` is a
// minimal reader (no pax size/linkpath, no header checksum, no linkname), so
// a crafted tarball could read as identical here and differently to npm. The
// provenance checks of the pinned image stay the tamper defence.
//
// Mode bits and mtimes are not compared: `readTarball` does not parse them,
// and pnpm normalises them. `lib.ts` is not changed.
//
// Node built-ins only, no network, writes nothing. Every error fails the
// check (exit 1, no `same-content: ok`). File names are never taken from a
// directory listing: they are `tarballName(pkg.name, version)` for
// `PUBLISHED`, with each version from `packages/*/package.json`.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { PUBLISHED, readManifest, readTarball, tarballName, type TarEntry } from './lib.ts';

/** A tarball larger than this is not read (C10). */
export const MAX_TARBALL_BYTES = 20 * 1024 * 1024;

/** Bounded decompress before `readTarball` (L4, C5). */
export const MAX_UNPACKED_BYTES = 256 * 1024 * 1024;

export const INTEGRITY_FILE = 'INTEGRITY.txt';

/** Exact `x.y.z`, checked before a version goes into a file name (C3). */
const VERSION = /^\d+\.\d+\.\d+$/;

/** No control characters in an entry path (C4). */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f]/;

/** Thrown for every problem that stops the check of one tarball or folder. */
export class ContentError extends Error {
  override name = 'ContentError';
}

export interface ContentEntry {
  /** '0' regular file or '5' directory (C2). */
  type: string;
  /** base64 sha512 of the entry's content. */
  sha512: string;
}

/** Escaped for printing, so tar-controlled bytes reach no terminal (C9). */
function show(text: string): string {
  return JSON.stringify(text);
}

/**
 * The content of one tarball by path. Fails on an entry type other than
 * file (`0`) or directory (`5`) (C2), a path with a control character (C4),
 * and a duplicate path (C12).
 */
export function contentEntries(entries: readonly TarEntry[]): Map<string, ContentEntry> {
  const map = new Map<string, ContentEntry>();
  for (const entry of entries) {
    if (CONTROL.test(entry.path)) {
      throw new ContentError(`${show(entry.path)}: path has a control character`);
    }
    if (entry.type !== '0' && entry.type !== '5') {
      throw new ContentError(`${show(entry.path)}: entry type ${show(entry.type)} is not 0 or 5`);
    }
    if (map.has(entry.path)) throw new ContentError(`${show(entry.path)}: duplicate path`);
    map.set(entry.path, {
      type: entry.type,
      sha512: createHash('sha512').update(entry.content).digest('base64'),
    });
  }
  return map;
}

/**
 * `content-sha512-<base64>` over the entries sorted by path, one
 * `JSON.stringify([type, path, sha512])` line each (unambiguous, C4).
 */
export function contentDigest(map: ReadonlyMap<string, ContentEntry>): string {
  const lines = [...map.keys()]
    .sort()
    .map((path) => {
      const entry = map.get(path) as ContentEntry;
      return JSON.stringify([entry.type, path, entry.sha512]);
    })
    .join('\n');
  return `content-sha512-${createHash('sha512').update(lines).digest('base64')}`;
}

/** Every difference between two tarballs' content, by path (C12). */
export function compareContent(
  file: string,
  before: ReadonlyMap<string, ContentEntry>,
  after: ReadonlyMap<string, ContentEntry>,
): string[] {
  const problems: string[] = [];
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort();
  for (const path of paths) {
    const old = before.get(path);
    const now = after.get(path);
    if (now === undefined) problems.push(`${file}: ${show(path)}: missing in the new build`);
    else if (old === undefined) problems.push(`${file}: ${show(path)}: extra in the new build`);
    else if (old.type !== now.type) {
      problems.push(`${file}: ${show(path)}: type differs (${old.type} -> ${now.type})`);
    } else if (old.sha512 !== now.sha512) problems.push(`${file}: ${show(path)}: content differs`);
  }
  return problems;
}

/**
 * The tarball names step 2 writes: `tarballName(pkg.name, version)` per
 * published package. Throws for a version that is not `x.y.z` or a name with
 * a path part (C3). `version` is for tests; it defaults to the repo manifests.
 */
export function expectedTarballs(
  version: (dir: string) => unknown = (dir) => readManifest(dir).version,
): string[] {
  return PUBLISHED.map((pkg) => {
    const value = version(pkg.dir);
    if (typeof value !== 'string' || !VERSION.test(value)) {
      throw new ContentError(`${pkg.dir}: version ${show(String(value))} is not x.y.z`);
    }
    const name = tarballName(pkg.name, value);
    if (basename(name) !== name || name.includes('..')) {
      throw new ContentError(`${show(name)}: not a plain file name`);
    }
    return name;
  });
}

/**
 * C10: `dir` is a real directory (not a symlink) holding exactly
 * `INTEGRITY.txt` and `tarballs`, each a regular file (not a symlink); each
 * tarball at most `MAX_TARBALL_BYTES`. `readdir` only finds extra names.
 */
export function checkDir(dir: string, tarballs: readonly string[]): string[] {
  const label = show(dir);
  let stat;
  try {
    stat = lstatSync(dir);
  } catch {
    return [`${label}: not found`];
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) return [`${label}: not a directory`];
  const problems: string[] = [];
  const expected = [INTEGRITY_FILE, ...tarballs];
  for (const name of readdirSync(dir).sort()) {
    if (!expected.includes(name)) problems.push(`${label}: ${show(name)}: unexpected file`);
  }
  for (const name of expected) {
    let entry;
    try {
      entry = lstatSync(join(dir, name));
    } catch {
      problems.push(`${label}: ${name}: missing`);
      continue;
    }
    if (entry.isSymbolicLink() || !entry.isFile()) {
      problems.push(`${label}: ${name}: not a regular file`);
    } else if (name !== INTEGRITY_FILE && entry.size > MAX_TARBALL_BYTES) {
      problems.push(`${label}: ${name}: larger than ${MAX_TARBALL_BYTES} bytes`);
    }
  }
  return problems;
}

/** Reads one tarball's content, with the size cap and a bounded gunzip (C5, C10). */
function readContent(path: string): Map<string, ContentEntry> {
  const gz = readFileSync(path);
  if (gz.length > MAX_TARBALL_BYTES) throw new ContentError('larger than the size cap');
  gunzipSync(gz, { maxOutputLength: MAX_UNPACKED_BYTES });
  return contentEntries(readTarball(gz));
}

export interface SameContentResult {
  /** `<file> content-sha512-...` per tarball; only meaningful without problems. */
  lines: string[];
  problems: string[];
}

/**
 * Compares every expected tarball in `oldDir` and `newDir` and reports every
 * problem, never stopping at the first tarball (C12). Any error is a problem.
 */
export function sameContent(
  oldDir: string,
  newDir: string,
  tarballs: readonly string[],
): SameContentResult {
  const problems = [...checkDir(oldDir, tarballs), ...checkDir(newDir, tarballs)];
  if (problems.length > 0) return { lines: [], problems };
  const lines: string[] = [];
  for (const file of tarballs) {
    let before;
    let after;
    try {
      before = readContent(join(oldDir, file));
    } catch (error) {
      problems.push(`${file}: old build: ${show(message(error))}`);
    }
    try {
      after = readContent(join(newDir, file));
    } catch (error) {
      problems.push(`${file}: new build: ${show(message(error))}`);
    }
    if (before === undefined || after === undefined) continue;
    const differences = compareContent(file, before, after);
    problems.push(...differences);
    if (differences.length === 0) lines.push(`${file} ${contentDigest(after)}`);
  }
  return { lines, problems };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function main(argv: readonly string[]): number {
  if (argv.length !== 2) {
    console.error('usage: node scripts/release/same-content.ts <oldDir> <newDir>');
    return 1;
  }
  const [oldDir, newDir] = argv as [string, string];
  let result: SameContentResult;
  let tarballs: string[];
  try {
    tarballs = expectedTarballs();
    result = sameContent(oldDir, newDir, tarballs);
  } catch (error) {
    console.error(`same-content: ${show(message(error))}`);
    return 1;
  }
  if (result.problems.length === 0 && result.lines.length !== tarballs.length) {
    result.problems.push('not every tarball was compared');
  }
  if (result.problems.length > 0) {
    for (const problem of result.problems) console.error(`same-content: ${problem}`);
    console.error('same-content: the new image changes what is packed; stop the bump and review');
    return 1;
  }
  for (const line of result.lines) console.log(line);
  console.log('same-content: ok');
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
