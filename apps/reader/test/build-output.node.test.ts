// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fontIndexSchema } from '../src/fonts/manifest.js';

const root = join(import.meta.dirname, '..');
/** The exact pre-paint theme script tag (#183, security L1). */
const THEME_INIT_TAG = '<script src="/theme-init.js"></script>';
const outDir = mkdtempSync(join(tmpdir(), 'reader-build-'));

function allFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? allFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

beforeAll(async () => {
  // Vitest sets NODE_ENV=test, which makes Vite bundle React's development
  // build; the checks below must see the bundle `pnpm build` ships (#21).
  const nodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    await build({ root, logLevel: 'silent', build: { outDir, emptyOutDir: true } });
  } finally {
    if (nodeEnv === undefined) delete process.env['NODE_ENV'];
    else process.env['NODE_ENV'] = nodeEnv;
  }
}, 120_000);

afterAll(() => {
  rmSync(outDir, { recursive: true, force: true });
});

describe('production build is CSP-clean (security C7, C10)', () => {
  it('keeps the config placeholder for the server', () => {
    const html = readFileSync(join(outDir, 'index.html'), 'utf8');
    expect(html).toContain('<!--reader-config-->');
  });

  it('has no inline script, inline style or event-handler attribute', () => {
    const html = readFileSync(join(outDir, 'index.html'), 'utf8');
    for (const tag of html.match(/<script\b[^>]*>/g) ?? []) {
      // The one classic script is pinned by the next test.
      if (`${tag}</script>` === THEME_INIT_TAG) continue;
      expect(tag, tag).toMatch(/\bsrc="\/assets\/[^"]+\.js"/);
      expect(tag, tag).toMatch(/\btype="module"/);
    }
    // Every script has a src and an empty body: nothing inline.
    for (const script of html.match(/<script\b[^>]*>[\s\S]*?<\/script>/g) ?? []) {
      expect(script, script).toMatch(/^<script\b[^>]*\bsrc="[^"]+"[^>]*><\/script>$/);
    }
    expect(html).not.toMatch(/<style\b/);
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).not.toMatch(/\son[a-z]+=/i);
  });

  // The one classic script (#183, ADR 0036 F1, security L1, C6, C7): the
  // exact tag, before every stylesheet, module script and the server's font
  // placeholder, and the file shipped byte for byte.
  it('loads /theme-init.js as the one classic script, first in <head>', () => {
    const html = readFileSync(join(outDir, 'index.html'), 'utf8');
    const scripts = html.match(/<script\b[^>]*>[\s\S]*?<\/script>/g) ?? [];
    const classic = scripts.filter((tag) => !/\btype="module"/.test(tag));
    expect(classic).toEqual([THEME_INIT_TAG]);
    const at = html.indexOf(THEME_INIT_TAG);
    expect(at).toBeGreaterThan(html.indexOf('<meta name="referrer"'));
    expect(at).toBeLessThan(html.indexOf('<!--reader-fonts-->'));
    expect(html.search(/<link\b[^>]*rel="stylesheet"/)).toBeGreaterThan(at);
    for (const tag of scripts.filter((tag) => tag !== THEME_INIT_TAG)) {
      expect(html.indexOf(tag)).toBeGreaterThan(at);
    }
  });

  it('ships theme-init.js unchanged, tiny and sink-free (C6)', () => {
    const built = readFileSync(join(outDir, 'theme-init.js'));
    expect(built.equals(readFileSync(join(root, 'public', 'theme-init.js')))).toBe(true);
    expect(built.length).toBeLessThanOrEqual(512);
    const text = built.toString('utf8');
    for (const sink of [
      'innerHTML',
      'outerHTML',
      'insertAdjacentHTML',
      'document.write',
      'eval',
      'Function',
      'import',
      'createElement',
      'setTimeout',
      'fetch',
    ]) {
      expect(text, sink).not.toContain(sink);
    }
  });

  it('ships no source maps and no data: URLs in CSS', () => {
    const files = allFiles(outDir);
    expect(files.filter((f) => f.endsWith('.map'))).toEqual([]);
    for (const css of files.filter((f) => f.endsWith('.css'))) {
      expect(readFileSync(css, 'utf8')).not.toContain('data:');
    }
  });

  it('ships a same-origin favicon so browsers do not request a missing /favicon.ico', () => {
    const html = readFileSync(join(outDir, 'index.html'), 'utf8');
    expect(html).toMatch(/<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml"/);
    const svg = readFileSync(join(outDir, 'favicon.svg'), 'utf8');
    expect(svg).toMatch(/^<svg\b/);
    expect(svg).not.toMatch(/<script\b|<style\b|\son[a-z]+=|data:|href=/i);
  });

  it('bundles no Playwright, e2e or lean-qr extras code (#24 security R10)', () => {
    const js = allFiles(outDir)
      .filter((file) => file.endsWith('.js'))
      .map((file) => readFileSync(file, 'utf8'))
      .join(' ');
    expect(js).not.toMatch(/playwright/i);
    expect(js).not.toContain('toSvgDataURL');
    expect(js).not.toContain('data:image');
  });

  it('emits the fonts, their licences and the font index (#176, security C7)', () => {
    const index = fontIndexSchema.parse(
      JSON.parse(readFileSync(join(outDir, 'font-index.json'), 'utf8')),
    );
    expect(index.faces).toHaveLength(8);
    const fonts = readdirSync(join(outDir, 'assets', 'fonts')).sort();
    expect(fonts).toEqual(
      index.faces.map((face) => face.path.slice('/assets/fonts/'.length)).sort(),
    );
    for (const face of index.faces) {
      const body = readFileSync(join(outDir, face.path));
      expect(createHash('sha256').update(body).digest('hex').slice(0, 16)).toBe(face.hash);
    }
    for (const licence of index.licences) {
      expect(readFileSync(join(outDir, licence.path), 'utf8')).toContain(
        'SIL OPEN FONT LICENSE Version 1.1',
      );
    }
  });

  it('names no third-party font host in any text asset (#176 security C13)', () => {
    for (const file of allFiles(outDir).filter((f) => /\.(js|css|html|json|txt|svg)$/.test(f))) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/googleapis|gstatic/);
    }
  });

  it('emits the library index next to the app', () => {
    const entries = JSON.parse(readFileSync(join(outDir, 'library-index.json'), 'utf8')) as {
      contentId: string;
    }[];
    expect(entries.map((e) => e.contentId)).toContain('samples/psalms-he');
  });
});

/**
 * The CSP enforces Trusted Types with no policy (#21), so a new DOM XSS sink
 * in the bundle would break the app (or need a policy). This tripwire fails
 * on any sink site beyond React DOM's known, unreached ones (architecture
 * section 3, security C6 and L2); a new one must be reviewed, not allowed.
 */
describe('production build has no new Trusted Types sink (#21, security C6)', () => {
  function bundle(): string {
    return allFiles(outDir)
      .filter((file) => file.endsWith('.js'))
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');
  }

  function sites(source: string, pattern: RegExp): string[] {
    return [...source.matchAll(new RegExp(pattern.source, 'g' + pattern.flags))].map((match) =>
      source.slice(Math.max(0, match.index - 40), match.index + match[0].length + 40),
    );
  }

  it.each([
    ['a Trusted Types policy', /createPolicy|trustedTypes/],
    ['outerHTML', /outerHTML/],
    ['insertAdjacentHTML', /insertAdjacentHTML/],
    ['createContextualFragment', /createContextualFragment/],
    ['DOMParser', /DOMParser/],
    ['document.write', /document\s*\.\s*write/],
    ['srcdoc', /srcdoc/i],
    ['setHTMLUnsafe', /setHTMLUnsafe/],
    ['importScripts', /importScripts/],
    ['new Worker', /new\s+(?:Shared)?Worker\b/],
    ['serviceWorker.register', /serviceWorker\s*\.\s*register/],
  ])('has no %s', (_name, pattern) => {
    expect(sites(bundle(), pattern)).toEqual([]);
  });

  // React DOM 19: `<script>` creation via innerHTML and two
  // dangerouslySetInnerHTML paths; the app renders neither (ESLint bans
  // dangerouslySetInnerHTML).
  it('assigns innerHTML only at the 3 known React DOM sites', () => {
    expect(sites(bundle(), /\.innerHTML\s*=(?!=)/)).toHaveLength(3);
  });

  // React DOM 19 resource code (preinit/hoisted `<script src>`), not reached:
  // the app renders no `<script>` and calls no preinit.
  it('creates script elements only at the 3 known React DOM sites (security L2)', () => {
    expect(sites(bundle(), /createElement\(\s*[`'"]script[`'"]\s*\)/)).toHaveLength(3);
  });

  // React DOM 19's own guard: it replaces unsafe URLs and form actions with a
  // throwing `javascript:` string (2 sites, 3 occurrences).
  it('has javascript: URLs only in the known React DOM guard (security L2)', () => {
    const found = sites(bundle(), /javascript:/i);
    expect(found).toHaveLength(3);
    for (const site of found)
      expect(site).toMatch(/javascript:throw new Error\(|blocked a javascript: URL/);
  });
});
