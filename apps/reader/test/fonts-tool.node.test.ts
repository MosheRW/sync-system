// @vitest-environment node
// The font tool's failure paths (#180, security R1-R7). Every run passes
// `--check` and fails before the first `docker` call, so nothing here needs
// Docker or network, and nothing can write into apps/reader/fonts.
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ManifestFace, manifestSourceSchema } from '../src/fonts/manifest.js';
import {
  type Built,
  FontsToolError,
  runFontsTool,
  sourceUrl,
  writeFonts,
} from '../tools/fonts/build-fonts.js';

const manifestPath = join(import.meta.dirname, '..', 'fonts', 'fonts.json');
const manifestHash = () => createHash('sha256').update(readFileSync(manifestPath)).digest('hex');
const manifest = manifestSourceSchema.parse(JSON.parse(readFileSync(manifestPath, 'utf8')));
const first = manifest.families[0]!.source;
const firstUrl = sourceUrl(first.commit, first.font.path);

interface Call {
  url: string;
  init: RequestInit | undefined;
}

/** A fake `fetch` that records its calls and answers with `respond`. */
function fakeFetch(respond: (init: RequestInit | undefined) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: input instanceof Request ? input.url : input.toString(), init });
    return respond(init);
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

let tmpRoot: string;
let stderr: string;
let stdout: string;
let hashBefore: string;

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), 'fonts-tool-test-'));
  stderr = '';
  stdout = '';
  hashBefore = manifestHash();
});

afterEach(() => {
  // The tool must have removed its work dir, and never touched the manifest.
  expect(readdirSync(tmpRoot)).toEqual([]);
  expect(manifestHash()).toBe(hashBefore);
  rmSync(tmpRoot, { recursive: true, force: true });
});

const run = (fetch: typeof globalThis.fetch, extra: Record<string, unknown> = {}) =>
  runFontsTool(['--check'], {
    fetch,
    tmpRoot,
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    ...extra,
  });

describe('font tool failures clean up (AC1)', () => {
  it('a SHA-256 mismatch exits 1 with the same message and removes the work dir', async () => {
    const wrong = Buffer.from('not the pinned font');
    const actual = createHash('sha256').update(wrong).digest('hex');
    const { fetch, calls } = fakeFetch(() => new Response(wrong, { status: 200 }));

    expect(await run(fetch)).toBe(1);
    expect(stderr).toBe(
      `fonts: SHA-256 mismatch for ${firstUrl}: expected ${first.font.sha256}, got ${actual}\n`,
    );
    expect(stdout).toBe('');
    // Stopped at the first download: nothing reached `in/` or Docker (R5).
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(firstUrl);
  });

  it('an HTTP error exits 1 and removes the work dir', async () => {
    const { fetch, calls } = fakeFetch(() => new Response('nope', { status: 404 }));

    expect(await run(fetch)).toBe(1);
    expect(stderr).toBe(`fonts: download failed (404): ${firstUrl}\n`);
    expect(calls).toHaveLength(1);
  });

  it('refuses redirects (R2)', async () => {
    const { fetch, calls } = fakeFetch(() => new Response('x', { status: 404 }));
    await run(fetch);
    expect(calls[0]!.init?.redirect).toBe('error');
  });

  it('an unexpected error is rethrown after the cleanup ran', async () => {
    const { fetch } = fakeFetch(() => {
      throw new Error('socket hang up');
    });
    await expect(run(fetch)).rejects.toThrow('socket hang up');
    expect(stderr).toBe('');
  });

  it('an empty response exits 1 and removes the work dir', async () => {
    const { fetch } = fakeFetch(() => new Response(null, { status: 200 }));
    expect(await run(fetch)).toBe(1);
    expect(stderr).toBe(`fonts: empty response: ${firstUrl}\n`);
  });

  it('reads only the arguments it is given (R7)', async () => {
    const { fetch, calls } = fakeFetch(() => new Response('x', { status: 404 }));
    await expect(
      runFontsTool(['--bogus'], { fetch, tmpRoot, stderr: () => {}, stdout: () => {} }),
    ).rejects.toThrow(/bogus/);
    expect(calls).toHaveLength(0);
  });
});

/** An endless body of 512-byte chunks that counts its pulls and records `cancel`. */
function endlessBody() {
  const state = { pulls: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        state.pulls += 1;
        controller.enqueue(new Uint8Array(512));
      },
      cancel() {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, state };
}

describe('font tool download size cap (AC2)', () => {
  it('aborts an endless body as soon as it exceeds the cap, without buffering it', async () => {
    const { stream, state } = endlessBody();
    const { fetch, calls } = fakeFetch(() => new Response(stream, { status: 200 }));

    expect(await run(fetch, { maxDownloadBytes: 1024 })).toBe(1);
    expect(stderr).toBe(`fonts: download too large: ${firstUrl}\n`);
    expect(state.pulls).toBeLessThanOrEqual(4);
    expect(state.cancelled).toBe(true);
    expect(calls).toHaveLength(1);
    // Redirects still refused, and the request can be aborted (R2).
    expect(calls[0]!.init?.redirect).toBe('error');
    expect(calls[0]!.init?.signal?.aborted).toBe(true);
  });

  it('fails a declared content-length over the cap before reading the body', async () => {
    const { stream, state } = endlessBody();
    const { fetch } = fakeFetch(
      () => new Response(stream, { status: 200, headers: { 'content-length': '2048' } }),
    );

    expect(await run(fetch, { maxDownloadBytes: 1024 })).toBe(1);
    expect(stderr).toBe(`fonts: download too large: ${firstUrl}\n`);
    expect(state.pulls).toBe(0);
  });

  it.each(['abc', '-1', '1e9', '12'])(
    'a content-length of %j does not skip the streaming cap',
    async (declared) => {
      const { stream, state } = endlessBody();
      const { fetch } = fakeFetch(
        () => new Response(stream, { status: 200, headers: { 'content-length': declared } }),
      );

      expect(await run(fetch, { maxDownloadBytes: 1024 })).toBe(1);
      expect(stderr).toBe(`fonts: download too large: ${firstUrl}\n`);
      expect(state.pulls).toBeGreaterThan(0);
      expect(state.cancelled).toBe(true);
    },
  );

  it('a body within the cap still goes through the SHA-256 check (R5)', async () => {
    const body = new Uint8Array(1024);
    const actual = createHash('sha256').update(body).digest('hex');
    const { fetch, calls } = fakeFetch(() => new Response(body, { status: 200 }));

    expect(await run(fetch, { maxDownloadBytes: 1024 })).toBe(1);
    expect(stderr).toBe(
      `fonts: SHA-256 mismatch for ${firstUrl}: expected ${first.font.sha256}, got ${actual}\n`,
    );
    expect(calls).toHaveLength(1);
  });
});

/** Rejects with the signal's reason once it aborts, like Node's `fetch`. */
const onAbort = (signal: AbortSignal | null | undefined, reject: (reason: unknown) => void) =>
  signal?.addEventListener('abort', () => reject(signal.reason), { once: true });

describe('font tool download timeout (A1)', () => {
  it('fails a download whose response never arrives', async () => {
    const { fetch, calls } = fakeFetch(
      (init) => new Promise<Response>((_resolve, reject) => onAbort(init?.signal, reject)),
    );

    expect(await run(fetch, { downloadTimeoutMs: 50 })).toBe(1);
    expect(stderr).toBe(`fonts: download timed out: ${firstUrl}\n`);
    expect(calls).toHaveLength(1);
  });

  it('fails a body that stalls after its first bytes', async () => {
    let pulls = 0;
    const { fetch } = fakeFetch((init) => {
      const stream = new ReadableStream<Uint8Array>(
        {
          start(controller) {
            onAbort(init?.signal, (reason) => controller.error(reason));
          },
          pull(controller) {
            pulls += 1;
            // One chunk, then nothing ever again.
            if (pulls === 1) controller.enqueue(new Uint8Array(16));
            return new Promise<void>(() => {});
          },
        },
        { highWaterMark: 0 },
      );
      return new Response(stream, { status: 200 });
    });

    expect(await run(fetch, { downloadTimeoutMs: 50 })).toBe(1);
    expect(stderr).toBe(`fonts: download timed out: ${firstUrl}\n`);
  });
});

/** Every file under `dir` (relative POSIX path -> contents). */
function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files[relative(dir, path).split(sep).join('/')] = readFileSync(path, 'utf8');
  }
  return files;
}

describe('font tool writes through a staging dir (A2)', () => {
  // Only temp dirs: these tests never write the real apps/reader/fonts.
  let root: string;
  let fontsDir: string;
  let built: Built;
  let before: Record<string, string>;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'fonts-write-test-'));
    fontsDir = join(root, 'fonts');
    const outDir = join(root, 'out');
    mkdirSync(outDir);
    mkdirSync(fontsDir);
    writeFileSync(join(fontsDir, 'README.md'), 'readme\n');
    writeFileSync(join(fontsDir, 'fonts.json'), 'old manifest\n');
    const faces = new Map<string, ManifestFace[]>();
    const licences = new Map<string, Buffer>();
    for (const family of manifest.families) {
      mkdirSync(join(fontsDir, family.slug));
      writeFileSync(join(fontsDir, family.slug, 'OFL.txt'), 'old licence\n');
      for (const face of family.faces) {
        writeFileSync(join(fontsDir, family.slug, face.file), `old ${face.file}\n`);
        writeFileSync(join(outDir, face.file), `new ${face.file}\n`);
      }
      faces.set(
        family.slug,
        family.faces.map((face) => ({ ...face, sha256: '0'.repeat(64), bytes: 1 })),
      );
      licences.set(family.slug, Buffer.from('new licence\n'));
    }
    built = { faces, licences, outDir };
    before = snapshot(fontsDir);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  /** Nothing but the two fixture dirs is left next to `fonts/`. */
  const noLeftovers = () => expect(readdirSync(root).sort()).toEqual(['fonts', 'out']);

  it('replaces the generated files and keeps the others', () => {
    const copy = structuredClone(manifest);
    writeFonts(fontsDir, copy, built);

    const after = snapshot(fontsDir);
    expect(after['README.md']).toBe('readme\n');
    expect(JSON.parse(after['fonts.json']!)).toEqual(copy);
    for (const family of manifest.families) {
      expect(after[`${family.slug}/OFL.txt`]).toBe('new licence\n');
      for (const face of family.faces) {
        expect(after[`${family.slug}/${face.file}`]).toBe(`new ${face.file}\n`);
      }
    }
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    noLeftovers();
  });

  it('a failed write leaves the fonts dir unchanged', () => {
    const missing = manifest.families[1]!.faces[0]!.file;
    rmSync(join(built.outDir, missing));

    expect(() => writeFonts(fontsDir, structuredClone(manifest), built)).toThrow(/ENOENT/);
    expect(snapshot(fontsDir)).toEqual(before);
    noLeftovers();
  });

  it('a failed swap renames the original back', () => {
    let calls = 0;
    const rename = (from: string, to: string) => {
      calls += 1;
      if (calls === 2) throw new Error('EPERM: rename');
      renameSync(from, to);
    };

    expect(() => writeFonts(fontsDir, structuredClone(manifest), built, rename)).toThrow(
      'EPERM: rename',
    );
    expect(calls).toBe(3);
    expect(snapshot(fontsDir)).toEqual(before);
    noLeftovers();
  });

  it('if even the restore fails, keeps the original and says where it is', () => {
    let calls = 0;
    const rename = (from: string, to: string) => {
      calls += 1;
      if (calls >= 2) throw new Error('EPERM: rename');
      renameSync(from, to);
    };

    let message = '';
    try {
      writeFonts(fontsDir, structuredClone(manifest), built, rename);
    } catch (error) {
      expect(error).toBeInstanceOf(FontsToolError);
      message = (error as Error).message;
    }
    const backup = /the previous files are in (.+)$/.exec(message)?.[1];
    expect(backup).toBeDefined();
    expect(snapshot(backup!)).toEqual(before);
    expect(readdirSync(root).sort()).toEqual(['out', basename(backup!)].sort());
  });
});
