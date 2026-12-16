// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const appRoot = join(import.meta.dirname, '..');
const workspaceRoot = join(appRoot, '..', '..');
const srcDir = join(appRoot, 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

/**
 * Module specifiers: `import`/`export ... from`, dynamic `import()`, bare
 * side-effect `import 'x'`, and `require('x')`. Capture group 1 is the specifier.
 */
const IMPORT =
  /(?:(?:import|export)\s[^'"]*?from\s+|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;

describe('the import scanner', () => {
  const found = (text: string) => [...text.matchAll(IMPORT)].map((m) => m[1]);

  it.each([
    ["import { a } from 'node:fs';", 'node:fs'],
    ['import a, * as b from "x";', 'x'],
    ["import type { A } from './a.js';", './a.js'],
    ["export { a } from 'node:http';", 'node:http'],
    ["export * from '../b.js';", '../b.js'],
    ["await import('node:net');", 'node:net'],
    ["import 'node:http';", 'node:http'],
    ['import "./side-effect.css";', './side-effect.css'],
    ["const cp = require('child_process');", 'child_process'],
    ["require ( 'node:vm' )", 'node:vm'],
  ])('finds the specifier in %s', (text, specifier) => {
    expect(found(text)).toEqual([specifier]);
  });

  it('finds nothing in plain code or strings', () => {
    expect(found("const from = 'x'; const s = 'import'; myrequire('y');")).toEqual([]);
  });
});

describe('package boundaries (AC19)', () => {
  const files = sourceFiles(srcDir);

  it('scans the app sources', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('imports the sync stack only through @mosherw/sync-system-react', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(IMPORT)) {
        const specifier = match[1] ?? '';
        const where = relative(appRoot, file);
        expect(specifier, where).not.toMatch(
          /^@mosherw\/sync-system-(server|protocol|client)(\/|$)/,
        );
        expect(specifier, where).not.toMatch(/^@mosherw\/sync-system-[^/]+\/src\//);
        expect(specifier, where).not.toMatch(/(^|\/)(packages|sync-server)\//);
        expect(specifier, where).not.toMatch(/^node:/);
        if (specifier.startsWith('.')) {
          const target = join(file, '..', specifier);
          expect(relative(srcDir, target).startsWith('..'), `${where} -> ${specifier}`).toBe(false);
        }
      }
    }
  });
});

describe('dependencies stay confined (#24 security R10)', () => {
  const files = sourceFiles(srcDir);
  const importers = (pattern: RegExp) =>
    files
      .filter((file) =>
        [...readFileSync(file, 'utf8').matchAll(IMPORT)].some((m) => pattern.test(m[1] ?? '')),
      )
      .map((file) => relative(srcDir, file).split(sep).join('/'));

  it('imports lean-qr only in QrCodeView, from its main entry', () => {
    expect(importers(/^lean-qr/)).toEqual(['components/group/QrCodeView.tsx']);
    expect(importers(/^lean-qr\//)).toEqual([]);
  });

  it('never imports Playwright or the e2e suite', () => {
    expect(importers(/playwright|(^|\/)e2e(\/|$)/)).toEqual([]);
  });
});

describe('localStorage stays confined (ADR 0027, #123, ADR 0036)', () => {
  const files = sourceFiles(srcDir);
  // Code only: comments may name it.
  const code = (file: string) =>
    readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');

  it('is read only by the guard, and handed only to the flag and theme stores at the app root', () => {
    const users = files
      .filter((file) => /\blocalStorage\b/.test(code(file)))
      .map((file) => relative(srcDir, file).split(sep).join('/'));
    expect(users).toEqual(['group/session-store.ts']);
    const guarded = files
      .filter((file) => /\bsafeLocalStorage\b/.test(code(file)))
      .map((file) => relative(srcDir, file).split(sep).join('/'))
      .filter((file) => file !== 'group/session-store.ts');
    // Created once at the app root and given to the flag and theme stores; nothing else asks for it.
    expect(guarded.every((file) => ['main.tsx', 'app/App.tsx'].includes(file))).toBe(true);
  });

  it('outside src, only public/theme-init.js uses it: it reads reader:v1:theme and never writes (C10)', () => {
    const publicDir = join(appRoot, 'public');
    const scripts = readdirSync(publicDir).filter((name) => /\.(m?js|ts)$/.test(name));
    expect(scripts).toEqual(['theme-init.js']);
    const script = code(join(publicDir, 'theme-init.js'));
    expect(script.match(/\blocalStorage\b/g)).toHaveLength(1);
    expect(script).toContain("window.localStorage.getItem('reader:v1:theme')");
    expect(script.match(/getItem\(/g)).toHaveLength(1);
    expect(script).not.toMatch(/setItem|removeItem|clear\(|sessionStorage|indexedDB|cookie/);
  });

  it('the theme store is the only other module that names the theme key', () => {
    const users = files
      .filter((file) => code(file).includes("'reader:v1:theme'"))
      .map((file) => relative(srcDir, file).split(sep).join('/'));
    expect(users).toEqual(['theme/theme-store.ts']);
  });
});

describe('the authoring aid stays a local, offline tool (#125 AC10, security C9)', () => {
  // The authoring aid only: tools/fonts (#176) is a by-hand build tool that
  // needs network and Docker, kept out of the app by the next check.
  const allToolsDir = join(appRoot, 'tools');
  const toolsDir = join(allToolsDir, 'author');
  const serverDir = join(appRoot, 'server');
  const contentDir = join(srcDir, 'content');
  const toolFiles = sourceFiles(toolsDir);
  const specifiers = (file: string) =>
    [...readFileSync(file, 'utf8').matchAll(IMPORT)].map((m) => m[1] ?? '');
  const inside = (dir: string, target: string) => !relative(dir, target).startsWith('..');
  // Code only: comments may name what the code must not do.
  const code = (file: string) =>
    readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');

  it('scans the tool sources', () => {
    expect(toolFiles.map((file) => relative(toolsDir, file).split(sep).join('/'))).toContain(
      'cli.ts',
    );
  });

  it('is never imported by the app or the server', () => {
    for (const file of [...sourceFiles(srcDir), ...sourceFiles(serverDir)]) {
      for (const specifier of specifiers(file)) {
        if (!specifier.startsWith('.')) continue;
        const target = join(file, '..', specifier);
        expect(inside(allToolsDir, target), `${relative(appRoot, file)} -> ${specifier}`).toBe(
          false,
        );
      }
    }
  });

  it('imports no network, process, worker or vm module', () => {
    const banned =
      /^(node:)?(child_process|worker_threads|vm|http|https|http2|net|tls|dgram|dns)(\/|$)|^undici(\/|$)/;
    for (const file of toolFiles) {
      for (const specifier of specifiers(file)) {
        expect(specifier, relative(appRoot, file)).not.toMatch(banned);
      }
    }
  });

  it('never fetches, evaluates code or imports dynamically', () => {
    for (const file of toolFiles) {
      const text = code(file);
      const where = relative(appRoot, file);
      expect(text, where).not.toMatch(/\bfetch\s*\(/);
      expect(text, where).not.toMatch(/\beval\s*\(/);
      expect(text, where).not.toMatch(/\bnew\s+Function\b/);
      expect(text, where).not.toMatch(/\bimport\s*\(/);
      expect(text, where).not.toMatch(/\brequire\s*\(/);
      expect(text, where).not.toMatch(/\bcreateRequire\b/);
    }
  });

  it('keeps the converter pure: only the reader content modules and its own files', () => {
    for (const file of toolFiles.filter((f) => !f.endsWith(`${sep}cli.ts`))) {
      for (const specifier of specifiers(file)) {
        const where = `${relative(appRoot, file)} -> ${specifier}`;
        expect(specifier.startsWith('.'), where).toBe(true);
        const target = join(file, '..', specifier);
        expect(inside(contentDir, target) || inside(toolsDir, target), where).toBe(true);
      }
    }
  });
});

describe('ESLint bans HTML sinks and boundary imports in the app (AC18, AC19, security C6)', () => {
  const eslint = new ESLint({ cwd: workspaceRoot });
  const lint = async (code: string) => {
    const [result] = await eslint.lintText(code, {
      // An existing file, so the typed project service knows it; the text replaces its content.
      filePath: join(srcDir, 'components', 'PlainText.tsx'),
    });
    return (result?.messages ?? []).map((m) => m.ruleId);
  };

  it.each([
    [
      'dangerouslySetInnerHTML',
      'export const A = () => <div dangerouslySetInnerHTML={{ __html: "x" }} />;\n',
      'no-restricted-syntax',
    ],
    [
      'innerHTML',
      'export function f(el: HTMLElement) {\n  el.innerHTML = "x";\n}\n',
      'no-restricted-properties',
    ],
    [
      'outerHTML',
      'export function f(el: HTMLElement) {\n  el.outerHTML = "x";\n}\n',
      'no-restricted-properties',
    ],
    [
      'insertAdjacentHTML',
      'export function f(el: HTMLElement) {\n  el.insertAdjacentHTML("beforeend", "x");\n}\n',
      'no-restricted-properties',
    ],
    [
      'document.write',
      'export function f() {\n  document.write("x");\n}\n',
      'no-restricted-properties',
    ],
    [
      '@mosherw/sync-system-client',
      "export { SyncClient } from '@mosherw/sync-system-client';\n",
      'no-restricted-imports',
    ],
    ['node:fs', "export { readFileSync } from 'node:fs';\n", 'no-restricted-imports'],
  ])(
    'reports %s',
    async (_name, code, rule) => {
      expect(await lint(code)).toContain(rule);
    },
    60_000,
  );
});

describe('repeat counts stay in the group (#124 security C9)', () => {
  const modules = [
    'content/repeat.ts',
    'repeat/counts.ts',
    'repeat/view.ts',
    'repeat/use-repeat-counts.ts',
    'repeat/announce-throttle.ts',
    'group/position.ts',
    'group/use-group-repeat.ts',
    'components/RepeatCounter.tsx',
  ];
  // Code only: comments may name these.
  const code = (file: string) =>
    readFileSync(join(srcDir, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');

  it.each(modules)('%s writes no storage, URL, history, log or metadata', (file) => {
    const text = code(file);
    expect(text).not.toMatch(
      /localStorage|sessionStorage|indexedDB|document\.cookie|history\.|location\.|URLSearchParams|console\.|toGroupMetadata|dangerouslySetInnerHTML|innerHTML/,
    );
  });
});
