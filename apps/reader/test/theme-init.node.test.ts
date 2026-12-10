// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Script, createContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { THEME_KEY } from '../src/theme/theme-store.js';

// The pre-paint theme script (#183, ADR 0036 F1, security C5, C6, C10), run
// as a classic script in a bare VM context with fake globals.

const source = readFileSync(join(import.meta.dirname, '..', 'public', 'theme-init.js'), 'utf8');

interface Run {
  attributes: [string, string][];
  reads: string[];
  writes: number;
}

function run(storage: 'missing' | 'throws' | 'getter-throws' | Map<string, string>): Run {
  const result: Run = { attributes: [], reads: [], writes: 0 };
  const localStorage =
    storage instanceof Map
      ? {
          getItem: (key: string) => {
            result.reads.push(key);
            return storage.get(key) ?? null;
          },
          setItem: () => void result.writes++,
          removeItem: () => void result.writes++,
        }
      : storage === 'throws'
        ? {
            getItem: () => {
              throw new Error('SecurityError');
            },
          }
        : undefined;
  const window: Record<string, unknown> = {};
  if (storage === 'getter-throws') {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('SecurityError');
      },
    });
  } else if (localStorage !== undefined) {
    window['localStorage'] = localStorage;
  }
  const document = {
    documentElement: {
      setAttribute: (name: string, value: string) => void result.attributes.push([name, value]),
      removeAttribute: () => void result.writes++,
    },
  };
  new Script(source, { filename: 'theme-init.js' }).runInContext(
    createContext({ window, document }),
  );
  return result;
}

describe('public/theme-init.js', () => {
  it('reads the same key as the app', () => {
    expect(source).toContain(`'${THEME_KEY}'`);
    const run1 = run(new Map());
    expect(run1.reads).toEqual([THEME_KEY]);
  });

  it.each(['light', 'dark'] as const)('applies a stored %s', (theme) => {
    expect(run(new Map([[THEME_KEY, theme]])).attributes).toEqual([['data-theme', theme]]);
  });

  it.each([
    ['nothing stored (system)', new Map<string, string>()],
    ['junk', new Map([[THEME_KEY, 'evil']])],
    ['system', new Map([[THEME_KEY, 'system']])],
    ['a near miss', new Map([[THEME_KEY, 'Dark']])],
    ['a long value', new Map([[THEME_KEY, 'dark'.repeat(100)]])],
  ])('sets nothing for %s', (_name, storage) => {
    const result = run(storage);
    expect(result.attributes).toEqual([]);
    expect(result.writes).toBe(0);
  });

  it.each(['missing', 'throws', 'getter-throws'] as const)(
    'never throws when storage is %s',
    (storage) => {
      expect(() => run(storage)).not.toThrow();
      expect(run(storage).attributes).toEqual([]);
    },
  );

  it('never writes or removes anything (C10)', () => {
    for (const value of ['light', 'dark', 'junk']) {
      expect(run(new Map([[THEME_KEY, value]])).writes).toBe(0);
    }
    expect(source).not.toMatch(/setItem|removeItem|clear\s*\(/);
  });

  it('leaves no global behind', () => {
    const context = createContext({
      window: { localStorage: { getItem: () => 'dark' } },
      document: { documentElement: { setAttribute: () => undefined } },
    });
    new Script(source, { filename: 'theme-init.js' }).runInContext(context);
    expect(Object.keys(context).sort()).toEqual(['document', 'window']);
    expect(source).not.toMatch(/\bvar\b/);
  });

  it('is a classic script, tiny and sink-free (C6)', () => {
    expect(Buffer.byteLength(source)).toBeLessThanOrEqual(512);
    expect(source).not.toMatch(/\b(import|export)\b/);
    for (const sink of [
      /innerHTML/,
      /outerHTML/,
      /insertAdjacentHTML/,
      /document\s*\.\s*write/,
      /\beval\b/,
      /\bFunction\b/,
      /setTimeout|setInterval/,
      /createElement/,
      /\.src\s*=|\.href\s*=/,
      /fetch|XMLHttpRequest|sendBeacon|WebSocket/,
    ]) {
      expect(source).not.toMatch(sink);
    }
  });
});
