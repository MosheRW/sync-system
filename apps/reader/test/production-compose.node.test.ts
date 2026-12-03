// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseReaderConfig } from '../src/config/schema.js';

const compose = readFileSync(
  join(import.meta.dirname, '..', '..', '..', 'compose.production.yaml'),
  'utf8',
);

/** The `reader` service block of compose.production.yaml, up to the next service. */
const readerBlock = (() => {
  const start = compose.search(/^ {2}reader:$/m);
  const rest = compose.slice(start + 1);
  const end = rest.search(/^\S|^ {2}\S/m);
  return compose.slice(start, start + 1 + (end === -1 ? rest.length : end));
})();

/** Test-only values: an example domain and a 44-character key. */
const OPERATOR_ENV: Record<string, string> = {
  SYNC_DOMAIN: 'sync.example.org',
  READER_SYNC_API_KEY: 'q9Zt2Lx7Vb4Nm1Rt6Yw0Ue5Io3AaKd8Fj2Hs7Gp1Wc=',
};

/** Compose interpolation of `${X}`, `${X:-default}` and `${X:?message}` from `vars`. */
function interpolate(value: string, vars: Record<string, string>): string {
  return value.replace(
    /\$\{([A-Z_]+)(?::([-?])([^}]*))?\}/g,
    (_all, name: string, op?: string, arg?: string) => {
      const set = vars[name];
      if (set !== undefined && set !== '') return set;
      if (op === '?') throw new Error(`required variable ${name} is missing a value: ${arg}`);
      return op === '-' ? (arg ?? '') : '';
    },
  );
}

/** `KEY: value` lines of the reader's `environment:` map (uncommented only), interpolated. */
function readerEnvironment(vars: Record<string, string>): Record<string, string> {
  const start = readerBlock.indexOf('    environment:\n');
  const lines = readerBlock.slice(start).split('\n').slice(1);
  const env: Record<string, string> = {};
  for (const line of lines) {
    if (/^\s*#/.test(line)) continue;
    const match = /^ {6}([A-Z_]+):\s*'?([^']*)'?\s*$/.exec(line);
    if (!match) break;
    env[match[1]!] = interpolate(match[2]!, vars);
  }
  return env;
}

describe('production compose reader service (#174 AC12)', () => {
  const env = readerEnvironment(OPERATOR_ENV);

  it('points the reader at the same-origin sync URL with the operator key', () => {
    expect(env['READER_SYNC_URL']).toBe('wss://sync.example.org/ws');
    expect(env['READER_SYNC_API_KEY']).toBe(OPERATOR_ENV['READER_SYNC_API_KEY']);
    expect(env['PORT']).toBe('8080');
  });

  it('gets only reader variables, no shared env file and no token secret', () => {
    for (const name of Object.keys(env)) {
      expect(name, name).toMatch(/^(READER_[A-Z_]+|PORT|HOST)$/);
    }
    expect(readerBlock).not.toMatch(/env_file|TOKEN_/);
  });

  it('is a config the reader accepts in production with no warnings', () => {
    const config = parseReaderConfig({ ...env, NODE_ENV: 'production' }, ['samples/psalms-he']);
    expect(config.sync?.url).toBe('wss://sync.example.org/ws');
    expect(config.warnings).toEqual([]);
  });

  it('fails interpolation without the domain or the key', () => {
    expect(() => readerEnvironment({ ...OPERATOR_ENV, SYNC_DOMAIN: '' })).toThrow(
      /required variable SYNC_DOMAIN .*docs\/production\.md/,
    );
    expect(() => readerEnvironment({ SYNC_DOMAIN: 'sync.example.org' })).toThrow(
      /required variable READER_SYNC_API_KEY .*docs\/production\.md/,
    );
  });
});
