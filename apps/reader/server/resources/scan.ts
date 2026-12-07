import * as nodeFs from 'node:fs';
import { join, sep } from 'node:path';
import type { ReadBudget } from './limits.js';

/**
 * The safe reader of the host-mounted folder (ADR 0035 R1-R6, R8, security
 * S1-S5). Read-only by construction: `ScanFs` has no call that writes. The
 * folder is untrusted: names, bytes, symlinks, special files and timing are
 * controlled by whoever can write it on the host.
 *
 * - Every symlink is refused (`lstat`, Gate 2 F2), and every directory and
 *   file is also checked by real path against the root's real path (S1).
 * - Files: open with `O_NOFOLLOW | O_NONBLOCK`, then verify the descriptor
 *   (`fstat` is a regular file with the `dev`/`ino` of the contained real
 *   path), then read at most `cap + 1` bytes from it, never trusting
 *   `st.size` (S2, S5).
 * - Budgets: every file opened uses up the count and byte budgets, valid or
 *   not; directory listings stop at the entries budget (S3, L3).
 */

/** The `node:fs` calls the scanner uses; tests inject races and errors. */
export interface ScanFs {
  realpathSync(path: string): string;
  lstatSync(path: string): {
    isSymbolicLink(): boolean;
    isDirectory(): boolean;
    isFile(): boolean;
  };
  opendirSync(path: string): { readSync(): { name: string } | null; closeSync(): void };
  openSync(path: string, flags: number): number;
  fstatSync(fd: number): { isFile(): boolean; dev: number; ino: number };
  statSync(path: string): { dev: number; ino: number };
  readSync(fd: number, buffer: Buffer, offset: number, length: number, position: null): number;
  closeSync(fd: number): void;
}

export const NODE_SCAN_FS: ScanFs = nodeFs;

const { O_RDONLY } = nodeFs.constants;
// Undefined on Windows: there they count as 0 (symlink and FIFO tests run on POSIX).
const O_NOFOLLOW = (nodeFs.constants as Record<string, number | undefined>)['O_NOFOLLOW'] ?? 0;
const O_NONBLOCK = (nodeFs.constants as Record<string, number | undefined>)['O_NONBLOCK'] ?? 0;
/** The only flags a mounted file is ever opened with. */
export const OPEN_FLAGS = O_RDONLY | O_NOFOLLOW | O_NONBLOCK;

/** Fixed rejection reasons of the scanner (ADR 0035 log reasons). */
export const SCAN_REASONS = {
  symlink: 'symlink not allowed',
  outside: 'outside the folder',
  notRegular: 'not a regular file',
  notFolder: 'not a folder',
  unreadable: 'cannot be read',
  nameNotAllowed: 'name not allowed',
  tooLarge: (cap: number) => `larger than ${cap} bytes`,
  filesLimit: (cap: number) => `limit reached (${cap} files)`,
  bytesLimit: (cap: number) => `limit reached (${cap} bytes in total)`,
} as const;

export interface ScanSpec {
  /** The subfolder, also the first part of every relative path. */
  subfolder: 'books' | 'fonts';
  /** 2: `<subfolder>/<folder>/<file>`; 1: `<subfolder>/<file>` (R3: no recursion). */
  depth: 1 | 2;
  budget: Readonly<ReadBudget>;
  /** A rejection reason for a level-1 folder name of a depth-2 scan, or `null`. */
  checkFolder?: (name: string) => string | null;
  /** A rejection reason for a file name, or `null`. Checked before anything is opened. */
  checkFile: (name: string) => string | null;
}

export interface ScannedFile {
  /** `books/acme/x.json`: for logs and the content-ID check, never for a URL. */
  rel: string;
  bytes: Buffer;
}

export interface Rejection {
  rel: string;
  reason: string;
}

export interface BudgetStop {
  kind: 'files' | 'bytes' | 'entries';
  cap: number;
  /** Files (or, for `entries`, folders) left unread after the stop. */
  notRead: number;
}

export interface ScanResult {
  /** The subfolder exists. */
  present: boolean;
  accepted: ScannedFile[];
  rejected: Rejection[];
  /** Set when a budget stopped the scan (S3). */
  stop: BudgetStop | null;
}

/** A folder-level problem: a fixed `Startup error`, never with file data (R12). */
export class ResourceFolderError extends Error {
  override readonly name = 'ResourceFolderError';
  constructor(readonly kind: 'root' | 'subfolder') {
    super(kind);
  }
}

/** `real` is `rootReal` or inside it (S1: with `sep`, so `/resources-evil` fails). */
export function isContained(rootReal: string, real: string): boolean {
  return real === rootReal || real.startsWith(rootReal.endsWith(sep) ? rootReal : rootReal + sep);
}

const errorCode = (err: unknown) => (err as NodeJS.ErrnoException | undefined)?.code;

/**
 * The root's real path, or `null` when it does not exist. Anything else
 * that is not a readable folder is a `ResourceFolderError('root')`.
 */
export function resolveRoot(dir: string, fs: ScanFs = NODE_SCAN_FS): string | null {
  let real: string;
  try {
    real = fs.realpathSync(dir);
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return null;
    throw new ResourceFolderError('root');
  }
  try {
    if (!fs.lstatSync(real).isDirectory()) throw new ResourceFolderError('root');
    fs.opendirSync(real).closeSync();
  } catch {
    throw new ResourceFolderError('root');
  }
  return real;
}

class EntriesExhausted extends Error {}

/**
 * Lists a folder's names with `opendir`, stopping at the entries budget
 * (L3): a folder with more entries than are left throws `EntriesExhausted`
 * and none of its names are used. Sorted by code unit.
 */
function listNames(fs: ScanFs, path: string, entries: { left: number }): string[] {
  const dir = fs.opendirSync(path);
  const names: string[] = [];
  try {
    for (let entry = dir.readSync(); entry !== null; entry = dir.readSync()) {
      if (entries.left === 0) throw new EntriesExhausted();
      entries.left -= 1;
      names.push(entry.name);
    }
  } finally {
    dir.closeSync();
  }
  return names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

const READ_CHUNK = 65_536;

type ReadOutcome = { ok: true; bytes: Buffer } | { ok: false; reason: string; read: number };

/**
 * One file by S2: open, verify the descriptor, then a bounded read of at
 * most `limit` bytes. `read` is what the budget is charged, also the bytes
 * read before a read fails partway.
 */
function readFile(fs: ScanFs, rootReal: string, path: string, limit: number): ReadOutcome {
  let fd: number;
  try {
    fd = fs.openSync(path, OPEN_FLAGS);
  } catch (err) {
    return {
      ok: false,
      reason: errorCode(err) === 'ELOOP' ? SCAN_REASONS.symlink : SCAN_REASONS.unreadable,
      read: 0,
    };
  }
  let read = 0;
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { ok: false, reason: SCAN_REASONS.notRegular, read: 0 };
    const real = fs.realpathSync(path);
    if (!isContained(rootReal, real)) return { ok: false, reason: SCAN_REASONS.outside, read: 0 };
    const st2 = fs.statSync(real);
    if (st.dev !== st2.dev || st.ino !== st2.ino) {
      return { ok: false, reason: SCAN_REASONS.outside, read: 0 };
    }
    // Chunks, so a small file holds a small buffer; the loop ends at EOF or
    // at `limit` bytes, whatever `st.size` says (procfs reports 0).
    const chunks: Buffer[] = [];
    while (read < limit) {
      const chunk = Buffer.alloc(Math.min(READ_CHUNK, limit - read));
      const n = fs.readSync(fd, chunk, 0, chunk.byteLength, null);
      if (n === 0) break;
      chunks.push(n === chunk.byteLength ? chunk : chunk.subarray(0, n));
      read += n;
    }
    return { ok: true, bytes: Buffer.concat(chunks, read) };
  } catch {
    return { ok: false, reason: SCAN_REASONS.unreadable, read };
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // Nothing to do: the descriptor is gone either way.
    }
  }
}

/**
 * Scans one subfolder of the root (`rootReal` from `resolveRoot`). A
 * missing subfolder is `present: false`; one that is not a readable folder
 * is a `ResourceFolderError('subfolder')`. Bad files are rejections, never
 * errors (R12).
 */
export function scanSubfolder(
  rootReal: string,
  spec: ScanSpec,
  fs: ScanFs = NODE_SCAN_FS,
): ScanResult {
  const result: ScanResult = { present: false, accepted: [], rejected: [], stop: null };
  const subPath = join(rootReal, spec.subfolder);
  let subReal: string;
  try {
    const st = fs.lstatSync(subPath);
    if (st.isSymbolicLink() || !st.isDirectory()) throw new ResourceFolderError('subfolder');
    subReal = fs.realpathSync(subPath);
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return result;
    throw new ResourceFolderError('subfolder');
  }
  if (!isContained(rootReal, subReal)) throw new ResourceFolderError('subfolder');
  result.present = true;

  const { budget } = spec;
  const entries = { left: budget.entries };
  let files = 0;
  let bytes = 0;
  const reject = (rel: string, reason: string): void => {
    result.rejected.push({ rel, reason });
  };

  /** One file name in `dirReal`; after a budget stop, files are only counted. */
  const visitFile = (dirReal: string, rel: string, name: string): void => {
    const path = join(dirReal, name);
    let st;
    try {
      st = fs.lstatSync(path);
    } catch {
      reject(rel, SCAN_REASONS.unreadable);
      return;
    }
    if (st.isSymbolicLink()) return reject(rel, SCAN_REASONS.symlink);
    if (!st.isFile()) return reject(rel, SCAN_REASONS.notRegular);
    const nameIssue = spec.checkFile(name);
    if (nameIssue !== null) return reject(rel, nameIssue);
    if (result.stop !== null) {
      result.stop.notRead += 1;
      return;
    }
    if (files === budget.files) {
      result.stop = { kind: 'files', cap: budget.files, notRead: 1 };
      return;
    }
    const left = budget.totalBytes - bytes;
    const limit = Math.min(budget.fileBytes, left) + 1;
    files += 1;
    const outcome = readFile(fs, rootReal, path, limit);
    if (!outcome.ok) {
      // At most the bytes left: a read fails only before `limit` is reached.
      bytes += outcome.read;
      return reject(rel, outcome.reason);
    }
    bytes += outcome.bytes.byteLength;
    if (outcome.bytes.byteLength > budget.fileBytes) {
      return reject(rel, SCAN_REASONS.tooLarge(budget.fileBytes));
    }
    if (outcome.bytes.byteLength > left) {
      reject(rel, SCAN_REASONS.bytesLimit(budget.totalBytes));
      result.stop = { kind: 'bytes', cap: budget.totalBytes, notRead: 0 };
      return;
    }
    result.accepted.push({ rel, bytes: outcome.bytes });
  };

  const visitDir = (dirReal: string, relDir: string, level: number): void => {
    for (const name of listNames(fs, dirReal, entries)) {
      if (name.startsWith('.')) continue;
      const rel = `${relDir}/${name}`;
      if (level === spec.depth) {
        visitFile(dirReal, rel, name);
        continue;
      }
      const path = join(dirReal, name);
      let st;
      try {
        st = fs.lstatSync(path);
      } catch {
        reject(rel, SCAN_REASONS.unreadable);
        continue;
      }
      if (st.isSymbolicLink()) {
        reject(rel, SCAN_REASONS.symlink);
        continue;
      }
      if (!st.isDirectory()) {
        reject(rel, SCAN_REASONS.notFolder);
        continue;
      }
      const nameIssue = spec.checkFolder?.(name) ?? null;
      if (nameIssue !== null) {
        reject(rel, nameIssue);
        continue;
      }
      let real: string;
      try {
        real = fs.realpathSync(path);
      } catch {
        reject(rel, SCAN_REASONS.unreadable);
        continue;
      }
      if (!isContained(rootReal, real)) {
        reject(rel, SCAN_REASONS.outside);
        continue;
      }
      try {
        visitDir(real, rel, level + 1);
      } catch (err) {
        if (err instanceof EntriesExhausted) throw err;
        reject(rel, SCAN_REASONS.unreadable);
      }
    }
  };

  try {
    visitDir(subReal, spec.subfolder, 1);
  } catch (err) {
    if (!(err instanceof EntriesExhausted)) throw new ResourceFolderError('subfolder');
    result.stop = { kind: 'entries', cap: budget.entries, notRead: result.stop?.notRead ?? 0 };
  }
  return result;
}
