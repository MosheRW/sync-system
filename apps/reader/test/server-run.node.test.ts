// @vitest-environment node
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { run } from '../server/run.js';
import { makeDist } from './helpers/server.js';

const dist = makeDist();
const empty = makeDist([]);

afterAll(() => {
  dist.cleanup();
  empty.cleanup();
});

async function startWith(env: Record<string, string>, distDir = dist.dir) {
  const stderr: string[] = [];
  const stdout: string[] = [];
  const result = await run(
    { PORT: '0', HOST: '127.0.0.1', ...env },
    { distDir, stderr: (t) => stderr.push(t), stdout: (t) => stdout.push(t) },
  );
  if (result.ok) await result.close();
  return { result, stderr: stderr.join(''), stdout: stdout.join('') };
}

describe('server startup (AC30, AC41, security C9)', () => {
  it('starts with the defaults and prints only the port', async () => {
    const { result, stdout, stderr } = await startWith({});
    expect(result.ok).toBe(true);
    expect(stdout).toMatch(/^reader listening on port \d+\n$/);
    expect(stdout).not.toContain('127.0.0.1');
    expect(stderr).toBe('');
  });

  it('exits 1 listing every config problem', async () => {
    const { result, stderr } = await startWith({
      READER_ENTRY: 'x',
      READER_SRC_ORIGINS: 'https://a.example/',
      TOKEN_SECRET: 'never-print-me',
    });
    expect(result).toEqual({ ok: false, exitCode: 1 });
    const lines = stderr.trim().split('\n');
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).toMatch(/^Config error: /);
    expect(stderr).not.toContain('never-print-me');
  });

  it('exits 1 for an unknown default book', async () => {
    const { result, stderr } = await startWith({
      READER_ENTRY: 'default-book',
      READER_BOOK: 'acme/missing',
    });
    expect(result).toEqual({ ok: false, exitCode: 1 });
    expect(stderr).toBe('Config error: READER_BOOK "acme/missing" is not a bundled book\n');
  });

  it('exits 1 with the library on and zero books (AC41)', async () => {
    const { result, stderr } = await startWith({}, empty.dir);
    expect(result).toEqual({ ok: false, exitCode: 1 });
    expect(stderr).toContain('no books are bundled');
  });

  it('starts with zero books when the library is off', async () => {
    const { result } = await startWith({ READER_ENTRY: 'error', READER_LIBRARY: 'off' }, empty.dir);
    expect(result.ok).toBe(true);
  });

  it('warns about loopback origins in production (F9)', async () => {
    const { result, stderr } = await startWith({
      NODE_ENV: 'production',
      READER_SRC_ORIGINS: 'http://localhost:3000',
    });
    expect(result.ok).toBe(true);
    expect(stderr).toMatch(/^Warning: READER_SRC_ORIGINS contains http:\/\/localhost:3000/);
  });

  it('exits 1 without a built library index or index template', async () => {
    const broken = makeDist();
    rmSync(join(broken.dir, 'library-index.json'));
    expect((await startWith({}, broken.dir)).result).toEqual({ ok: false, exitCode: 1 });
    writeFileSync(join(broken.dir, 'library-index.json'), '[]');
    writeFileSync(join(broken.dir, 'index.html'), '<html></html>');
    const noPlaceholder = await startWith(
      { READER_ENTRY: 'error', READER_LIBRARY: 'off' },
      broken.dir,
    );
    expect(noPlaceholder.result).toEqual({ ok: false, exitCode: 1 });
    expect(noPlaceholder.stderr).toContain('no config placeholder');
    broken.cleanup();
  });
});

describe('fonts per READER_FONTS mode (#176, ADR 0034)', () => {
  async function serve(env: Record<string, string>, distDir = dist.dir) {
    const result = await run(
      { PORT: '0', HOST: '127.0.0.1', ...env },
      { distDir, stderr: () => undefined, stdout: () => undefined },
    );
    if (!result.ok) throw new Error('server did not start');
    const base = `http://127.0.0.1:${result.port}`;
    return { base, close: result.close };
  }

  const linked = (html: string) =>
    [...html.matchAll(/<link [^>]*href="([^"]+)"/g)].map((m) => m[1]!.replaceAll('&amp;', '&'));

  it('self: links one same-origin stylesheet whose urls are all same-origin paths (C13)', async () => {
    const { base, close } = await serve({});
    try {
      const html = await (await fetch(`${base}/`)).text();
      const hrefs = linked(html).filter((href) => href.startsWith('/assets/fonts/'));
      expect(hrefs).toHaveLength(1);
      expect(html).not.toMatch(/googleapis|gstatic/);
      const response = await fetch(`${base}${hrefs[0]}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('text/css; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect(response.headers.get('content-security-policy')).toContain("font-src 'self';");
      const css = await response.text();
      expect(css).not.toMatch(/googleapis|gstatic/);
      const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]!);
      expect(urls).toHaveLength(8);
      for (const url of urls) {
        expect(url).toMatch(/^\/assets\/fonts\/[a-z0-9-]+-[0-9a-f]{16}\.woff2$/);
        const font = await fetch(`${base}${url}`);
        expect(font.status).toBe(200);
        expect(font.headers.get('content-type')).toBe('font/woff2');
        expect(font.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
        expect(font.headers.get('x-content-type-options')).toBe('nosniff');
        await font.arrayBuffer();
      }
    } finally {
      await close();
    }
  });

  it('serves the licence texts as text/plain with a one-hour cache', async () => {
    const { base, close } = await serve({});
    try {
      for (const slug of ['noto-sans-hebrew', 'noto-serif-hebrew']) {
        const response = await fetch(`${base}/fonts/${slug}/OFL.txt`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
        expect(response.headers.get('cache-control')).toBe('public, max-age=3600');
        expect(await response.text()).toContain('SIL OPEN FONT LICENSE Version 1.1');
      }
      expect((await fetch(`${base}/font-index.json`)).status).toBe(404);
    } finally {
      await close();
    }
  });

  it('google: preconnect, Google stylesheet, then the roles stylesheet; CSP widened by two origins', async () => {
    const { base, close } = await serve({ READER_FONTS: 'google' });
    try {
      const response = await fetch(`${base}/`);
      const html = await response.text();
      expect(linked(html)).toEqual([
        'https://fonts.gstatic.com',
        'https://fonts.googleapis.com/css2?family=Noto+Sans+Hebrew:wght@400;700&family=Noto+Serif+Hebrew:wght@400;700&display=swap',
        expect.stringMatching(/^\/assets\/fonts\/fonts-[0-9a-f]{16}\.css$/),
      ]);
      expect(html).toContain('referrerpolicy="no-referrer"');
      const csp = response.headers.get('content-security-policy')!;
      expect(csp).toContain("style-src 'self' https://fonts.googleapis.com/css2;");
      expect(csp).toContain("font-src 'self' https://fonts.gstatic.com;");
      const css = await (await fetch(`${base}${linked(html).at(-1)}`)).text();
      expect(css).not.toContain('@font-face');
      expect(css).toContain('--font-ui: "Noto Sans Hebrew"');
    } finally {
      await close();
    }
  });

  it("system: no font links and today's CSP", async () => {
    const { base, close } = await serve({ READER_FONTS: 'system' });
    try {
      const response = await fetch(`${base}/`);
      const html = await response.text();
      expect(html).not.toContain('/assets/fonts/');
      expect(html).not.toContain('<!--reader-fonts-->');
      expect(response.headers.get('content-security-policy')).toContain(
        "style-src 'self'; img-src 'self'; font-src 'self';",
      );
    } finally {
      await close();
    }
  });

  it('exits 1 with a fixed message when the font index is missing or invalid (C14)', async () => {
    const broken = makeDist();
    try {
      rmSync(join(broken.dir, 'font-index.json'));
      const missing = await startWith({}, broken.dir);
      expect(missing.result).toEqual({ ok: false, exitCode: 1 });
      expect(missing.stderr).toBe(
        'Startup error: dist/font-index.json is missing or invalid (run the build first)\n',
      );
      writeFileSync(
        join(broken.dir, 'font-index.json'),
        JSON.stringify({ v: 1, roles: { ui: 'x"}', reading: 'SECRET-DETAIL' } }),
      );
      const invalid = await startWith({}, broken.dir);
      expect(invalid.result).toEqual({ ok: false, exitCode: 1 });
      expect(invalid.stderr).toBe(missing.stderr);
    } finally {
      broken.cleanup();
    }
  });

  it('exits 1 when a face in the index has no served file (C3)', async () => {
    const broken = makeDist();
    try {
      const index = JSON.parse(readFileSync(join(broken.dir, 'font-index.json'), 'utf8')) as {
        faces: { path: string }[];
      };
      rmSync(join(broken.dir, index.faces[0]!.path));
      const { result, stderr } = await startWith({ READER_FONTS: 'system' }, broken.dir);
      expect(result).toEqual({ ok: false, exitCode: 1 });
      expect(stderr).toContain('font-index.json');
    } finally {
      broken.cleanup();
    }
  });
});
