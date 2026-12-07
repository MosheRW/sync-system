// @vitest-environment node
// The font tool's failure paths (#180, security R1-R7). Every run passes
// `--check` and fails before the first `docker` call, so nothing here needs
// Docker or network, and nothing can write into apps/reader/fonts.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { manifestSourceSchema } from '../src/fonts/manifest.js';
import { runFontsTool, sourceUrl } from '../tools/fonts/build-fonts.js';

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
