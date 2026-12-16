// Authoring aid for verse texts (#125): converts the plain-text verse format
// to a schema v2 book, or v3 with a `schema: 3` header line (#186). Run with
//   pnpm --filter @mosherw/sync-system-reader author <input.txt> [--out <file>|-] [--force]
// Local only: no network, no child processes (AC10, security C9).

import { randomUUID } from 'node:crypto';
import {
  type Stats,
  closeSync,
  createReadStream,
  lstatSync,
  openSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, parse, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { type Diagnostic, convertVerseText } from './convert.js';

/** Largest input read, in bytes (a tool limit, not a schema limit). */
export const MAX_INPUT_BYTES = 1024 * 1024;

export const USAGE = 'usage: author <input.txt | -> [--out <file> | -] [--force]';

/** Exit codes: success (warnings allowed), conversion errors, usage or I/O errors. */
export const EXIT_OK = 0;
export const EXIT_INVALID = 1;
export const EXIT_USAGE = 2;

export interface CliIo {
  /** Standard input, in chunks. */
  stdin: AsyncIterable<Uint8Array | string>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  /** Defaults to `MAX_INPUT_BYTES`; tests pass a small cap. */
  maxInputBytes?: number;
  /** Defaults to `fs.writeSync`; tests inject a failing write (C3). */
  writeChunk?: WriteChunk;
}

/** Writes part of `data` from `offset`; returns the bytes written. */
export type WriteChunk = (fd: number, data: Uint8Array, offset: number) => number;

const writeChunkSync: WriteChunk = (fd, data, offset) => writeSync(fd, data, offset);

/**
 * True for a code point that must not reach a terminal raw (security C5):
 * C0 and C1 controls (escape sequences), bidi controls and marks, zero-width
 * characters, line and paragraph separators, and the BOM.
 */
function isUnsafe(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x061c ||
    (code >= 0x200b && code <= 0x200f) ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0xfeff
  );
}

/** Replaces every unsafe code point with a visible `\u{XXXX}` (security C5). */
export function cleanForTerminal(text: string): string {
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    out += isUnsafe(code) ? `\\u{${code.toString(16).toUpperCase().padStart(4, '0')}}` : char;
  }
  return out;
}

class UsageError extends Error {}

/** Reads at most `cap + 1` bytes; more than `cap` is an error, never a truncation (C1). */
async function readBounded(
  chunks: AsyncIterable<Uint8Array | string>,
  cap: number,
): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of chunks) {
    const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk;
    const room = cap + 1 - total;
    parts.push(bytes.length > room ? bytes.subarray(0, room) : bytes);
    total += Math.min(bytes.length, room);
    if (total > cap) {
      throw new UsageError(`the input is larger than ${formatBytes(cap)}`);
    }
  }
  const all = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    all.set(part, offset);
    offset += part.length;
  }
  return all;
}

function formatBytes(bytes: number): string {
  return bytes % (1024 * 1024) === 0 ? `${bytes / (1024 * 1024)} MiB` : `${bytes} bytes`;
}

function codeOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = error.code;
    if (typeof code === 'string') return code;
  }
  return 'unknown error';
}

function statOrNull(path: string, follow: boolean): Stats | null {
  try {
    return follow ? statSync(path) : lstatSync(path);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return null;
    throw error;
  }
}

/** Same file: same device and inode, compared as bigints (C4). */
function sameFile(a: string, b: string): boolean {
  try {
    const x = statSync(a, { bigint: true });
    const y = statSync(b, { bigint: true });
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    // A dangling link or a vanished file is not the input.
    return false;
  }
}

function writeAll(fd: number, data: Uint8Array, write: WriteChunk) {
  let offset = 0;
  while (offset < data.length) offset += write(fd, data, offset);
}

/**
 * Creates `path` exclusively (`wx`: never follows or replaces an existing
 * entry) and writes `data`. On any error the file it created is removed (C3).
 */
export function writeNewFile(
  path: string,
  data: Uint8Array,
  write: WriteChunk = writeChunkSync,
): void {
  const fd = openSync(path, 'wx');
  try {
    writeAll(fd, data, write);
    closeSync(fd);
  } catch (error) {
    try {
      closeSync(fd);
    } catch {
      // Already closed.
    }
    unlinkQuietly(path);
    throw error;
  }
}

/**
 * Writes an unpredictably named temp file next to `target`, then renames it
 * over `target` (C3). The temp file never outlives a failure.
 */
export function replaceFile(
  target: string,
  data: Uint8Array,
  rename: (from: string, to: string) => void = renameSync,
  write: WriteChunk = writeChunkSync,
): void {
  const temp = join(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`);
  writeNewFile(temp, data, write);
  try {
    rename(temp, target);
  } catch (error) {
    unlinkQuietly(temp);
    throw error;
  }
}

function unlinkQuietly(path: string) {
  try {
    unlinkSync(path);
  } catch {
    // Nothing to clean up.
  }
}

/** Checks the target, then writes (C2-C4). Throws `UsageError` for a refusal. */
function writeOutput(
  target: string,
  input: string | null,
  json: string,
  force: boolean,
  write: WriteChunk,
): void {
  if (input !== null && resolve(target) === resolve(input)) {
    throw new UsageError('the output would replace the input file');
  }
  const directory = statOrNull(dirname(target), true);
  if (!directory?.isDirectory()) {
    throw new UsageError(`the output directory does not exist: ${dirname(target)}`);
  }
  const data = new TextEncoder().encode(json);
  const existing = statOrNull(target, false);
  if (!existing) {
    try {
      writeNewFile(target, data, write);
    } catch (error) {
      if (codeOf(error) === 'EEXIST') {
        throw new UsageError(`${target} already exists; use --force to replace it`);
      }
      throw error;
    }
    return;
  }
  if (input !== null && sameFile(target, input)) {
    throw new UsageError('the output is the input file under another name');
  }
  if (!force) throw new UsageError(`${target} already exists; use --force to replace it`);
  if (!existing.isFile() && !existing.isSymbolicLink()) {
    throw new UsageError(`${target} is not a regular file; not replacing it`);
  }
  replaceFile(target, data, renameSync, write);
}

/** Runs the command; returns the exit code. Every stderr line is cleaned (C5). */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const say = (line: string) => io.stderr(`${cleanForTerminal(line)}\n`);

  let values: { out?: string; force?: boolean; help?: boolean };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: [...argv],
      options: {
        out: { type: 'string', short: 'o' },
        force: { type: 'boolean', short: 'f' },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: true,
      strict: true,
    }));
  } catch (error) {
    say(`author: error: ${error instanceof Error ? error.message : String(error)}`);
    say(USAGE);
    return EXIT_USAGE;
  }
  if (values.help) {
    io.stdout(`${USAGE}\n`);
    return EXIT_OK;
  }
  if (positionals.length !== 1) {
    say(`author: error: ${positionals.length === 0 ? 'no input file' : 'only one input file'}`);
    say(USAGE);
    return EXIT_USAGE;
  }

  // pnpm runs scripts in the package directory and sets INIT_CWD to where
  // the author ran the command; only an absolute value is trusted (C10).
  const initCwd = io.env['INIT_CWD'];
  const base = initCwd !== undefined && isAbsolute(initCwd) ? initCwd : io.cwd;
  const inputArg = positionals[0]!;
  const fromStdin = inputArg === '-';
  const name = fromStdin ? '<stdin>' : inputArg;
  const inputPath = fromStdin ? null : resolve(base, inputArg);
  const cap = io.maxInputBytes ?? MAX_INPUT_BYTES;

  let bytes: Uint8Array;
  try {
    bytes = await readBounded(inputPath === null ? io.stdin : createReadStream(inputPath), cap);
  } catch (error) {
    if (error instanceof UsageError) say(`${name}: error: ${error.message}`);
    else say(`${name}: error: cannot read the input (${codeOf(error)})`);
    return EXIT_USAGE;
  }
  // Decoded only after the whole bounded read; invalid UTF-8 is refused,
  // never replaced (C1). The decoder drops a leading BOM.
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    say(`${name}: error: the input is not valid UTF-8`);
    return EXIT_USAGE;
  }

  const result = convertVerseText(text);
  const report = (kind: 'error' | 'warning', diagnostic: Diagnostic) =>
    say(
      `${diagnostic.line === null ? name : `${name}:${diagnostic.line}`}: ${kind}: ${diagnostic.message}`,
    );
  for (const warning of result.warnings) report('warning', warning);
  if (!result.ok) {
    for (const error of result.errors) report('error', error);
    return EXIT_INVALID;
  }

  const out = values.out;
  if (out === '-' || (out === undefined && inputPath === null)) {
    io.stdout(result.json);
    return EXIT_OK;
  }
  const target =
    out !== undefined
      ? resolve(base, out)
      : join(parse(inputPath!).dir, `${parse(inputPath!).name}.json`);
  try {
    writeOutput(
      target,
      inputPath,
      result.json,
      values.force === true,
      io.writeChunk ?? writeChunkSync,
    );
  } catch (error) {
    if (error instanceof UsageError) say(`${name}: error: ${error.message}`);
    else say(`${name}: error: cannot write ${target} (${codeOf(error)})`);
    return EXIT_USAGE;
  }
  say(`${name}: wrote ${target}`);
  return EXIT_OK;
}

function isMain(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  const here = fileURLToPath(import.meta.url);
  const there = resolve(entry);
  return process.platform === 'win32' ? here.toLowerCase() === there.toLowerCase() : here === there;
}

if (isMain()) {
  process.exitCode = await runCli(process.argv.slice(2), {
    stdin: process.stdin,
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    cwd: process.cwd(),
    env: process.env,
  });
}
