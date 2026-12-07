// Font subsetting tool (ADR 0034, #176 security C9-C11). Rebuilds the
// committed WOFF2 files and licence texts of apps/reader/fonts from the
// sources pinned in fonts.json. Run by hand only (needs Docker and network):
//   pnpm --filter @mosherw/sync-system-reader fonts           # write files + manifest
//   pnpm --filter @mosherw/sync-system-reader fonts --check   # rebuild in a temp dir, compare hashes
// Never part of the app build, CI or the reader image.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  type FontsManifestSource,
  type ManifestFace,
  SUBSETS,
  type Subset,
  faceFileName,
  manifestSourceSchema,
} from '../../src/fonts/manifest.js';

/** Fixed timestamp for the fonts' `head.modified` (the pinned commit's date), so outputs are reproducible. */
export const SOURCE_DATE_EPOCH = '1796342400';
/** Largest source file downloaded. */
const MAX_DOWNLOAD_BYTES = 16 * 1024 * 1024;
/** Longest time one download (headers and body) may take (#180, advisory A1). */
const DOWNLOAD_TIMEOUT_MS = 120_000;
const RAW_BASE = 'https://raw.githubusercontent.com/google/fonts/';
/** The only program the container runs: instance at one weight, then subset to WOFF2. */
const CONTAINER_SCRIPT = [
  'set -eu',
  'fonttools varLib.instancer "/in/$1" "wght=$2" wdth=100 -q -o /tmp/instance.ttf',
  'pyftsubset /tmp/instance.ttf "--unicodes=$3" "--layout-features=*" --flavor=woff2 --no-hinting --desubroutinize "--name-IDs=*" --notdef-outline "--output-file=/out/$4"',
].join('\n');

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

/** An expected failure: `runFontsTool` prints `fonts: <message>` and returns 1. */
export class FontsToolError extends Error {
  override name = 'FontsToolError';
}

/**
 * Stops the run. Throws instead of exiting, so the `finally` that removes the
 * temp work dir always runs (#180, security R1).
 */
function fail(message: string): never {
  throw new FontsToolError(message);
}

/** What `runFontsTool` uses from the outside world; tests replace it. */
export interface FontsToolDeps {
  fetch: typeof fetch;
  /** Where the `reader-fonts-*` work dir is created. */
  tmpRoot: string;
  /** Largest body accepted per download, in decoded bytes. */
  maxDownloadBytes: number;
  /** Longest time one download may take, in milliseconds. */
  downloadTimeoutMs: number;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

const defaultDeps = (): FontsToolDeps => ({
  fetch: globalThis.fetch,
  tmpRoot: tmpdir(),
  maxDownloadBytes: MAX_DOWNLOAD_BYTES,
  downloadTimeoutMs: DOWNLOAD_TIMEOUT_MS,
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
});

/** apps/reader, found from this file (source or compiled to dist-tools/). */
function readerRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(join(dir, 'fonts', 'fonts.json')) && existsSync(join(dir, 'package.json'))) {
      return dir;
    }
    dir = dirname(dir);
  }
  return fail('cannot find apps/reader/fonts/fonts.json');
}

/** The fixed raw URL of a file at the pinned commit (C9); each path segment is percent-encoded. */
export function sourceUrl(commit: string, path: string): string {
  return `${RAW_BASE}${commit}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * Downloads a pinned file and checks its SHA-256 before anything parses it
 * (C9). The size cap counts the decoded bytes while streaming and aborts as
 * soon as they exceed it, so an endless or huge body is never buffered
 * (#180, security R3). `content-length` only allows an early exit (R4).
 * The whole download (headers and body) has a time limit (A1).
 */
async function download(url: string, expected: string, deps: FontsToolDeps): Promise<Buffer> {
  const controller = new AbortController();
  const timeout = AbortSignal.timeout(deps.downloadTimeoutMs);
  const signal = AbortSignal.any([controller.signal, timeout]);
  /**
   * Awaits one step of the download. A rejection caused by the time limit
   * becomes `download timed out`; any other rejection passes through
   * unchanged (no catch block, nothing is swallowed).
   */
  const timed = async <T>(step: Promise<T>): Promise<T> => {
    const outcome = await step.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    if (outcome.ok) return outcome.value;
    if (timeout.aborted) fail(`download timed out: ${url}`);
    throw outcome.error;
  };
  const tooLarge = async (reader?: ReadableStreamDefaultReader<Uint8Array>): Promise<never> => {
    if (reader !== undefined) {
      // The only catch in `download`: a stream that already errored may reject
      // `cancel()`, and the "too large" failure below is the one to report.
      try {
        await reader.cancel();
      } catch {
        // ignored, see above
      }
    }
    controller.abort();
    return fail(`download too large: ${url}`);
  };

  const response = await timed(deps.fetch(url, { redirect: 'error', signal }));
  if (!response.ok) {
    controller.abort();
    fail(`download failed (${response.status}): ${url}`);
  }
  if (response.body === null) fail(`empty response: ${url}`);
  const declared = response.headers.get('content-length');
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > deps.maxDownloadBytes) {
    await tooLarge();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await timed(reader.read());
    if (done) break;
    total += value.byteLength;
    if (total > deps.maxDownloadBytes) await tooLarge(reader);
    chunks.push(value);
  }
  const body = Buffer.concat(chunks);
  const actual = sha256(body);
  if (actual !== expected) fail(`SHA-256 mismatch for ${url}: expected ${expected}, got ${actual}`);
  return body;
}

function docker(args: string[]): void {
  // Docker Desktop's pipe sometimes drops a request ("error during connect"): retry those only.
  for (let attempt = 1; ; attempt += 1) {
    const result = spawnSync('docker', args, { encoding: 'utf8', windowsHide: true });
    if (result.status === 0) return;
    const output = `${result.stderr ?? ''}${result.stdout ?? ''}`;
    if (attempt < 3 && output.includes('error during connect')) continue;
    fail(`docker ${args[0]} failed:\n${output}`);
  }
}

/** Host path in the form `docker -v` expects. */
const mountPath = (path: string) => resolve(path);

/** Non-root user for the container: the caller's ids on POSIX (so it can write the output), nobody otherwise. */
function containerUser(): string {
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  return uid !== undefined && gid !== undefined && uid !== 0 ? `${uid}:${gid}` : '65534:65534';
}

/** pyftsubset wants `U+0591-05C7,U+05D0-05EA`. */
const subsetUnicodes = (range: string) => range.split(', ').join(',');

export interface Built {
  /** slug -> faces with their hashes and sizes. */
  faces: Map<string, ManifestFace[]>;
  /** slug -> licence text. */
  licences: Map<string, Buffer>;
  /** Output directory holding `<file>.woff2`. */
  outDir: string;
}

async function build(
  root: string,
  manifest: FontsManifestSource,
  work: string,
  deps: FontsToolDeps,
): Promise<Built> {
  const inDir = join(work, 'in');
  const outDir = join(work, 'out');
  mkdirSync(inDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  const licences = new Map<string, Buffer>();
  for (const family of manifest.families) {
    const { commit, font, licence } = family.source;
    const fontBody = await download(sourceUrl(commit, font.path), font.sha256, deps);
    writeFileSync(join(inDir, `${family.slug}.ttf`), fontBody);
    const licenceBody = await download(sourceUrl(commit, licence.path), licence.sha256, deps);
    if (sha256(licenceBody) !== family.licence.sha256) {
      fail(`${family.slug}: licence.sha256 differs from source.licence.sha256`);
    }
    licences.set(family.slug, licenceBody);
  }

  const toolDir = join(root, 'tools', 'fonts');
  const imageTag = `sync-system-reader-fonts:${sha256(
    readFileSync(join(toolDir, 'Dockerfile')).toString() +
      readFileSync(join(toolDir, 'requirements.txt')).toString(),
  ).slice(0, 12)}`;
  docker(['build', '--quiet', '--tag', imageTag, toolDir]);

  const faces = new Map<string, ManifestFace[]>();
  for (const family of manifest.families) {
    const list: ManifestFace[] = [];
    for (const weight of manifest.weights) {
      for (const subset of SUBSETS as readonly Subset[]) {
        const file = faceFileName(family.slug, weight, subset);
        docker([
          'run',
          '--rm',
          '--network',
          'none',
          '--read-only',
          '--tmpfs',
          '/tmp:rw,size=64m',
          '--user',
          containerUser(),
          '--cap-drop',
          'ALL',
          '--security-opt',
          'no-new-privileges',
          '--env',
          `SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH}`,
          '--volume',
          `${mountPath(inDir)}:/in:ro`,
          '--volume',
          `${mountPath(outDir)}:/out`,
          imageTag,
          'sh',
          '-c',
          CONTAINER_SCRIPT,
          'subset',
          `${family.slug}.ttf`,
          String(weight),
          subsetUnicodes(manifest.subsets[subset]),
          file,
        ]);
        const body = readFileSync(join(outDir, file));
        list.push({ weight, subset, file, sha256: sha256(body), bytes: body.byteLength });
      }
    }
    faces.set(family.slug, list);
  }
  return { faces, licences, outDir };
}

/**
 * Writes the built files and the updated manifest into `fontsDir` without
 * ever leaving it half old, half new (#180, advisory A2): everything is
 * written into a copy of `fontsDir` next to it first, then the copy is
 * swapped in with two renames. If writing fails, `fontsDir` is untouched; if
 * the swap fails, the original is renamed back. `rename` is injectable for
 * tests. Updates `manifest.families[].faces` in place.
 */
export function writeFonts(
  fontsDir: string,
  manifest: FontsManifestSource,
  built: Built,
  rename: (from: string, to: string) => void = renameSync,
): void {
  const staging = mkdtempSync(join(dirname(fontsDir), `.${basename(fontsDir)}-staging-`));
  const backup = `${staging}-previous`;
  let swapped = false;
  try {
    // Start from the current contents, so files the tool doesn't generate
    // (README.md, other directories) are kept exactly as before.
    cpSync(fontsDir, staging, { recursive: true });
    for (const family of manifest.families) {
      const dir = join(staging, family.slug);
      mkdirSync(dir, { recursive: true });
      for (const face of built.faces.get(family.slug) ?? []) {
        writeFileSync(join(dir, face.file), readFileSync(join(built.outDir, face.file)));
      }
      const licence = built.licences.get(family.slug);
      if (licence === undefined) fail(`${family.slug}: no licence text was built`);
      writeFileSync(join(dir, 'OFL.txt'), licence);
      family.faces = built.faces.get(family.slug) ?? [];
    }
    writeFileSync(join(staging, 'fonts.json'), `${JSON.stringify(manifest, null, 2)}\n`);

    rename(fontsDir, backup);
    try {
      rename(staging, fontsDir);
      swapped = true;
    } catch (error) {
      try {
        rename(backup, fontsDir);
      } catch {
        // Keep the backup (`swapped` is false) and say where it is.
        fail(`cannot restore ${fontsDir}; the previous files are in ${backup}`);
      }
      throw error;
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
    if (swapped) rmSync(backup, { recursive: true, force: true });
  }
}

/**
 * Runs the tool with `argv` (never `process.argv`, security R7). Returns the
 * exit code: 0 on success, 1 after printing `fonts: <message>` for a
 * `FontsToolError`. Any other error is rethrown after the cleanup ran.
 */
export async function runFontsTool(
  argv: readonly string[],
  overrides: Partial<FontsToolDeps> = {},
): Promise<number> {
  const deps = { ...defaultDeps(), ...overrides };
  try {
    await run(argv, deps);
    return 0;
  } catch (error) {
    if (!(error instanceof FontsToolError)) throw error;
    deps.stderr(`fonts: ${error.message}\n`);
    return 1;
  }
}

async function run(argv: readonly string[], deps: FontsToolDeps): Promise<void> {
  const { values } = parseArgs({
    args: [...argv],
    options: { check: { type: 'boolean', default: false } },
    strict: true,
    allowPositionals: false,
  });
  const root = readerRoot();
  const fontsDir = join(root, 'fonts');
  const manifestPath = join(fontsDir, 'fonts.json');
  const parsed = manifestSourceSchema.safeParse(JSON.parse(readFileSync(manifestPath, 'utf8')));
  if (!parsed.success) fail('fonts.json does not match the manifest schema');
  const manifest = parsed.data;

  const work = mkdtempSync(join(deps.tmpRoot, 'reader-fonts-'));
  try {
    const built = await build(root, manifest, work, deps);

    if (values.check) {
      const problems: string[] = [];
      let compared = 0;
      for (const family of manifest.families) {
        const rebuilt = built.faces.get(family.slug) ?? [];
        if (rebuilt.length !== family.faces.length) {
          problems.push(
            `${family.slug}: ${family.faces.length} faces committed, ${rebuilt.length} rebuilt`,
          );
        }
        for (const face of rebuilt) {
          const committed = family.faces.find((entry) => entry.file === face.file);
          const onDisk = join(fontsDir, family.slug, face.file);
          compared += 1;
          if (
            committed?.sha256 !== face.sha256 ||
            !existsSync(onDisk) ||
            sha256(readFileSync(onDisk)) !== face.sha256
          ) {
            problems.push(`${family.slug}/${face.file}: rebuilt ${face.sha256} differs`);
          } else {
            deps.stdout(`ok  ${family.slug}/${face.file}  ${face.bytes} B  ${face.sha256}\n`);
          }
        }
        const licencePath = join(fontsDir, family.slug, 'OFL.txt');
        compared += 1;
        if (
          !existsSync(licencePath) ||
          sha256(readFileSync(licencePath)) !== family.licence.sha256
        ) {
          problems.push(`${family.slug}/OFL.txt differs from the pinned source`);
        } else {
          deps.stdout(`ok  ${family.slug}/OFL.txt  ${family.licence.sha256}\n`);
        }
      }
      if (problems.length > 0) fail(`--check failed:\n${problems.map((p) => `  ${p}`).join('\n')}`);
      deps.stdout(`--check: all ${compared} files equal the committed hashes\n`);
      return;
    }

    writeFonts(fontsDir, manifest, built);
    const total = manifest.families.flatMap((f) => f.faces).reduce((sum, f) => sum + f.bytes, 0);
    deps.stdout(
      `wrote ${manifest.families.length} families, total ${total} bytes; run prettier on fonts.json\n`,
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** True when this file is the entry point, so importing it (tests) runs nothing. */
function isMain(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  const here = fileURLToPath(import.meta.url);
  const there = resolve(entry);
  return process.platform === 'win32' ? here.toLowerCase() === there.toLowerCase() : here === there;
}

if (isMain()) {
  process.exitCode = await runFontsTool(process.argv.slice(2));
}
