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

  it('reads only the arguments it is given (R7)', async () => {
    const { fetch, calls } = fakeFetch(() => new Response('x', { status: 404 }));
    await expect(
      runFontsTool(['--bogus'], { fetch, tmpRoot, stderr: () => {}, stdout: () => {} }),
    ).rejects.toThrow(/bogus/);
    expect(calls).toHaveLength(0);
  });
});
