import { readFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigError } from '../src/config/config-error.js';
import {
  type EnvSource,
  type ReaderConfig,
  fontRoleProblems,
  parseReaderConfig,
  parseResourceSettings,
} from '../src/config/schema.js';
import { READER_VERSION } from '../src/config/version.js';
import type { LibraryEntry } from '../src/library/types.js';
import { createClientErrorHandler } from './client-error.js';
import { createHandler } from './handler.js';
import {
  FontDataError,
  type PreparedFonts,
  knownFamilies,
  prepareFonts,
  readFontIndex,
} from './fonts.js';
import { securityHeaders } from './headers.js';
import { renderIndexHtml } from './html.js';
import { type LoadOutcome, loadResources, logLine } from './resources/load.js';
import type { ScanFs } from './resources/scan.js';
import { type StaticFile, loadStaticFiles } from './static-files.js';

export interface RunIO {
  /** Startup errors and warnings; defaults to process.stderr. */
  stderr?: (text: string) => void;
  /** The one startup line; defaults to process.stdout. */
  stdout?: (text: string) => void;
  /** The Vite build output; defaults to `dist/` next to `dist-server/`. */
  distDir?: string;
  /** Server timeouts in ms; tests shorten them. Defaults: 15 s headers, 30 s request, 30 s check interval. */
  timeouts?: Partial<ServerTimeouts>;
  /** The file system calls used on the mounted folder; tests inject spies (security S11). */
  resourcesFs?: ScanFs;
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
  resourcesDir:
    'READER_RESOURCES_DIR is not a readable folder (check the mount and that uid 1000 can read it)',
  resourcesReplaceMissing:
    'READER_RESOURCES_MODE is replace but READER_RESOURCES_DIR does not exist',
  resourcesSubfolder: 'READER_RESOURCES_DIR books/ or fonts/ is not a readable folder',
  fileClash: 'a mounted book or font has the path of a file in dist/ (rebuild the reader)',
} as const;

export type RunResult =
  | { ok: true; server: Server; port: number; close: () => Promise<void> }
  | { ok: false; exitCode: number };

const DEFAULT_DIST = fileURLToPath(new URL('../../dist/', import.meta.url));

function readLibraryEntries(distDir: string): LibraryEntry[] | null {
  try {
    const entries = JSON.parse(
      readFileSync(join(distDir, 'library-index.json'), 'utf8'),
    ) as unknown;
    if (!Array.isArray(entries)) return null;
    return entries as LibraryEntry[];
  } catch {
    return null;
  }
}

const IMMUTABLE = 'public, max-age=31536000, immutable';

/** The served path of a mounted book (ADR 0035 B1): built from the 32-hex hash only. */
export function mountedBookPath(file: string): string {
  if (!/^[0-9a-f]{32}$/.test(file)) throw new Error('refusing a bad mounted book name');
  return `/assets/books/${file}.json`;
}

/**
 * Adds a mounted file to the served files; `false` when the path is taken
 * (architecture 4.1 step 7: should be impossible, so a `Startup error`).
 */
function addMounted(files: Map<string, StaticFile>, path: string, file: StaticFile): boolean {
  if (files.has(path)) return false;
  files.set(path, file);
  return true;
}

const fileClash = (stderr: (text: string) => void) => {
  stderr(`Startup error: ${STARTUP_MESSAGES.fileClash}\n`);
  return { ok: false as const, exitCode: 1 };
};

const RESOURCE_ERRORS = {
  root: STARTUP_MESSAGES.resourcesDir,
  subfolder: STARTUP_MESSAGES.resourcesSubfolder,
  'replace-missing': STARTUP_MESSAGES.resourcesReplaceMissing,
} as const;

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

  const bundled = readLibraryEntries(distDir);
  if (bundled === null) {
    stderr(`Startup error: ${STARTUP_MESSAGES.libraryIndex}\n`);
    return { ok: false, exitCode: 1 };
  }
  const bundledIds = bundled.map((entry) => entry.contentId);
  const configProblems = (err: unknown) => {
    if (!(err instanceof ConfigError)) throw err;
    for (const problem of err.problems) stderr(`Config error: ${problem}\n`);
    return { ok: false as const, exitCode: 1 };
  };

  // The mounted folder (ADR 0035): its settings first; with a bad one the
  // full config check runs on the bundled library, so every problem is listed.
  const settings = parseResourceSettings(env);
  if (settings.problems.length > 0) {
    try {
      parseReaderConfig(env, bundledIds);
    } catch (err) {
      return configProblems(err);
    }
    throw new Error('resource settings refused but the config passed');
  }
  const resources: LoadOutcome = loadResources(settings.resources, bundled, io.resourcesFs);
  if (resources.kind === 'error') {
    stderr(`Startup error: ${RESOURCE_ERRORS[resources.problem]}\n`);
    return { ok: false, exitCode: 1 };
  }
  const mounted = resources.kind === 'loaded';
  if (mounted) for (const line of resources.logs) stderr(`${line}\n`);

  let config: ReaderConfig;
  try {
    config = parseReaderConfig(
      env,
      mounted ? resources.entries.map((entry) => entry.contentId) : bundledIds,
      { mounted },
    );
  } catch (err) {
    return configProblems(err);
  }
  for (const warning of config.warnings) stderr(`Warning: ${warning}\n`);

  // Fonts (ADR 0034): every face validated and the stylesheet rendered once,
  // before listening; any problem is one fixed message (#176 C14).
  const files: Map<string, StaticFile> = loadStaticFiles(distDir);
  if (mounted) {
    // Exactly the validated bytes, at server-built paths (B1, R2); never a file name.
    for (const book of resources.books) {
      const added = addMounted(files, mountedBookPath(book.file), {
        body: book.bytes,
        contentType: 'application/json; charset=utf-8',
        cacheControl: IMMUTABLE,
      });
      if (!added) return fileClash(stderr);
    }
  }
  const fontIndex = readFontIndex(distDir);
  if (fontIndex === null) {
    stderr(`Startup error: ${STARTUP_MESSAGES.fontIndex}\n`);
    return { ok: false, exitCode: 1 };
  }
  // Mounted fonts (ADR 0035 D1): served and declared in `self` and `google`;
  // ignored, with one line, in `system` (Gate 2 Q8).
  const mountedFonts = mounted && config.fonts !== 'system' ? resources.fonts : [];
  if (mounted && config.fonts === 'system' && resources.fonts.length > 0) {
    stderr(
      `${logLine(`Resources: READER_FONTS=system, ${resources.fonts.length} mounted fonts not used`)}\n`,
    );
  }
  if (config.fonts !== 'system') {
    const roleProblems = fontRoleProblems(
      config.fontRoles,
      knownFamilies(
        config.fonts,
        fontIndex,
        mountedFonts.map((font) => font.face),
      ),
    );
    if (roleProblems.length > 0) return configProblems(new ConfigError(roleProblems));
  }
  for (const font of mountedFonts) {
    const file = { body: font.bytes, contentType: 'font/woff2', cacheControl: IMMUTABLE };
    if (!addMounted(files, font.path, file)) return fileClash(stderr);
  }
  let fonts: PreparedFonts;
  try {
    fonts = prepareFonts(
      config.fonts,
      fontIndex,
      files,
      mountedFonts.map((font) => font.face),
      config.fontRoles,
    );
  } catch (err) {
    if (!(err instanceof FontDataError)) throw err;
    stderr(`Startup error: ${STARTUP_MESSAGES.fontIndex}\n`);
    return { ok: false, exitCode: 1 };
  }
  for (const family of fonts.replaced) {
    const font = mountedFonts.find((f) => f.family === family)!;
    stderr(`${logLine(`Resources: ${font.rel} replaces the bundled font family ${family}`)}\n`);
  }
  if (fonts.stylesheet !== null) files.set(fonts.stylesheet.path, fonts.stylesheet.file);

  let indexHtml: string;
  try {
    indexHtml = renderIndexHtml(
      readFileSync(join(distDir, 'index.html'), 'utf8'),
      config,
      fonts.links,
      mounted ? { v: 1, mode: resources.mode, entries: resources.entries } : null,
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
      ...(mounted ? { resources: resources.counts } : {}),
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
