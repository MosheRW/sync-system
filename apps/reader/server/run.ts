import { readFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigError } from '../src/config/config-error.js';
import { type EnvSource, parseReaderConfig } from '../src/config/schema.js';
import { READER_VERSION } from '../src/config/version.js';
import type { LibraryEntry } from '../src/library/types.js';
import { createClientErrorHandler } from './client-error.js';
import { createHandler } from './handler.js';
import { FontDataError, type PreparedFonts, prepareFonts, readFontIndex } from './fonts.js';
import { securityHeaders } from './headers.js';
import { renderIndexHtml } from './html.js';
import { loadStaticFiles } from './static-files.js';

export interface RunIO {
  /** Startup errors and warnings; defaults to process.stderr. */
  stderr?: (text: string) => void;
  /** The one startup line; defaults to process.stdout. */
  stdout?: (text: string) => void;
  /** The Vite build output; defaults to `dist/` next to `dist-server/`. */
  distDir?: string;
  /** Server timeouts in ms; tests shorten them. Defaults: 15 s headers, 30 s request, 30 s check interval. */
  timeouts?: Partial<ServerTimeouts>;
}

export interface ServerTimeouts {
  headersMs: number;
  requestMs: number;
  /** How often Node checks connections for the two timeouts above. */
  checkIntervalMs: number;
}

const DEFAULT_TIMEOUTS: ServerTimeouts = {
  headersMs: 15_000,
  requestMs: 30_000,
  checkIntervalMs: 30_000,
};

/** The `Startup error` texts of the reader (listed in docs/startup-errors.md, #36 AC40). */
export const STARTUP_MESSAGES = {
  libraryIndex: 'dist/library-index.json is missing or invalid (run the build first)',
  indexHtml: 'dist/index.html is missing or has no config placeholder',
  fontIndex: 'dist/font-index.json is missing or invalid (run the build first)',
  listen: (port: number, code: string) => `cannot listen on port ${port} (${code})`,
} as const;

export type RunResult =
  | { ok: true; server: Server; port: number; close: () => Promise<void> }
  | { ok: false; exitCode: number };

const DEFAULT_DIST = fileURLToPath(new URL('../../dist/', import.meta.url));

function readLibraryIds(distDir: string): string[] | null {
  try {
    const entries = JSON.parse(
      readFileSync(join(distDir, 'library-index.json'), 'utf8'),
    ) as unknown;
    if (!Array.isArray(entries)) return null;
    return (entries as LibraryEntry[]).map((entry) => entry.contentId);
  } catch {
    return null;
  }
}

/**
 * Starts the reader server (ADR 0001, 0005): validates the env against the
 * built library index (exit 1 with `Config error: ...` lines, AC30, AC41),
 * loads `dist/` into memory, renders `index.html` with the public config
 * once, and listens. Prints only the offending reader variables, never other
 * env values (C9).
 */
export async function run(env: EnvSource, io: RunIO = {}): Promise<RunResult> {
  const stderr = io.stderr ?? ((text: string) => void process.stderr.write(text));
  const stdout = io.stdout ?? ((text: string) => void process.stdout.write(text));
  const distDir = io.distDir ?? DEFAULT_DIST;

  const libraryIds = readLibraryIds(distDir);
  if (libraryIds === null) {
    stderr(`Startup error: ${STARTUP_MESSAGES.libraryIndex}\n`);
    return { ok: false, exitCode: 1 };
  }

  let config;
  try {
    config = parseReaderConfig(env, libraryIds);
  } catch (err) {
    if (err instanceof ConfigError) {
      for (const problem of err.problems) stderr(`Config error: ${problem}\n`);
      return { ok: false, exitCode: 1 };
    }
    throw err;
  }
  for (const warning of config.warnings) stderr(`Warning: ${warning}\n`);

  // Fonts (ADR 0034): every face validated and the stylesheet rendered once,
  // before listening; any problem is one fixed message (#176 C14).
  const files = loadStaticFiles(distDir);
  const fontIndex = readFontIndex(distDir);
  let fonts: PreparedFonts;
  try {
    if (fontIndex === null) throw new FontDataError('no font index');
    fonts = prepareFonts(config.fonts, fontIndex, files);
  } catch {
    stderr(`Startup error: ${STARTUP_MESSAGES.fontIndex}\n`);
    return { ok: false, exitCode: 1 };
  }
  if (fonts.stylesheet !== null) files.set(fonts.stylesheet.path, fonts.stylesheet.file);

  let indexHtml: string;
  try {
    indexHtml = renderIndexHtml(
      readFileSync(join(distDir, 'index.html'), 'utf8'),
      config,
      fonts.links,
    );
  } catch {
    stderr(`Startup error: ${STARTUP_MESSAGES.indexHtml}\n`);
    return { ok: false, exitCode: 1 };
  }

  const headers = securityHeaders({
    srcOrigins: config.srcOrigins,
    syncUrl: config.sync?.url ?? null,
    fonts: config.fonts,
  });
  const timeouts = { ...DEFAULT_TIMEOUTS, ...io.timeouts };
  const server = createServer(
    { connectionsCheckingInterval: timeouts.checkIntervalMs },
    createHandler({
      files,
      indexHtml,
      libraryOn: config.library === 'on',
      headers,
      version: READER_VERSION,
    }),
  );
  server.requestTimeout = timeouts.requestMs;
  server.headersTimeout = timeouts.headersMs;
  // Requests that never reach the handler: unparseable -> 400 (C1), timed out -> 408 or a silent close.
  server.on('clientError', createClientErrorHandler(headers));

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? 'unknown';
    stderr(`Startup error: ${STARTUP_MESSAGES.listen(config.port, code)}\n`);
    return { ok: false, exitCode: 1 };
  }

  const { port } = server.address() as AddressInfo;
  stdout(`reader listening on port ${port}\n`);
  return {
    ok: true,
    server,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
