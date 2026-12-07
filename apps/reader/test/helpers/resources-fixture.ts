import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** One node of a temporary `/resources` tree (ADR 0035), keyed by a relative path. */
export type FixtureNode =
  string | Buffer | { dir: true } | { symlink: string } | { fifo: true } | { sparse: number };

/** Symlinks and FIFOs need POSIX (Windows needs privileges for links, has no FIFOs). */
export const POSIX = process.platform !== 'win32';

/**
 * Builds a temporary resources folder. Paths are `/`-separated and relative
 * to the root; `symlink` targets are used as given (absolute or relative to
 * the link); `sparse` makes a file of that size without writing its bytes
 * (fast cap tests).
 */
export function makeResources(tree: Record<string, FixtureNode>): {
  dir: string;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'reader-resources-'));
  for (const [rel, node] of Object.entries(tree)) {
    const path = join(dir, ...rel.split('/'));
    mkdirSync(dirname(path), { recursive: true });
    if (typeof node === 'string' || Buffer.isBuffer(node)) writeFileSync(path, node);
    else if ('dir' in node) mkdirSync(path, { recursive: true });
    else if ('symlink' in node) symlinkSync(node.symlink, path);
    else if ('fifo' in node) execFileSync('mkfifo', [path]);
    else {
      writeFileSync(path, '');
      truncateSync(path, node.sparse);
    }
  }
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** A valid v1 book whose path must be `<contentId>.json`. */
export function bookV1(contentId: string, title = `Book ${contentId}`): string {
  return JSON.stringify({
    schemaVersion: 1,
    contentId,
    title,
    lang: 'en',
    dir: 'ltr',
    pages: [{ blocks: [{ text: `Text of ${contentId}.` }] }],
  });
}

/** A valid v2 book (a verse block) whose path must be `<contentId>.json`. */
export function bookV2(contentId: string, title = `Verses ${contentId}`): string {
  return JSON.stringify({
    schemaVersion: 2,
    contentId,
    title,
    lang: 'he',
    dir: 'rtl',
    pages: [{ blocks: [{ type: 'verse', label: 'א', text: 'שלום עולם.' }] }],
  });
}

/**
 * A minimal WOFF2-shaped file: `wOF2` signature, header `length` equal to
 * the file size, `numTables` 1 (ADR 0035 R7). Not a usable font.
 */
export function woff2Like(size = 64): Buffer {
  const bytes = Buffer.alloc(size);
  bytes.write('wOF2', 0, 'latin1');
  bytes.writeUInt32BE(0x00010000, 4);
  bytes.writeUInt32BE(size, 8);
  bytes.writeUInt16BE(1, 12);
  return bytes;
}
