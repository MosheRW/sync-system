// Release files (#37): license, package metadata, the publishable set and the
// release procedure's load-bearing lines. Reads the repo, starts nothing,
// except one test (#122, not on Windows) that runs step 6's guard lines in
// bash against folders in one fresh temp folder, removed afterwards.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

function read(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8');
}

function readBytes(path: string): Buffer {
  return readFileSync(join(repoRoot, path));
}

interface Manifest {
  name: string;
  version: string;
  private?: boolean;
  license?: string;
  [key: string]: unknown;
}

function manifest(dir: string): Manifest {
  return JSON.parse(read(join(dir, 'package.json'))) as Manifest;
}

const PUBLISHED_DIRS = ['packages/protocol', 'packages/client', 'packages/react'] as const;
const PUBLISHED_NAMES = [
  '@mosherw/sync-system-protocol',
  '@mosherw/sync-system-client',
  '@mosherw/sync-system-react',
] as const;
const ALL_DIRS = ['.', ...PUBLISHED_DIRS, 'apps/sync-server', 'apps/reader'] as const;

describe('license (AC53)', () => {
  it('has the GPL-3.0 text in the root LICENSE', () => {
    const text = read('LICENSE');
    expect(text).toContain('GNU GENERAL PUBLIC LICENSE');
    expect(text).toContain('Version 3, 29 June 2007');
    expect(text).toContain('END OF TERMS AND CONDITIONS');
  });

  it.each(PUBLISHED_DIRS)('ships a byte-equal LICENSE copy in %s', (dir) => {
    expect(readBytes(join(dir, 'LICENSE')).equals(readBytes('LICENSE'))).toBe(true);
  });

  it.each(ALL_DIRS)('declares GPL-3.0-only in %s/package.json', (dir) => {
    expect(manifest(dir).license).toBe('GPL-3.0-only');
  });
});

/** Every workspace package directory (`apps/*`, `packages/*` in pnpm-workspace.yaml). */
function workspaceDirs(): string[] {
  const workspace = read('pnpm-workspace.yaml');
  expect(workspace).toMatch(/- apps\/\*/);
  expect(workspace).toMatch(/- packages\/\*/);
  return ['apps', 'packages'].flatMap((parent) =>
    readdirSync(join(repoRoot, parent))
      .map((name) => `${parent}/${name}`)
      .filter((dir) => existsSync(join(repoRoot, dir, 'package.json'))),
  );
}

/** Tracked files, from git (the checks scan what would be published or made public). */
function trackedFiles(): string[] {
  return execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
    .split('\0')
    .filter((path) => path.length > 0);
}

describe('published package metadata (AC50, Q-E)', () => {
  it.each(PUBLISHED_DIRS)('%s has repository, homepage and bugs URLs', (dir) => {
    const pkg = manifest(dir);
    expect(pkg.repository).toEqual({
      type: 'git',
      url: 'git+https://github.com/MosheRW/sync-system.git',
      directory: dir,
    });
    expect(pkg.homepage).toBe(`https://github.com/MosheRW/sync-system/tree/main/${dir}#readme`);
    expect(pkg.bugs).toEqual({ url: 'https://github.com/MosheRW/sync-system/issues' });
  });

  it.each(PUBLISHED_DIRS)('%s publishes publicly without the source condition', (dir) => {
    const pkg = manifest(dir);
    expect(pkg.publishConfig).toEqual({
      access: 'public',
      exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
    });
    expect(pkg.files).toEqual(['dist', 'CHANGELOG.md']);
  });

  it.each(PUBLISHED_DIRS)('%s has its own README', (dir) => {
    expect(read(join(dir, 'README.md'))).toMatch(new RegExp(`^# ${manifest(dir).name}$`, 'm'));
  });
});

describe('publishable set (C4, security M3)', () => {
  it('has exactly the three published packages without private: true', () => {
    const publishable = workspaceDirs()
      .map((dir) => manifest(dir))
      .filter((pkg) => pkg.private !== true)
      .map((pkg) => pkg.name)
      .sort();
    expect(publishable).toEqual([...PUBLISHED_NAMES].sort());
  });

  it.each(['.', 'apps/sync-server', 'apps/reader'])('keeps %s private: true', (dir) => {
    expect(manifest(dir).private).toBe(true);
  });

  it('names the private packages in the @mosherw scope (Q-C)', () => {
    expect(manifest('apps/sync-server').name).toBe('@mosherw/sync-system-server');
    expect(manifest('apps/reader').name).toBe('@mosherw/sync-system-reader');
  });
});

// npm credential keys in an .npmrc, bare or scoped (`//host/:key=`):
// `_authToken` anywhere (as before), plus the legacy `_auth` and `_password`
// keys only as a whole key followed by `=`, so `_auth` is matched on its own
// and not just through `_authToken`.
const NPMRC_CREDENTIAL = /_authToken|(?:^|[\s:])(?:_auth|_password)\s*=/m;

describe('no credentials or old names in tracked files', () => {
  // Read every tracked file once for the three checks below. Scanning the whole
  // repo per test is slow under the parallel full run (#78). Tests only filter.
  let tracked: { path: string; text: string }[] = [];
  // Tracked .npmrc files deleted from disk: the filter below would skip them silently.
  let missingNpmrcs: string[] = [];
  beforeAll(() => {
    const paths = trackedFiles();
    missingNpmrcs = paths.filter(
      (path) => /(^|\/)\.npmrc$/.test(path) && !existsSync(join(repoRoot, path)),
    );
    tracked = paths
      .filter((path) => existsSync(join(repoRoot, path)))
      .map((path) => ({ path, text: read(path) }));
  }, 60_000);

  it('has no tracked .npmrc with a credential (L6)', () => {
    expect(
      missingNpmrcs,
      `tracked .npmrc missing on disk, cannot check it for credentials: ${missingNpmrcs.join(', ')}`,
    ).toEqual([]);
    const npmrcs = tracked.filter(({ path }) => /(^|\/)\.npmrc$/.test(path));
    for (const { path, text } of npmrcs) {
      expect(text, `${path} contains an npm credential key`).not.toMatch(NPMRC_CREDENTIAL);
    }
  });

  it('has no old placeholder scope left outside history (AC50, Q-C)', () => {
    const oldScope = ['@sync', '-system/'].join('');
    const history = /^(docs\/issues\/|docs\/decisions\/00(0\d|1[0-5])-)/;
    const hits = tracked
      .filter(({ path }) => !history.test(path) && !path.endsWith('.zip'))
      .filter(({ text }) => text.includes(oldScope))
      .map(({ path }) => path);
    expect(hits).toEqual([]);
  });

  it('names the Docker Hub mirror under moshewin, never the mosherw namespace (#65)', () => {
    // Built at run time so this file doesn't match itself.
    const oldMirror = ['docker.io/', 'mosherw'].join('');
    // The mosherw name is right only after `ghcr.io/` or as the npm `@` scope.
    const bareOld = /(?<!ghcr\.io\/|@)mosherw\/sync-system-server/;
    const hits = tracked
      .filter(({ path }) => !path.startsWith('docs/issues/') && !path.endsWith('.zip'))
      .filter(({ text }) => text.includes(oldMirror) || bareOld.test(text))
      .map(({ path }) => path);
    expect(hits).toEqual([]);
  });
});

/** The one non-test fingerprint ADR 0022 allows: the public JWT header constant. */
const JWT_HEADER_ENTRY =
  '09c7cacfc5432e2293a101649d0e40e009aa52f6:apps/sync-server/src/tokens/jwt.ts:generic-api-key:10';

/** Why a `.gitleaksignore` entry is outside ADR 0022's scope, or null if it is inside. */
function gitleaksIgnoreViolation(entry: string): string | null {
  const match = /^[0-9a-f]{40}:([^:]+):([a-z0-9-]+):\d+$/.exec(entry);
  if (!match) return 'not <commit>:<file>:<rule>:<line>';
  const [, path = '', rule = ''] = match;
  if (rule !== 'generic-api-key') return `rule ${rule} is not generic-api-key`;
  if (!/(^|\/)test\//.test(path) && entry !== JWT_HEADER_ENTRY) return 'file is not under test/';
  return null;
}

describe('.gitleaksignore scope (ADR 0022, security M1)', () => {
  const entries = read('.gitleaksignore')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  it('has entries, each a test-file or jwt.ts header generic-api-key fingerprint', () => {
    expect(entries.length).toBeGreaterThan(0);
    const outside = entries
      .map((entry) => [entry, gitleaksIgnoreViolation(entry)] as const)
      .filter(([, why]) => why !== null);
    expect(outside).toEqual([]);
    expect(entries).toContain(JWT_HEADER_ENTRY);
  });

  it('rejects entries outside the scope', () => {
    const sha = 'a'.repeat(40);
    for (const entry of [
      `${sha}:apps/sync-server/src/config/env.ts:generic-api-key:3`,
      `${sha}:apps/sync-server/test/main.test.ts:private-key:3`,
      `${sha}:apps/sync-server/test/main.test.ts:npm-access-token:3`,
      `${sha}:apps/sync-server/src/tokens/jwt.ts:generic-api-key:10`,
      '09c7cacfc5432e2293a101649d0e40e009aa52f6:apps/sync-server/src/tokens/jwt.ts:generic-api-key:11',
      `${sha}:apps/sync-server/latest/x.ts:generic-api-key:3`,
      `${sha.slice(1)}:apps/sync-server/test/main.test.ts:generic-api-key:3`,
      `${sha}:apps/sync-server/test/main.test.ts:generic-api-key`,
    ]) {
      expect(gitleaksIgnoreViolation(entry), entry).not.toBeNull();
    }
    expect(
      gitleaksIgnoreViolation(`${sha}:packages/client/test/x.test.ts:generic-api-key:1`),
    ).toBeNull();
  });
});

describe('changesets (ADR 0016, AC49, C9)', () => {
  interface ChangesetConfig {
    fixed: string[][];
    ignore: string[];
    privatePackages: { version: boolean; tag: boolean };
    changelog: string;
    access: string;
    commit: boolean;
  }
  const config = JSON.parse(read('.changeset/config.json')) as ChangesetConfig;

  it('keeps protocol, client, react and server in one fixed group, reader ignored', () => {
    expect(config.fixed).toEqual([[...PUBLISHED_NAMES, '@mosherw/sync-system-server']]);
    expect(config.ignore).toEqual(['@mosherw/sync-system-reader']);
    expect(config.privatePackages).toEqual({ version: true, tag: false });
  });

  it('uses the built-in changelog generator, public access and no auto-commit', () => {
    expect(config.changelog).toBe('@changesets/cli/changelog');
    expect(config.access).toBe('public');
    expect(config.commit).toBe(false);
    expect(read('package.json')).not.toContain('@changesets/changelog-github');
  });

  it('pins @changesets/cli exactly and never lets it run build scripts (C9, L2)', () => {
    const root = manifest('.') as Manifest & {
      devDependencies: Record<string, string>;
      pnpm?: { onlyBuiltDependencies?: string[] };
    };
    expect(root.devDependencies['@changesets/cli']).toMatch(/^\d+\.\d+\.\d+$/);
    const built = root.pnpm?.onlyBuiltDependencies ?? [];
    expect(built.filter((name) => name.startsWith('@changesets/'))).toEqual([]);
  });

  it('pins pnpm with a sha512 so corepack verifies it (L1)', () => {
    expect(manifest('.').packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+\+sha512\.[0-9a-f]{128}$/);
  });
});

/**
 * The GHCR scope check (#82, L-1): the token goes to curl as a header on stdin
 * (`-H @-`), never as an argument, and a failed request stops the block.
 */
const SCOPE_LINE =
  /^\s*S="\$\(printf 'Authorization: token %s\\n' "\$T" \| curl -fsS -D - -H @- https:\/\/api\.github\.com\/user \|[^"]*\)" \|\| \{ echo '[^'$]*'; exit 1; \}$/;

/**
 * The refusal: a `case` whose only accepting branch lists literal scope sets
 * (no glob characters), and whose catch-all branch exits.
 */
const SCOPE_CASE =
  /^\s*case "\$S" in ((?:'[^'*?[\]]*')(?:\|'[^'*?[\]]*')*)\) ;; \*\) echo "[^"]*"; exit 1 ;; esac$/;

/** The push block's scope check and refusal, in order before the GHCR login. */
function expectScopeCheck(block: string, tokenPrompt: string): void {
  const code = block.slice(block.indexOf('```sh'));
  const lines = code.split(/\r?\n/);
  const scope = lines.findIndex((line) => SCOPE_LINE.test(line));
  const refuse = lines.findIndex((line) => line.trim().startsWith('case "$S" in '));
  const read = lines.findIndex((line) => line.includes(tokenPrompt));
  const login = lines.findIndex((line) => line.includes('docker login ghcr.io'));
  expect(read, tokenPrompt).toBeGreaterThan(-1);
  expect(scope).toBeGreaterThan(read);
  expect(refuse).toBe(scope + 1);
  expect(login).toBeGreaterThan(refuse);
  // one accepting branch of literal sets, everything else refused (fails closed)
  const check = SCOPE_CASE.exec(lines[refuse] ?? '');
  expect(check, lines[refuse]).not.toBeNull();
  const accepted = (check?.[1] ?? '').split('|').map((p) => p.slice(1, -1));
  const accepts = (scopes: string): boolean => accepted.includes(scopes);
  expect(accepted).toEqual(['write:packages ', 'read:packages write:packages ']);
  // GitHub may list write:packages alone (read:packages implied) or both
  expect(accepts('write:packages ')).toBe(true);
  expect(accepts('read:packages write:packages ')).toBe(true);
  for (const other of [
    '',
    'repo ',
    'read:packages ',
    'repo write:packages ',
    'read:packages repo write:packages ',
    'delete:packages read:packages write:packages ',
  ]) {
    expect(accepts(other), other).toBe(false);
  }
  expect(lines[scope]).toContain("sed -n 's/^x-oauth-scopes://p'");
  // the token is never a command argument: no header on the command line
  expect(code).not.toMatch(/-H\s+["']?Authorization/i);
  expect(code).not.toMatch(/curl[^|\n]*\$\{?T\b/);
}

describe('RELEASING.md load-bearing lines (C1-C5, M6, L1, L5, L8, L9, L11-L13)', () => {
  const doc = read('RELEASING.md');
  /** The shell code blocks only (what the maintainer pastes). */
  const shell = [...doc.matchAll(/```sh\r?\n([\s\S]*?)```/g)].map((m) => m[1] ?? '').join('\n');
  const step = (heading: string): string => {
    const start = doc.indexOf(`### ${heading}`);
    expect(start, heading).toBeGreaterThanOrEqual(0);
    const next = doc.slice(start + 4).search(/\n##+ /);
    return next === -1 ? doc.slice(start) : doc.slice(start, start + 4 + next);
  };
  const publishBlock = step('4. Publish container');

  it('never logs in to npm interactively, never uses an OTP and never publishes from the workspace', () => {
    for (const banned of ['--otp', 'npm login', 'pnpm -r publish', 'changeset publish']) {
      expect(doc, banned).not.toContain(banned);
    }
  });

  it('publishes tarballs by path with --access public and --ignore-scripts', () => {
    const publishes = shell.split(/\r?\n/).filter((line) => /\bnpm publish\b/.test(line));
    expect(publishes.length).toBeGreaterThan(0);
    for (const line of publishes) {
      expect(line).toContain('--access public');
      expect(line).toContain('--ignore-scripts');
    }
    for (const pkg of ['protocol', 'client', 'react']) {
      expect(publishBlock).toContain(`mosherw-sync-system-${pkg}-$V.tgz`);
    }
  });

  it('checks the tarballs before the token exists (L8) and the registry after', () => {
    expect(publishBlock).toContain('find /release -mindepth 1 ! -type f');
    expect(publishBlock).toContain('tar -xOzf');
    expect(publishBlock).toContain('sha512-');
    // #81: the registry check is its own anonymous block, after the revocation
    expect(publishBlock).not.toContain('dist.integrity');
    expect(step('5. Revoke the npm token')).toContain('dist.integrity');
    const tokenRead = publishBlock.indexOf('read -rs');
    for (const check of ['find /release', 'tar -xOzf', 'diff "$H/recomputed.txt"']) {
      expect(publishBlock.indexOf(check), check).toBeLessThan(tokenRead);
    }
  });

  it('pins both containers by digest (L1)', () => {
    expect(shell).toMatch(/node:24@sha256:[0-9a-f]{64}/);
    for (const match of shell.matchAll(/node:24(\S*)/g)) {
      // #139: the bump's pin check (`=~ ^node:24@sha256:[0-9a-f]{64}$ ]]`) is no pin
      if (match[0] === 'node:24@sha256:[0-9a-f]{64}$') continue;
      expect(match[1], match[0]).toMatch(/^@sha256:[0-9a-f]{64}/);
    }
  });

  it('hands the npm token over stdin into a mode-600 file only (C1 as amended for E2)', () => {
    expect(publishBlock).toMatch(/read -rs -p '[^']*' NPM_TOKEN/);
    expect(publishBlock).toContain(
      `printf '//registry.npmjs.org/:_authToken=%s\\n' "$NPM_TOKEN" | docker exec -i "$C" sh -c 'umask 077 && cat > /root/.npmrc'`,
    );
    expect(publishBlock).toContain('unset NPM_TOKEN');
    expect(publishBlock).toContain('npm whoami');
    for (const token of doc.matchAll(/_authToken=(\S*)/g)) {
      expect(token[1], token[0]).toMatch(/^%s/);
    }
    for (const banned of ['-e NPM_TOKEN', '--env-file', 'export NPM_TOKEN', 'set -x']) {
      expect(doc, banned).not.toContain(banned);
    }
    expect(doc).not.toMatch(/\bNPM_TOKEN=/);
    expect(doc).not.toMatch(/echo[^\n]*\$\{?NPM_TOKEN/);
  });

  it('checks the pasted token and attaches no stdin before reading it (L12)', () => {
    expect(publishBlock).toContain('[ -n "${NPM_TOKEN:-}" ]');
    expect(publishBlock).toContain('case "$NPM_TOKEN" in npm_*)');
    const code = publishBlock.slice(publishBlock.indexOf('```sh'));
    const beforeRead = code.slice(0, code.indexOf('read -rs'));
    expect(beforeRead).not.toMatch(/docker (exec|run)[^\n]* -(i|it)\b/);
    expect(publishBlock).toMatch(/[Pp]aste only the first block below/);
  });

  it('removes the publish container on every exit path, failure-tolerant (M6)', () => {
    const trap = /trap '([^']*)' EXIT/.exec(publishBlock)?.[1] ?? '';
    expect(trap).toContain('unset NPM_TOKEN');
    expect(trap).toMatch(/docker exec "\$C" npm logout[^;]*\|\| true/);
    expect(trap).toMatch(/docker rm -f "\$C"[^;]*\|\| true/);
    expect(publishBlock.indexOf('trap ')).toBeLessThan(publishBlock.indexOf('docker run'));
    expect(publishBlock).toContain('docker ps -a --filter name=sync-release-publish');
  });

  it('makes every cleanup trap failure-tolerant (M6)', () => {
    const traps = [...shell.matchAll(/trap '([^']*)' EXIT/g)].map((m) => m[1] ?? '');
    expect(traps.length).toBeGreaterThanOrEqual(4);
    for (const trap of traps) {
      for (const command of trap.split(';').map((c) => c.trim())) {
        if (command.startsWith('docker ')) expect(command, trap).toMatch(/\|\| true$/);
      }
    }
  });

  it('logs out of both registries and removes the config on every exit (C3, L9)', () => {
    const push = step('6. The server image');
    const trap = /trap '([^']*docker logout[^']*)' EXIT/.exec(push)?.[1] ?? '';
    expect(trap).toMatch(/docker logout ghcr\.io[^;]*\|\| true/);
    expect(trap).toMatch(/docker logout docker\.io[^;]*\|\| true/);
    expect(trap).toContain('rm -rf "$DOCKER_CONFIG"');
    expect(push.indexOf(trap)).toBeLessThan(push.indexOf('docker login'));
    expect(push).toContain('--password-stdin');
    expect(push).toContain('docker-credential-');
    expect(push).toMatch(/revoke both registry tokens/i);
  });

  it('pushes the mirror to docker.io/moshewin and GHCR to ghcr.io/mosherw (#65)', () => {
    const push = step('6. The server image');
    expect(push).toContain(`docker login ghcr.io -u mosherw --password-stdin`);
    expect(push).toContain(`docker login docker.io -u moshewin --password-stdin`);
    for (const tag of ['$V', '$MAJOR.$MINOR', '$MAJOR', 'latest']) {
      expect(push, tag).toContain(`ghcr.io/mosherw/sync-system-server:${tag}`);
      expect(push, tag).toContain(`docker.io/moshewin/sync-system-server:${tag}`);
    }
    expect(push).toContain('imagetools inspect "docker.io/moshewin/sync-system-server:$V"');
    expect(step('0. First release only')).toContain('`moshewin` is your Docker Hub **username**');
  });

  it('checks the real npm user, and org ownership only in step 0 (#65)', () => {
    expect(publishBlock).toContain(
      `[ "$(docker exec "$C" npm whoami)" = moshe-winberg ] || { echo 'npm whoami is not moshe-winberg'; exit 1; }`,
    );
    expect(publishBlock).not.toContain('npm org');
    const first = step('0. First release only');
    expect(first).toContain('`npm org ls mosherw`');
    expect(first).toContain('`npm logout`');
    expect(doc).toContain('Organizations: no access');
  });

  it('runs a pinned, offline, read-only gitleaks scan in step 0 (#65, ADR 0022, L1)', () => {
    expect(doc).toMatch(/^GITLEAKS_IMAGE='zricethezav\/gitleaks:v8\.24\.0@sha256:[0-9a-f]{64}'$/m);
    for (const match of doc.matchAll(/zricethezav\/gitleaks:([^\s'`]*)/g)) {
      // skip the bump instructions' placeholder and the block's own format check
      if (match[1] === '<tag>' || match[1]?.startsWith('v[0-9.]+@')) continue;
      expect(match[1], match[0]).toMatch(/^v[0-9.]+@sha256:[0-9a-f]{64}$/);
    }
    const first = step('0. First release only');
    const scans = first.split(/\r?\n/).filter((line) => line.includes('"$GITLEAKS_IMAGE"'));
    expect(scans).toHaveLength(1);
    const scan = scans[0] ?? '';
    expect(scan).toMatch(/docker run --rm /);
    expect(scan).toContain('--network none');
    expect(scan).toContain(':/repo:ro"');
    expect(scan).toMatch(/ git \/repo --redact$/);
    expect(scan).not.toMatch(/\s(-e|--env|--env-file)\b/);
    expect(first).toContain('.gitleaksignore');
  });

  it('tags only on the host, from the verified merge commit (C2)', () => {
    const tagStep = step('1. Tag on the host');
    expect(tagStep).toContain('git tag -a');
    // One `git tag -a` for the packages, one in the reader's own R1 (ADR 0023).
    expect(doc.split('git tag -a').length - 1).toBe(2);
    expect(tagStep.split('git tag -a').length - 1).toBe(1);
    expect(tagStep).toContain('git merge-base --is-ancestor');
    expect(tagStep).toContain('mergeCommit');
    const build = step('2. Build container');
    expect(build).toContain('git bundle create');
    expect(build).toContain('test "$(git rev-parse HEAD)" = "$SHA"');
    expect(build).toContain('test -z "$(git status --porcelain)"');
  });

  it('converts the local clone path with cygpath -m in the dry run (AC54, Git Bash)', () => {
    const start = doc.indexOf('## Dry run (QA)');
    expect(start).toBeGreaterThanOrEqual(0);
    const dryRun = doc.slice(start, doc.indexOf('\n## ', start + 3));
    const srcUrl = /SRC_URL="file:\/\/([^`]*)"/.exec(dryRun)?.[1] ?? '';
    expect(srcUrl).toContain('cygpath -m "$(pwd)"');
    expect(srcUrl).toContain('command -v cygpath');
    expect(doc).not.toMatch(/file:\/\/\$\(pwd\)/);
  });

  it('keeps bundles and outputs outside the repo in a fixed per-version folder (L11, #81)', () => {
    const setup = shell.slice(shell.indexOf('unset REF MODE SRC_URL M REL IMG'));
    for (const line of [
      'unset REF MODE SRC_URL M REL IMG',
      'export REL="$HOME/sync-release-$V"',
      'export IMG="$REL/image"',
      '[ ! -L "$REL" ] || { echo "$REL is a symlink"; exit 1; }',
      'mkdir -p "$REL" && chmod 700 "$REL"',
    ]) {
      expect(setup, line).toContain(line);
    }
    // the reader section (#77) deliberately uses mktemp folders; see its own test
    const readerAt = doc.indexOf('\n## Reader image release\n');
    expect(readerAt, 'reader section heading').toBeGreaterThanOrEqual(0);
    const readerEnd = doc.indexOf('\n## ', readerAt + 4);
    const packageDoc = doc.slice(0, readerAt) + (readerEnd === -1 ? '' : doc.slice(readerEnd));
    expect(packageDoc).not.toContain('export IMG="$(mktemp -d)"');
    expect(doc.replace(/\s+/g, ' ')).toContain('not checked out at `$HOME` itself');
    // the dry run must not collide with a real release folder of the same V
    const dryRun = doc.slice(doc.indexOf('## Dry run (QA)'));
    expect(dryRun).toContain('REL="$(mktemp -d)"');
    expect(dryRun).toContain('export IMG="$REL/image"');
    // step 8 removes the folder, guarded
    const after = step('8. After the release');
    expect(after).toContain('[ "${REL:-}" = "$HOME/sync-release-$V" ]');
    expect(after).toContain('rm -rf "$REL"');
  });

  describe('REL and IMG guards before rm -rf (#90, security.md controls 1-5)', () => {
    const VERSION_RE = '^[0-9]+\\.[0-9]+\\.[0-9]+$';
    /** The sh code blocks of a section, as lists of lines. */
    const blocks = (section: string): string[][] =>
      [...section.matchAll(/```sh\r?\n([\s\S]*?)```/g)].map((m) => (m[1] ?? '').split(/\r?\n/));
    /** Index of the first line whose trimmed text starts with `text` (-1 if none). */
    const at = (lines: string[], text: string): number =>
      lines.findIndex((line) => line.trim().startsWith(text));
    /** The regex source on the right of `=~` in `line`, as bash sees it (T1, control 2). */
    const versionRegex = (line: string | undefined): RegExp => {
      const src = /=~ (\S+) \]\]/.exec(line ?? '')?.[1] ?? '';
      // unquoted, or bash matches it as a literal string
      expect(src, line).toBe(VERSION_RE);
      return new RegExp(src);
    };
    const expectStrictVersion = (re: RegExp): void => {
      for (const ok of ['1.0.0', '10.2.33']) {
        expect(re.test(ok), ok).toBe(true);
      }
      for (const bad of [
        '1/../..',
        '1.0.0/..',
        '../1.0.0',
        '1.0',
        'v1.0.0',
        '1.0.0-rc.1',
        '',
        '1.0.0 ',
        ' 1.0.0',
        '1.0.0\n',
        '1.0.0\n/../..',
      ]) {
        expect(re.test(bad), JSON.stringify(bad)).toBe(false);
      }
    };
    /** The lines from the subshell opening up to `until`, with no `)` closing it between (T3). */
    const expectInSubshell = (lines: string[], guards: string[], until: string): void => {
      const open = at(lines, '( set -euo pipefail');
      const end = at(lines, until);
      expect(open, '( set -euo pipefail').toBeGreaterThan(-1);
      expect(end, until).toBeGreaterThan(open);
      const body = lines.slice(open + 1, end);
      expect(
        body.some((line) => line.trim() === ')'),
        `no ) between the subshell and ${until}`,
      ).toBe(false);
      for (const guard of guards) {
        expect(
          body.some((line) => line.trim() === guard),
          guard,
        ).toBe(true);
      }
    };

    it('exports REL and IMG only after V matches the strict version regex (control 1)', () => {
      const phaseB = doc.slice(doc.indexOf('## Phase B'));
      const setup = blocks(phaseB)[0] ?? [];
      const unset = at(setup, 'unset ');
      expect(setup[unset]?.trim(), 'unset line').toMatch(/^unset REF MODE SRC_URL M REL IMG\b/);
      const ifLine = 'if [[ "$V" =~ ^[0-9]+\\.[0-9]+\\.[0-9]+$ ]]; then';
      const check = at(setup, ifLine);
      const rel = at(setup, 'export REL="$HOME/sync-release-$V"');
      const img = at(setup, 'export IMG="$REL/image"');
      const otherwise = setup.findIndex((line) => line.trim() === 'else');
      const fi = setup.findIndex((line) => line.trim() === 'fi');
      expect(check, ifLine).toBeGreaterThan(unset);
      expect(rel, 'export REL inside the if').toBeGreaterThan(check);
      expect(img, 'export IMG inside the if').toBeGreaterThan(check);
      expect(otherwise, 'else after both exports').toBeGreaterThan(Math.max(rel, img));
      expect(fi, 'fi after else').toBeGreaterThan(otherwise);
      // no other export of REL or IMG anywhere in the setup block
      expect(setup.filter((line) => /\bexport (REL|IMG)=/.test(line))).toHaveLength(2);
      // the else branch tells the maintainer and keeps the terminal open
      const elseBranch = setup.slice(otherwise + 1, fi);
      expect(elseBranch.some((line) => line.trim().startsWith('echo '))).toBe(true);
      expect(elseBranch.join('\n')).not.toMatch(/\bexit\b/);
      expectStrictVersion(versionRegex(setup[check]));
      expectInSubshell(
        setup,
        [
          '[ "${REL:-}" = "$HOME/sync-release-$V" ] || { echo \'REL is not set (Phase B setup)\'; exit 1; }',
          '[ ! -L "$REL" ] || { echo "$REL is a symlink"; exit 1; }',
        ],
        'mkdir -p "$REL"',
      );
      expect(phaseB.replace(/\s+/g, ' ')).toContain('A bad `V` leaves `REL` and `IMG` unset');
    });

    it('refuses an empty REL in both step 6 blocks, before the clone is touched (control 4)', () => {
      const guard =
        '[ -n "${REL:-}" ] && [ "${IMG:-}" = "$REL/image" ] || { echo \'set REL and IMG (Phase B setup)\'; exit 1; }';
      const sixth = step('6. The server image');
      expect(sixth.split(guard).length - 1, guard).toBe(2);
      expect(doc).not.toContain('[ -n "${IMG:-}" ] && [ "$IMG" = "${REL:-}/image" ]');
      const all = blocks(sixth);
      const check = all.find((lines) => at(lines, 'rm -rf "$D/src"') > -1) ?? [];
      const push = all.find((lines) => lines.some((line) => line.includes(' --push'))) ?? [];
      expect(
        push.some((l) => l.includes(' --push')),
        '--push',
      ).toBe(true);
      expect(
        push.some((l) => l.includes('--load')),
        'no --load',
      ).toBe(false);
      expect(all.indexOf(check), 'check block').toBeGreaterThan(-1);
      expect(all.indexOf(push), 'push block').toBeGreaterThan(-1);
      expect(all.indexOf(push), 'push block').not.toBe(all.indexOf(check));
      // T2: the guard runs before D is set and before anything under it is removed or read
      expect(at(check, guard), guard).toBeGreaterThan(-1);
      expect(at(check, guard), 'before D="$IMG"').toBeLessThan(at(check, 'D="$IMG"'));
      expect(at(check, guard), 'before rm -rf "$D/src"').toBeLessThan(at(check, 'rm -rf "$D/src"'));
      const firstGit = push.findIndex((line) => line.includes('git -C "$D/src"'));
      expect(at(push, guard), guard).toBeGreaterThan(-1);
      expect(firstGit, 'git -C "$D/src"').toBeGreaterThan(-1);
      expect(at(push, guard), 'before D="$IMG"').toBeLessThan(at(push, 'D="$IMG"'));
      expect(at(push, guard), 'before the first git -C "$D/src"').toBeLessThan(firstGit);
      expectInSubshell(check, [guard], 'rm -rf "$D/src"');
    });

    it('removes only the release folder of a valid V in step 8, no glob (control 3)', () => {
      const versionGuard =
        '[[ "${V:-}" =~ ^[0-9]+\\.[0-9]+\\.[0-9]+$ ]] || { echo \'set V=X.Y.Z (Phase B setup)\'; exit 1; }';
      const folderGuard =
        '[ "${REL:-}" = "$HOME/sync-release-$V" ] || { echo \'REL is not the release folder of V (Phase B setup)\'; exit 1; }';
      const cleanup =
        blocks(step('8. After the release')).find((lines) => at(lines, 'rm -rf "$REL"') > -1) ?? [];
      const version = at(cleanup, versionGuard);
      const folder = at(cleanup, folderGuard);
      const remove = at(cleanup, 'rm -rf "$REL"');
      expect(version, versionGuard).toBeGreaterThan(-1);
      expect(folder, folderGuard).toBeGreaterThan(version);
      expect(remove, 'rm -rf "$REL" after both guards').toBeGreaterThan(folder);
      expectInSubshell(cleanup, [versionGuard, folderGuard], 'rm -rf "$REL"');
      // V=1/../.. and friends never reach the equality check, let alone rm -rf
      expectStrictVersion(versionRegex(cleanup[version]));
      // T4: the old glob, where * also matched /, is gone from the whole doc
      expect(doc).not.toContain('sync-release-[0-9]*');
    });

    describe('step 6 REL and symlink guards (#122, security.md C1-C6)', () => {
      const oldGuard =
        '[ -n "${REL:-}" ] && [ "${IMG:-}" = "$REL/image" ] || { echo \'set REL and IMG (Phase B setup)\'; exit 1; }';
      const dryRunIf = 'if [ "${MODE:-release}" = dry-run ]; then';
      const tmpDir = 'TD="${TMPDIR:-/tmp}"';
      const dryRunLine =
        '[ "$(dirname "$REL")" = "${TD%/}" ] && [[ "$(basename "$REL")" == tmp.* ]] || { echo \'MODE=dry-run: REL is not a mktemp -d folder (Dry run (QA))\'; exit 1; }';
      // byte-identical to step 8's folder guard (#90 control 3)
      const folderGuard =
        '[ "${REL:-}" = "$HOME/sync-release-$V" ] || { echo \'REL is not the release folder of V (Phase B setup)\'; exit 1; }';
      const symlinkGuard =
        '[ -d "$REL" ] && [ ! -L "$REL" ] && [ ! -L "$IMG" ] || { echo \'REL is not a folder, or REL or IMG is a symlink (Phase B setup)\'; exit 1; }';
      const sixth = step('6. The server image');
      const all = blocks(sixth);
      const check = all.find((lines) => at(lines, 'rm -rf "$D/src"') > -1) ?? [];
      const push = all.find((lines) => lines.some((line) => line.includes(' --push'))) ?? [];
      /** Index of the first line at or after `from` whose trimmed text is `text` (-1 if none). */
      const exact = (lines: string[], text: string, from = 0): number => {
        const i = lines.slice(from).findIndex((line) => line.trim() === text);
        return i === -1 ? -1 : from + i;
      };

      it('accepts only the release folder of V, or a dry-run mktemp folder, before rm -rf (AC1, AC3, AC4)', () => {
        expect(check.length, 'check block').toBeGreaterThan(0);
        expect(exact(step('8. After the release').split(/\r?\n/), folderGuard)).toBeGreaterThan(-1);
        const guard = exact(check, oldGuard);
        const ifAt = exact(check, dryRunIf);
        const td = exact(check, tmpDir);
        const dry = exact(check, dryRunLine);
        const otherwise = exact(check, 'else', ifAt);
        const folder = exact(check, folderGuard);
        const fi = exact(check, 'fi', ifAt);
        const d = at(check, 'D="$IMG"');
        const remove = at(check, 'rm -rf "$D/src"');
        expect(guard, oldGuard).toBeGreaterThan(-1);
        expect(ifAt, dryRunIf).toBeGreaterThan(guard);
        expect(td, tmpDir).toBe(ifAt + 1);
        expect(dry, dryRunLine).toBe(td + 1);
        expect(otherwise, 'else').toBe(dry + 1);
        expect(folder, folderGuard).toBe(otherwise + 1);
        expect(fi, 'fi').toBe(folder + 1);
        expect(fi, 'fi before D="$IMG"').toBeLessThan(d);
        expect(d).toBeLessThan(remove);
        expectInSubshell(
          check,
          [oldGuard, dryRunIf, tmpDir, dryRunLine, folderGuard],
          'rm -rf "$D/src"',
        );
      });

      it('refuses a missing or symlinked REL or IMG in the check block before rm -rf (AC2, AC4)', () => {
        const fi = exact(check, 'fi', exact(check, dryRunIf));
        const link = exact(check, symlinkGuard);
        expect(link, symlinkGuard).toBe(fi + 1);
        expect(link, 'before D="$IMG"').toBeLessThan(at(check, 'D="$IMG"'));
        expect(link, 'before rm -rf "$D/src"').toBeLessThan(at(check, 'rm -rf "$D/src"'));
        expectInSubshell(check, [symlinkGuard], 'rm -rf "$D/src"');
      });

      it('guards REL and symlinks in the push block, with no dry-run branch (Q1 A, C5)', () => {
        expect(push.length, 'push block').toBeGreaterThan(0);
        const guard = exact(push, oldGuard);
        const folder = exact(push, folderGuard);
        const link = exact(push, symlinkGuard);
        const firstGit = push.findIndex((line) => line.includes('git -C "$D/src"'));
        expect(guard, oldGuard).toBeGreaterThan(-1);
        expect(folder, folderGuard).toBe(guard + 1);
        expect(link, symlinkGuard).toBe(folder + 1);
        expect(link, 'before D="$IMG"').toBeLessThan(at(push, 'D="$IMG"'));
        expect(firstGit, 'git -C "$D/src"').toBeGreaterThan(link);
        expectInSubshell(push, [oldGuard, folderGuard, symlinkGuard], 'D="$IMG"');
        const code = push.join('\n');
        expect(code).not.toContain('dry-run');
        expect(code).not.toContain('MODE');
        expect(sixth.split(symlinkGuard).length - 1, symlinkGuard).toBe(2);
      });

      // vitest on Windows may pick WSL's bash; there the same cases are run by hand in Git Bash
      it.skipIf(process.platform === 'win32')(
        'runs the check block guard: Phase B and dry run pass, others stop (AC1-AC3, C6)',
        () => {
          // C6: both slice ends found before anything runs, and nothing in it can act
          const start = at(check, '[[ "$V" =~');
          const end = at(check, 'SRC_URL=');
          expect(start, '[[ "$V" =~').toBeGreaterThanOrEqual(0);
          expect(end, 'SRC_URL=').toBeGreaterThan(start);
          const slice = check.slice(start, end).join('\n');
          for (const banned of ['rm ', 'git ', 'docker', 'mkdir', 'curl']) {
            expect(slice, banned).not.toContain(banned);
          }
          const script = `( set -euo pipefail\n${slice}\n  echo GUARD-OK\n)`;
          const root = mkdtempSync(join(tmpdir(), 'release-guard-122-'));
          try {
            const home = join(root, 'home');
            const tmp = join(root, 't');
            const elsewhere = join(root, 'elsewhere');
            for (const dir of [home, tmp, elsewhere]) mkdirSync(dir);
            // Phase B release folders; V picks the case
            mkdirSync(join(home, 'sync-release-1.0.0'));
            symlinkSync(elsewhere, join(home, 'sync-release-1.0.1'));
            mkdirSync(join(home, 'sync-release-1.0.2'));
            symlinkSync(elsewhere, join(home, 'sync-release-1.0.2', 'image'));
            // the dry run's mktemp -d folders, directly under TMPDIR
            const dry = mkdtempSync(join(tmp, 'tmp.'));
            const dryLinked = mkdtempSync(join(tmp, 'tmp.'));
            symlinkSync(elsewhere, join(dryLinked, 'image'));
            const run = (
              v: string,
              rel: string,
              mode?: string,
            ): { status: number | null; out: string } => {
              // explicit env: nothing (MODE, REL, IMG, SRC_URL, REF) leaks in from the developer's shell
              const env: Record<string, string> = {
                PATH: process.env.PATH ?? '/usr/bin:/bin',
                HOME: home,
                TMPDIR: tmp,
                V: v,
                M: 'a'.repeat(40),
                REL: rel,
                IMG: `${rel}/image`,
              };
              if (mode !== undefined) env.MODE = mode;
              const result = spawnSync('bash', ['-c', script], { env, encoding: 'utf8' });
              return { status: result.status, out: `${result.stdout}${result.stderr}` };
            };
            const ok = (v: string, rel: string, mode?: string): void => {
              const r = run(v, rel, mode);
              expect(r.out, `${v} ${rel} ${mode ?? ''}`).toContain('GUARD-OK');
              expect(r.status).toBe(0);
            };
            const refused = (v: string, rel: string, mode?: string): void => {
              const r = run(v, rel, mode);
              expect(r.out, `${v} ${rel} ${mode ?? ''}`).not.toContain('GUARD-OK');
              expect(r.status).not.toBe(0);
            };
            // AC3: the Phase B setup (MODE unset, or left over from step 2 or R2) and the dry run pass
            ok('1.0.0', join(home, 'sync-release-1.0.0'));
            ok('1.0.0', join(home, 'sync-release-1.0.0'), 'release');
            ok('1.0.0', join(home, 'sync-release-1.0.0'), 'check');
            ok('1.0.0', dry, 'dry-run');
            ok('1.0.0', `${dry}/`, 'dry-run');
            // AC1: a hand-set REL, with or without MODE=dry-run (Q2 B)
            refused('1.0.0', home);
            refused('1.0.0', home, 'dry-run');
            refused('1.0.0', join(home, 'sync-release-1.0.0'), 'dry-run');
            refused('1.0.0', `${dry}/..`, 'dry-run');
            refused('1.0.0', elsewhere, 'dry-run');
            refused('1.0.0', dry);
            refused('1.0.0', dry, 'check');
            refused('1.0.0', dry, 'DRY-RUN');
            // AC2: a symlinked REL or IMG, and a REL that does not exist
            refused('1.0.1', join(home, 'sync-release-1.0.1'));
            refused('1.0.2', join(home, 'sync-release-1.0.2'));
            refused('1.0.0', dryLinked, 'dry-run');
            refused('1.0.3', join(home, 'sync-release-1.0.3'));
          } finally {
            rmSync(root, { recursive: true, force: true });
          }
        },
      );
    });
  });

  it('keeps the registry DOCKER_CONFIG a mktemp folder, never under $REL (L9, #81)', () => {
    const push = step('6. The server image');
    expect(push).toContain('CFG="$(mktemp -d)"');
    expect(push).toContain('export DOCKER_CONFIG="$CFG"');
    expect(shell).not.toMatch(/DOCKER_CONFIG=[^\n]*\$\{?(REL|IMG|H|D)\b/);
    expect(shell).not.toMatch(/CFG=[^\n]*\$\{?(REL|IMG|H|D)\b/);
  });

  it('re-clones in the check block and re-checks the clone before the push (#81, L2, L3)', () => {
    const push = step('6. The server image');
    const guard =
      '[ -n "${REL:-}" ] && [ "${IMG:-}" = "$REL/image" ] || { echo \'set REL and IMG (Phase B setup)\'; exit 1; }';
    expect(push.split(guard).length - 1).toBe(2);
    const clone = push.indexOf('git clone');
    expect(push.indexOf('rm -rf "$D/src"')).toBeLessThan(clone);
    const statuses = push.split('status --porcelain --ignored').length - 1;
    expect(statuses).toBe(2);
    expect(push).not.toMatch(/status --porcelain\)/);
    const firstLogin = push.indexOf('docker login');
    const recheck = push.indexOf('run the check block again');
    expect(recheck).toBeGreaterThan(clone);
    expect(recheck).toBeLessThan(firstLogin);
  });

  it('has a resume section that sets M again from the tag (#81, L5)', () => {
    const resume = step('Resume in another terminal');
    expect(resume).toContain('export M="$(git rev-parse "refs/tags/v$V^{commit}")"');
    expect(resume).toContain('[[ "$M" =~ ^[0-9a-f]{40}$ ]]');
    expect(resume).toContain('git merge-base --is-ancestor "$M" origin/main');
    expect(resume).toContain('release notes draft');
    expect(resume).toContain('never run step 1 again');
    expect(resume).toMatch(/new token/);
  });

  it('says the blocks are bash and how to run them from PowerShell (#81 AC1, M4, R7)', () => {
    const before = doc
      .slice(doc.indexOf('## Before you start'), doc.indexOf('## Phase A'))
      .replace(/\s+/g, ' ');
    for (const text of [
      'never PowerShell or cmd',
      "ParserError: Missing closing ')'",
      '& "C:\\Program Files\\Git\\bin\\bash.exe" -l',
      '& "C:\\Program Files\\Git\\bin\\bash.exe" <file>',
      '**outside the repo**',
      'Never write a token into such a file',
      'Delete the file after the release',
      'Paste a token only right after its token prompt is visible',
      '(Get-PSReadLineOption).HistorySavePath',
      'history -d',
      'revoke it now',
    ]) {
      expect(before, text).toContain(text);
    }
  });

  it('verifies the registry anonymously after the revocation, ~5 minutes (#81 AC2, R4, M2, L6)', () => {
    const verify = step('5. Revoke the npm token');
    // revocation comes first, then the verify block
    expect(verify.indexOf('delete `sync-system-release-vX.Y.Z`')).toBeLessThan(
      verify.indexOf('```sh'),
    );
    const code = verify.slice(verify.indexOf('```sh'));
    const runs = code.split(/\r?\n/).filter((line) => /docker (run|exec)\b/.test(line));
    expect(runs).toHaveLength(1);
    const run = runs[0] ?? '';
    expect(run).toContain(
      'docker run --rm "$NODE_IMAGE" npm view "$1@$V" dist.integrity --prefer-online',
    );
    expect(run).not.toMatch(/\s(-e|-i|-it|-v|--env|--env-file|--volume|--mount)\b/);
    expect(code).not.toMatch(/DOCKER_CONFIG|read -r|_authToken|NPM_TOKEN|\btrap\b/);
    expect(code).toContain('$(seq 30)');
    expect(code).toContain('sleep 10');
    expect(code).toContain('E404');
    expect(code).toContain(`awk -v f="$2" '$1 == f { print $2 }' "$H/out/INTEGRITY.txt"`);
    expect(code).toContain('echo "$2 expected $want"');
    expect(code).toContain('(not an incident): run this block again in a few minutes');
    // INCIDENT only on a non-empty, different value, and only once in all shell code
    expect(shell.split('INCIDENT').length - 1).toBe(1);
    const incident = code.indexOf('INCIDENT');
    const nonEmpty = code.indexOf('if [ -n "$got" ]; then');
    expect(nonEmpty).toBeGreaterThan(code.indexOf('if [ "$got" = "$want" ]'));
    expect(incident).toBeGreaterThan(nonEmpty);
    expect(verify.replace(/\s+/g, ' ')).toContain('2-3 minutes');
    // the publish block keeps its cleanup, and only the "already published" view
    expect(publishBlock).toContain('docker exec "$C" rm -f /root/.npmrc');
    expect(publishBlock).toMatch(/npm view "\$1@\$V" version/);
  });

  it('needs a classic GHCR token and checks its prefix before the login (#81 AC3, R2, R3)', () => {
    const push = step('6. The server image');
    const flat = push.replace(/\s+/g, ' ');
    for (const text of [
      '**Tokens (classic)**',
      '**untick `repo`**',
      'only `write:packages` and `read:packages`',
      'fine-grained',
      'The token provided does not match expected scopes',
      'never "No expiration"',
    ]) {
      expect(flat, text).toContain(text);
    }
    const check = push.indexOf('case "$T" in ghp_*)');
    expect(check).toBeGreaterThan(
      push.indexOf("read -rs -p 'GHCR classic token (write:packages): ' T"),
    );
    expect(check).toBeLessThan(push.indexOf('docker login ghcr.io'));
    expect(push.indexOf('trap ')).toBeLessThan(check);
    // $T is only matched by `case`, or piped by printf into docker login or into
    // the scope check's curl header on stdin (#82), never printed
    const usesT = shell.split(/\r?\n/).filter((line) => /\$\{?T\b/.test(line));
    expect(usesT.length).toBeGreaterThanOrEqual(5);
    for (const line of usesT) {
      const piped = /^\s*printf '%s' "\$T" \| docker login \S+ -u \S+ --password-stdin$/.test(line);
      const matched = /^\s*case "\$T" in ghp_\*\) ;; \*\) echo '[^'$]*'; exit 1 ;; esac$/.test(
        line,
      );
      expect(piped || matched || SCOPE_LINE.test(line), line).toBe(true);
    }
  });

  it('checks the GHCR token scopes with GitHub before the login, token on stdin (#82, L-1)', () => {
    const push = step('6. The server image');
    expectScopeCheck(push, "read -rs -p 'GHCR classic token (write:packages): ' T");
    // after the prefix check, so a non-classic token never reaches GitHub's API
    expect(push.indexOf('S="$(printf')).toBeGreaterThan(push.indexOf('case "$T" in ghp_*)'));
    expect(push.replace(/\s+/g, ' ')).toContain('`X-OAuth-Scopes`');
  });

  it('creates the step 6 GHCR token from the scoped URL and checks its scopes (#82, M2)', () => {
    const push = step('6. The server image');
    const flat = push.replace(/\s+/g, ' ');
    expect(flat).toMatch(/if `repo` is ticked, \*\*untick `repo`\*\*/);
    expect(flat).toContain('Before you generate it, check the scope list');
    expect(flat).toContain('only `write:packages` and `read:packages`');
    const pushCode = flat.indexOf('export DOCKER_CONFIG="$CFG"');
    expect(pushCode).toBeGreaterThan(-1);
    for (const text of [
      'https://github.com/settings/tokens/new?scopes=write:packages',
      'Before you generate it',
      'if `repo` is ticked,',
    ]) {
      expect(flat.indexOf(text), text).toBeGreaterThan(-1);
      expect(flat.indexOf(text), text).toBeLessThan(pushCode);
    }
  });

  describe('the pinned BuildKit builder (#82, M3, C2-C5, M-1, L-2, L-3)', () => {
    const CREATE =
      /docker buildx create --use --name sync-release --driver docker-container --driver-opt image=(moby\/buildkit:v\d+\.\d+\.\d+@sha256:[0-9a-f]{64})`/;
    const createLines = doc
      .split(/\r?\n/)
      .filter((line) => line.includes('docker buildx create --'));
    const refs = createLines.map((line) => CREATE.exec(line)?.[1]);
    const pinned = refs[0] ?? '';

    it('pins BuildKit by tag and digest in every buildx create, identical copies', () => {
      expect(createLines.length).toBeGreaterThanOrEqual(2);
      expect(doc.split('docker buildx create --').length - 1).toBe(createLines.length);
      for (const [i, line] of createLines.entries()) {
        expect(refs[i], line).toBeDefined();
        expect(refs[i], line).toBe(pinned);
      }
      expect(step('6. The server image')).toContain(`image=${pinned}\``);
      expect(step('R3. Check the image')).toContain(`image=${pinned}\``);
      // every moby/buildkit reference is pinned, except the bump note's placeholder
      for (const match of doc.matchAll(/moby\/buildkit:([^\s`'"]*)/g)) {
        if (match[1] === '<vX.Y.Z>') continue;
        expect(match[1], match[0]).toMatch(/^v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/);
      }
    });

    it('replaces a stale builder and checks the running image (C3)', () => {
      const push = step('6. The server image');
      expect(push).toContain('`docker buildx rm sync-release`');
      expect(push).toContain('`docker buildx inspect --bootstrap sync-release`');
      expect(push).toContain(
        "`docker inspect -f '{{.Config.Image}}' buildx_buildkit_sync-release0`",
      );
      expect(push.replace(/\s+/g, ' ')).toContain('must print the pinned reference');
    });

    it.each([
      ['6. The server image', 'sync-system-server'],
      ['R4. Push the image', 'sync-system-reader'],
    ])(
      'pushes on the pinned builder in %s, logins only in the temp config (C5)',
      (heading, image) => {
        const block = step(heading);
        const start = block.indexOf('```sh', block.indexOf('Then push.'));
        const code = block.slice(start, block.indexOf('\n```\n', start + 5));
        const lines = code.split(/\r?\n/).map((line) => line.trim());
        const at = (text: string): number => lines.findIndex((line) => line.startsWith(text));
        const hostCfg = at('HOST_CFG="${DOCKER_CONFIG:-$HOME/.docker}";');
        const bx = at('BX="${BUILDX_CONFIG:-$HOST_CFG/buildx}";');
        const exportBx = at('export BUILDX_CONFIG="$BX"');
        const cfg = at('CFG="$(mktemp -d)";');
        const exportCfg = at('export DOCKER_CONFIG="$CFG"');
        const trap = at("trap 'docker logout ghcr.io");
        const inspect = at('docker buildx inspect sync-release ||');
        const login = at('printf \'%s\' "$T" | docker login ghcr.io');
        const build = at(
          'docker buildx build --builder sync-release --platform linux/amd64,linux/arm64 --push',
        );
        // BUILDX_CONFIG comes from the host config, exported before the temp DOCKER_CONFIG
        expect(hostCfg).toBeGreaterThan(-1);
        expect(lines[hostCfg]).toContain('cygpath -m "$HOST_CFG"');
        expect(lines[bx]).toContain('cygpath -m "$BX"');
        expect(hostCfg).toBeLessThan(bx);
        expect(bx).toBeLessThan(exportBx);
        expect(exportBx).toBeLessThan(cfg);
        expect(cfg).toBeLessThan(exportCfg);
        // never inside the temporary config
        expect(code).not.toMatch(/BUILDX_CONFIG=[^\n]*\$\{?(CFG|DOCKER_CONFIG)\b/);
        expect(lines[bx]).not.toMatch(/\$\{?(CFG|DOCKER_CONFIG)\b/);
        // the builder is printed before the first login, and the push names it
        expect(exportCfg).toBeLessThan(trap);
        expect(trap).toBeLessThan(inspect);
        expect(inspect).toBeLessThan(login);
        expect(lines[inspect]).toMatch(/exit 1; \}$/);
        expect(build).toBeGreaterThan(login);
        expect(code).toContain(`ghcr.io/mosherw/${image}:latest`);
        // only the context metadata (no credentials, no TLS keys) goes to the temp config
        expect(code).toContain('cp -R "$HOST_CFG/contexts/meta" "$CFG/contexts/"');
        expect(code).not.toMatch(/contexts\/tls|config\.json/);
      },
    );

    const pushCode = (heading: string): string => {
      const block = step(heading);
      const start = block.indexOf('```sh', block.indexOf('Then push.'));
      return block.slice(start, block.indexOf('\n```\n', start + 5));
    };

    it.each([['6. The server image'], ['R4. Push the image']])(
      'stops before the first token prompt unless sync-release runs the pinned BuildKit in %s (#108, C1-C4, C6)',
      (heading) => {
        const code = pushCode(heading);
        const lines = code.split(/\r?\n/).map((line) => line.trim());
        const at = (text: string): number => lines.findIndex((line) => line.startsWith(text));
        const exportCfg = at('export DOCKER_CONFIG="$CFG"');
        const inspect = at('docker buildx inspect sync-release ||');
        const bk = at("BK='moby/buildkit:");
        const nodes = at(
          `NODES="$(DOCKER_CONFIG="$HOST_CFG" docker buildx inspect sync-release | tr -d '\\r')" || NODES=''`,
        );
        const single = at(`[ "$(grep -c '^Endpoint:' <<<"$NODES")" = 1 ] &&`);
        const bootstrap = at(
          'DOCKER_CONFIG="$HOST_CFG" docker buildx inspect --bootstrap sync-release >/dev/null ||',
        );
        const run = at(
          `RUN="$(DOCKER_CONFIG="$HOST_CFG" docker inspect --type container -f '{{.Config.Image}}' buildx_buildkit_sync-release0 | tr -d '\\r')" || RUN=''`,
        );
        const compare = at('[ "$RUN" = "$BK" ] ||');
        const prompt = at("read -rs -p 'GHCR");
        const login = at('printf \'%s\' "$T" | docker login ghcr.io');
        for (const [name, i] of Object.entries({ bk, nodes, single, bootstrap, run, compare })) {
          expect(i, name).toBeGreaterThan(-1);
        }
        // the pinned reference, the same as every buildx create line
        expect(lines[bk]).toBe(`BK='${pinned}'`);
        // exactly one docker-container node named sync-release0 (C3)
        expect(lines[single]).toContain(`grep -Eq '^Driver: +docker-container$' <<<"$NODES"`);
        expect(lines[single]).toContain(`grep -Eq '^Name: +sync-release0$' <<<"$NODES"`);
        // every stop fails closed and says how to recover
        for (const i of [single, bootstrap, compare]) {
          expect(lines[i]).toContain('docker buildx rm sync-release');
          expect(lines[i]).toContain('create the pinned builder again');
          expect(lines[i]).toMatch(/exit 1; \}$/);
        }
        // order: the existing inspect, then the checks, then the first token prompt and login
        expect(exportCfg).toBeLessThan(inspect);
        expect(inspect).toBeLessThan(bk);
        expect(bk).toBeLessThan(nodes);
        expect(nodes).toBeLessThan(single);
        expect(single).toBeLessThan(bootstrap);
        expect(bootstrap).toBeLessThan(run);
        expect(run).toBeLessThan(compare);
        expect(compare).toBeLessThan(prompt);
        expect(prompt).toBeLessThan(login);
        // the host config only as a per-command prefix, never exported or reassigned (C4)
        expect(code.split('export DOCKER_CONFIG=').length - 1).toBe(1);
        expect(lines.filter((line) => line.startsWith('DOCKER_CONFIG='))).toEqual([
          lines[bootstrap],
        ]);
      },
    );

    it.each([['6. The server image'], ['R4. Push the image']])(
      'checks the builder again right before the build in %s (#145, #108 L-2)',
      (heading) => {
        const code = pushCode(heading);
        const lines = code.split(/\r?\n/).map((line) => line.trim());
        const at = (text: string): number => lines.findIndex((line) => line.startsWith(text));
        const nodes = at('NODES=');
        const single = at(`[ "$(grep -c '^Endpoint:' <<<"$NODES")" = 1 ] &&`);
        const run = at('RUN=');
        const compare = at('[ "$RUN" = "$BK" ] ||');
        const prompt = at('read -rs -p');
        const lastUnset = lines.lastIndexOf('unset T');
        const build = at('docker buildx build --builder sync-release');
        for (const [name, i] of Object.entries({ nodes, single, run, compare, prompt })) {
          expect(i, name).toBeGreaterThan(-1);
        }
        expect(lastUnset).toBeGreaterThan(prompt);
        expect(build).toBeGreaterThan(lastUnset);
        // after the last token, directly before the build: one comment, then a
        // byte-identical copy of the pre-prompt checks, without the bootstrap (RC1, RC6)
        const between = lines.slice(lastUnset + 1, build);
        expect(between.filter((line) => line.startsWith('#'))).toHaveLength(1);
        expect(between[0]).toMatch(/^# /);
        expect(between.slice(1)).toEqual([lines[nodes], lines[single], lines[run], lines[compare]]);
        // no bootstrap, no export, no token in the re-check (RC2)
        for (const line of between) {
          expect(line).not.toContain('--bootstrap');
          expect(line).not.toMatch(/\bexport\b/);
          expect(line).not.toMatch(/\$\{?[TS]\b/);
        }
        expect(code.split('export DOCKER_CONFIG=').length - 1).toBe(1);
        // every stop fails closed and says how to recover (RC3)
        for (const line of [between[2] ?? '', between[4] ?? '']) {
          expect(line).toMatch(/exit 1; \}$/);
          expect(line).toContain('docker buildx rm sync-release');
          expect(line).toContain('create the pinned builder again');
        }
        // the pre-prompt check stays before the first token prompt (RC4)
        expect(compare).toBeLessThan(prompt);
        // the prose says so (RC5)
        const flat = step(heading).replace(/\s+/g, ' ');
        expect(flat).toContain(
          heading.startsWith('6.')
            ? 'it checks the builder again the same way, without bootstrapping it'
            : 'checks it again right before `docker buildx build`',
        );
        if (heading.startsWith('6.')) {
          expect(flat).toContain('the `trap` has logged out, and you revoke both tokens');
        }
      },
    );

    it('has exactly two BK lines, identical checks in both push blocks (#108, C1, C6)', () => {
      const bkLines = doc.split(/\r?\n/).filter((line) => line.includes("BK='moby/buildkit:"));
      expect(bkLines).toHaveLength(2);
      for (const line of bkLines) expect(line.trim()).toBe(`BK='${pinned}'`);
      const checks = (code: string): string[] =>
        code
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) =>
            /^(BK=|NODES=|\[ "\$\(grep -c|DOCKER_CONFIG="\$HOST_CFG"|RUN=|\[ "\$RUN")/.test(line),
          );
      // 6 pre-prompt checks plus the re-check before the build (#145)
      expect(checks(pushCode('6. The server image'))).toHaveLength(10);
      expect(checks(pushCode('R4. Push the image'))).toEqual(
        checks(pushCode('6. The server image')),
      );
    });

    it('never pushes on another builder, and says so (C5, M-1)', () => {
      const pushes = shell
        .split(/\r?\n/)
        .filter((line) => /docker buildx build\b.*--push/.test(line));
      expect(pushes).toHaveLength(2);
      for (const line of pushes) expect(line).toContain('--builder sync-release');
      const push = step('6. The server image');
      const flat = push.replace(/\s+/g, ' ');
      expect(flat).toContain('The push runs on the `sync-release` builder');
      expect(flat).toContain('the push never uses it');
      expect(push).not.toMatch(/repeat the block/);
      // the builder is created before the push block
      expect(push.indexOf('docker buildx create')).toBeLessThan(
        push.indexOf('export BUILDX_CONFIG="$BX"'),
      );
    });

    it('creates the builder and pushes with the same Docker context (#122, #108 L-3)', () => {
      const flat = step('6. The server image').replace(/\s+/g, ' ');
      expect(flat).toContain(
        'Create the builder and run the push block with the same current Docker context',
      );
    });

    it('switches the host back from the release builder after the release (L-2)', () => {
      expect(step('6. The server image')).toContain('`docker buildx use default`');
      expect(step('R6. After the reader release')).toContain('`docker buildx use default`');
    });

    it('has a bump note with the advisory check in Before you start (C4, L-3)', () => {
      const before = doc
        .slice(doc.indexOf('## Before you start'), doc.indexOf('## Phase A'))
        .replace(/\s+/g, ' ');
      for (const text of [
        pinned,
        'https://github.com/moby/buildkit/security/advisories',
        'When you start each release, check the',
        'if the pinned version is affected, bump it first, in its own PR',
        'own reviewed PR',
        'docker buildx imagetools inspect moby/buildkit:<vX.Y.Z>',
        'never `latest`, `buildx-stable-1`, `master`, `nightly` or an rc',
        '`attestation-manifest`',
        "--format '{{json .Provenance}}'",
        'https://github.com/moby/buildkit.git#refs/tags/<vX.Y.Z>',
        'every `docker buildx create` line',
        'the `BK=` line of both push blocks',
        'old and new index digests',
        '`docker buildx rm sync-release`',
      ]) {
        expect(before, text).toContain(text);
      }
    });
  });

  it('says which PR to release when there is no separate release PR (#81 AC5)', () => {
    const which = step('Which PR');
    expect(which).toContain('gh pr list --state merged --base main');
    expect(which).toContain('mergeCommit');
    expect(which).toMatch(/no separate release PR/);
    expect(which).toContain('newest merged PR on `main`');
  });

  it('treats the shared index.docker.io entry as unprovable and revocation as the control (#81 AC6, R6)', () => {
    const push = step('6. The server image');
    const flat = push.replace(/\s+/g, ' ');
    for (const text of [
      '**Before the push block**',
      'Docker Desktop',
      'https://index.docker.io/v1/',
      'cannot be told apart from a leftover release login',
      'proves no logout',
      '`ghcr.io` must not be listed',
      'Revoking the Docker Hub token (below) is the control, and it is mandatory.',
      'This is mandatory whatever the lists show',
    ]) {
      expect(flat, text).toContain(text);
    }
    expect(push.indexOf('**Before the push block**')).toBeLessThan(push.indexOf('docker login'));
    expect(flat).not.toMatch(/neither may show `ghcr\.io` or `index\.docker\.io`/);
  });

  it('has the first-release ownership checklist and the npm settings (C5, E2)', () => {
    expect(doc).toMatch(/^### 0\. First release only: ownership checklist/m);
    expect(doc.replace(/\s+/g, ' ')).toContain('Bypass two-factor authentication');
    expect(doc.replace(/\s+/g, ' ')).toContain(
      'Require two-factor authentication or a granular access token',
    );
    expect(doc).toContain('npm access list packages @mosherw');
  });

  it('revokes the npm token right after the publish, with the lifecycle rules (L13)', () => {
    expect(doc).toMatch(/### 5\. Revoke the npm token/);
    expect(doc).toContain('1 day');
    expect(doc).toMatch(/clipboard/i);
    expect(doc).toContain('step 3 with a new token');
  });

  it('puts the integrity values and the image digest in the release notes (L5)', () => {
    const notes = step('7. GitHub release notes');
    expect(notes).toContain('sha512-');
    expect(notes).toContain('sha256:');
  });

  it('states the residual risk and the known limits', () => {
    expect(doc).toMatch(/^## Residual risk$/m);
    expect(doc).toMatch(/^## Known limits$/m);
    expect(doc).toContain('provenance');
  });

  it('states that packing ignores every pnpmfile and the residual (#63, ADR 0021, R6)', () => {
    const flat = (text: string): string => text.replace(/\s+/g, ' ');
    const limits = flat(doc.slice(doc.indexOf('## Known limits')));
    for (const text of [
      '--config.ignore-pnpmfile=true',
      'pnpm-workspace.yaml',
      'configDependencies',
      'outer',
      'release-relevant',
      '(docs/decisions/0021-pack-with-pnpmfiles-ignored.md)',
      // security A1: the early fail through `pnpm run`'s exported setting
      'exports it to the script as `npm_config_pnpmfile`',
      'fails closed',
    ]) {
      expect(limits, text).toContain(text);
    }
  });

  it('states the tarball reproducibility scope and the after-bump checks (#53, ADR 0020)', () => {
    const flat = (text: string): string => text.replace(/\s+/g, ' ');
    const limits = flat(doc.slice(doc.indexOf('## Known limits')));
    for (const text of [
      'linux/amd64',
      'workspace:',
      'pnpmfile',
      'gzip',
      'host OS',
      'zlib',
      'step 4',
      '(docs/decisions/0020-deterministic-packed-manifests.md)',
      // #139, ADR 0029 (security M1, L6)
      '`MODE=image-bump`',
      'a regression check, not a tamper defence',
      '(docs/decisions/0029-node-image-bump-verification.md)',
      'run QA dry runs on the release PR',
    ]) {
      expect(limits, text).toContain(text);
    }
    expect(limits).not.toContain('0019');
    const before = flat(doc.slice(doc.indexOf('## Before you start'), doc.indexOf('## Phase A')));
    for (const text of [
      // R4 (provenance of a new digest)
      'own PR',
      'second person',
      'docker buildx imagetools inspect docker.io/library/node:24',
      'attestation-manifest',
      'Provenance',
      'node --version',
      'https://nodejs.org/dist/index.json',
      'linux/amd64',
      // R5 (two runs on the new digest, compared by machine; #139 image-bump)
      'MODE=image-bump',
      'twice',
      'cp "$REL/out/INTEGRITY.txt" "$REL/integrity-run1.txt"',
      'diff "$REL/integrity-run1.txt" "$REL/out/INTEGRITY.txt"',
      'identical',
      'baseline',
    ]) {
      expect(before, text).toContain(text);
    }
    expect(before).not.toContain('expect new integrity values');
  });
});

describe('RELEASING.md reader image release (#77, ADR 0023, security.md controls 4-9, 11)', () => {
  const doc = read('RELEASING.md');
  const start = doc.indexOf('\n## Reader image release\n');
  const reader = start === -1 ? '' : doc.slice(start, doc.indexOf('\n## ', start + 4));
  const sub = (heading: string): string => {
    const at = reader.indexOf(`\n### ${heading}`);
    expect(at, heading).toBeGreaterThanOrEqual(0);
    const next = reader.slice(at + 5).search(/\n##+ /);
    return next === -1 ? reader.slice(at) : reader.slice(at, at + 5 + next);
  };
  const tagBlock = sub('R1. Tag on the host');
  const checkBlock = sub('R3. Check the image');
  const pushBlock = sub('R4. Push the image');
  // Built at run time so this file doesn't match itself.
  const placeholderMirror = ['docker.io/', 'mosherw/'].join('');

  it('keeps the reader REL and IMG in mktemp folders outside the repo and removes only those (#101)', () => {
    const setup = reader.slice(reader.indexOf('export REL="$(mktemp -d)"'));
    expect(setup).toContain('export REL="$(mktemp -d)"');
    expect(setup).toContain('export IMG="$(mktemp -d)"');
    expect(sub('R6. After the reader release')).toContain('rm -rf "$IMG" "$REL"');
    const dryRun = sub('Reader dry run (QA)');
    expect(dryRun).toContain('IMG="$(mktemp -d)"');
    expect(dryRun).toContain('rm -rf "$IMG"');
  });

  it('is one section between step 8 and the dry run, linked from the intro', () => {
    expect(start).toBeGreaterThan(doc.indexOf('### 8. After the release'));
    expect(start).toBeLessThan(doc.indexOf('\n## Dry run (QA)'));
    expect(doc.slice(0, doc.indexOf('\n## The rule'))).toContain(
      '[Reader image release](#reader-image-release)',
    );
    expect(reader).toContain('reader-v$RV');
    expect(reader).toMatch(/do not release the reader image until #27 and #28 are closed/i);
  });

  it('tags only after the blockers are fixed in RM, with no date heuristic (L1)', () => {
    expect(tagBlock).toContain('BLOCKERS="27 28"');
    expect(tagBlock).toContain('gh issue view "$n" --json state,stateReason');
    expect(tagBlock).toContain('CLOSED');
    expect(tagBlock).toContain('[ "$S" != \'CLOSED COMPLETED\' ]');
    expect(tagBlock).toContain('closedByPullRequestsReferences');
    expect(tagBlock).toContain('git merge-base --is-ancestor "$MC" "$RM"');
    expect(tagBlock).toMatch(/read -r -p "Type yes[^"]*" OK/);
    expect(tagBlock).not.toMatch(/closedAt|committerdate|%cI|%ct/);
  });

  it('tags a checked commit of origin/main and pushes only that tag (control 4)', () => {
    expect(tagBlock).toContain('[[ "$RV" =~ ^[0-9]+\\.[0-9]+\\.[0-9]+$ ]]');
    expect(tagBlock).toContain('RM="${RM:-$(git rev-parse origin/main)}"');
    expect(tagBlock).toContain('[[ "$RM" =~ ^[0-9a-f]{40}$ ]]');
    expect(tagBlock).toContain('git merge-base --is-ancestor "$RM" origin/main');
    for (const file of [
      'apps/reader/package.json',
      'apps/reader/src/config/version.ts',
      'apps/reader/CHANGELOG.md',
    ]) {
      expect(tagBlock, file).toContain(`git show "$RM:${file}"`);
    }
    expect(tagBlock).toContain(`grep -q '"private": true'`);
    expect(tagBlock).toContain('git rev-parse -q --verify "refs/tags/reader-v$RV"');
    expect(tagBlock).toContain('git ls-remote --exit-code --tags origin "refs/tags/reader-v$RV"');
    expect(tagBlock).toContain('git tag -a "reader-v$RV" "$RM" -m "reader-v$RV"');
    const pushes = reader.split(/\r?\n/).filter((line) => /\bgit push\b/.test(line));
    expect(pushes).toEqual(['  git push origin "refs/tags/reader-v$RV"']);
  });

  it('checks the image from a fresh clone and marks it checked only at the end (control 5, M1)', () => {
    expect(checkBlock).toContain('git clone --quiet --branch "$REF" --depth 1 "$SRC_URL" "$D/src"');
    expect(checkBlock).toContain('[ "$(git -C "$D/src" rev-parse HEAD)" = "$RM" ]');
    expect(checkBlock).toContain('[ -z "$(git -C "$D/src" status --porcelain --ignored)" ]');
    expect(checkBlock).toContain('rm -rf "$D/src" "$D/checked"');
    expect(checkBlock).toContain('/health');
    expect(checkBlock).toContain('\\"version\\":\\"$RV\\"');
    expect(checkBlock).toContain('id -u');
    expect(checkBlock).toContain("-name '*.map'");
    expect(checkBlock).toContain('org.opencontainers.image.revision=$RM');
    expect(checkBlock).toContain('--platform linux/arm64');
    // The check container gets no env, no mount and no credential.
    const run = checkBlock.split(/\r?\n/).find((line) => /docker run\b/.test(line)) ?? '';
    expect(run).toBe(
      '  docker run -d --name sync-reader-health "sync-reader-check:$RV" >/dev/null',
    );
    const code = checkBlock.slice(checkBlock.indexOf('```sh'), checkBlock.lastIndexOf('```'));
    const lines = code.split(/\r?\n/).filter((line) => line.trim() !== '' && line !== ')');
    expect(lines.at(-2)).toBe('  echo "$RM" > "$D/checked"');
  });

  it('pushes only a checked clone, with the step 6 credential pattern (control 6, M1, C3)', () => {
    const code = pushBlock.slice(pushBlock.indexOf('```sh'));
    const guard = code.indexOf('[ "$(tail -n 1 "$D/checked")" = "$RM" ]');
    const head = code.indexOf('[ "$(git -C "$D/src" rev-parse HEAD)" = "$RM" ]');
    const clean = code.indexOf('[ -z "$(git -C "$D/src" status --porcelain --ignored)" ]');
    const login = code.indexOf('docker login');
    for (const at of [guard, head, clean]) {
      expect(at).toBeGreaterThan(-1);
      expect(at).toBeLessThan(login);
    }
    expect(code).toContain('export DOCKER_CONFIG="$CFG"');
    const trap = /trap '([^']*docker logout[^']*)' EXIT/.exec(code)?.[1] ?? '';
    expect(trap).toMatch(/docker logout ghcr\.io[^;]*\|\| true/);
    expect(trap).toMatch(/docker logout docker\.io[^;]*\|\| true/);
    expect(trap).toContain('rm -rf "$DOCKER_CONFIG"');
    expect(code.indexOf("trap 'docker logout ghcr.io")).toBeLessThan(login);
    expect(code).toContain('read -rs -p');
    expect(code).toContain(`printf '%s' "$T" | docker login ghcr.io -u mosherw --password-stdin`);
    expect(code).toContain(
      `printf '%s' "$T" | docker login docker.io -u moshewin --password-stdin`,
    );
    expect(code.split('unset T').length - 1).toBe(2);
    expect(code).toContain('--platform linux/amd64,linux/arm64 --push');
    for (const tag of ['$RV', '$MAJOR.$MINOR', '$MAJOR', 'latest']) {
      expect(code, tag).toContain(`ghcr.io/mosherw/sync-system-reader:${tag}`);
      expect(code, tag).toContain(`docker.io/moshewin/sync-system-reader:${tag}`);
    }
    expect(code).toContain('imagetools inspect "ghcr.io/mosherw/sync-system-reader:$RV"');
    expect(code).toContain('imagetools inspect "docker.io/moshewin/sync-system-reader:$RV"');
    expect(pushBlock).toMatch(/revoke\s+both registry tokens/i);
    expect(pushBlock).toContain('(#6-the-server-image-on-the-host)');
  });

  it('counts ignored files in the R3/R4 clone checks, like step 6 (#146)', () => {
    for (const [name, block] of [
      ['R3', checkBlock],
      ['R4', pushBlock],
    ] as const) {
      expect(block, name).not.toMatch(/git -C "\$D\/src" status --porcelain\)/);
    }
  });

  it('creates the GHCR token with write:packages only and checks its scopes (control 7, M2)', () => {
    expect(pushBlock).toContain('https://github.com/settings/tokens/new?scopes=write:packages');
    expect(pushBlock).toMatch(/if `repo` is ticked,\s+untick it/);
    expect(pushBlock).toContain('"Read & Write"');
    // #82, L-1: the push block checks the scopes with GitHub too
    expectScopeCheck(pushBlock, "read -rs -p 'GHCR token (write:packages only): ' T");
  });

  it('creates the GitHub release from the existing tag, never as Latest (control 8, L2)', () => {
    expect(sub('R5. GitHub release')).toContain(
      'gh release create "reader-v$RV" --verify-tag --latest=false',
    );
  });

  it('checks anonymous pulls in a cleaned-up temporary config (control 9, L4)', () => {
    const after = sub('R6. After the reader release');
    expect(after).toContain('set the GHCR package `sync-system-reader` public');
    const code = after.slice(after.indexOf('```sh'));
    expect(code).toMatch(/^\( set -euo pipefail$/m);
    expect(code).toContain('export MSYS_NO_PATHCONV=1');
    expect(code).toContain('CFG="$(cygpath -m "$CFG")"');
    expect(code).toContain(`trap 'rm -rf "$DOCKER_CONFIG"' EXIT`);
    expect(code).toContain('docker pull');
    expect(code).not.toContain('docker login');
  });

  it('has a reader dry run that never tags, logs in or pushes', () => {
    const dry = sub('Reader dry run (QA)');
    expect(dry).toContain('cygpath -m "$(pwd)"');
    expect(dry).toMatch(/Never run R1, R4 or R5/);
    expect(dry).not.toMatch(/docker login|git tag|--push/);
  });

  it('step 2 has a check mode that packs and compares no npm package (#128)', () => {
    const at = doc.indexOf('### 2. Build container');
    expect(at).toBeGreaterThanOrEqual(0);
    const next = doc.slice(at + 4).search(/\n##+ /);
    const step2 = doc.slice(at, at + 4 + next);
    // MODE is validated on the host before anything is created.
    const allow = step2.indexOf(`case "$MODE" in release|dry-run|check|image-bump)`);
    expect(allow).toBeGreaterThan(-1);
    expect(allow).toBeLessThan(step2.indexOf('git bundle create'));
    // The container script: no other single quote, all checks before the MODE branch.
    const open = step2.indexOf("bash -c '") + "bash -c '".length;
    const script = step2.slice(open, step2.indexOf("' >/dev/null", open));
    expect(script).not.toContain("'");
    const branch = script.indexOf('if [ "$MODE" = check ]; then');
    expect(branch).toBeGreaterThan(-1);
    for (const cmd of [
      'pnpm install --frozen-lockfile',
      'pnpm audit --audit-level=high',
      'pnpm lint',
      'pnpm typecheck',
      'pnpm test',
      'pnpm build',
      'pnpm smoke',
    ]) {
      const cmdAt = script.indexOf(cmd);
      expect(cmdAt, cmd).toBeGreaterThan(-1);
      expect(cmdAt, cmd).toBeLessThan(branch);
    }
    // The #92 guard path and the release path are still there.
    expect(script.indexOf('pnpm release:dry-run')).toBeGreaterThan(script.indexOf('pnpm smoke'));
    expect(script).toContain('pnpm pack:check --out /out');
    const checkBranch = script.slice(branch, script.indexOf('elif', branch));
    expect(checkBranch).not.toContain('pack:check');
    expect(checkBranch).not.toContain('release:dry-run');
    expect(checkBranch).not.toContain('/out');
    // On the host, the output copy and the integrity lines are skipped for check.
    const host = step2.slice(step2.indexOf('docker start -a sync-release-build'));
    const guard = host.indexOf('if [ "$MODE" = check ]; then');
    const otherwise = host.indexOf('else', guard);
    const copy = host.indexOf('docker cp sync-release-build:/out "$H/out"');
    expect(guard).toBeGreaterThan(-1);
    expect(otherwise).toBeGreaterThan(guard);
    expect(copy).toBeGreaterThan(otherwise);
    expect(host.indexOf('cat "$H/out/INTEGRITY.txt"')).toBeGreaterThan(copy);
    expect(host.indexOf('fi', copy)).toBeGreaterThan(copy);
  });

  it('runs R2 with MODE=check and no integrity lines to ignore (#128)', () => {
    const r2 = sub('R2. Checks in the build container');
    expect(r2).toContain('export REF="reader-v$RV" M="$RM" MODE=check');
    expect(r2).toContain('unset REF M MODE');
    expect(r2).toContain('(#dry-run-qa)');
    expect(r2).not.toContain('MODE=dry-run');
    expect(r2).not.toMatch(/ignore the integrity lines/i);
  });

  it('explains the integrity mismatch where the #92 check runs (#100)', () => {
    const at = doc.indexOf('\n## Dry run (QA)');
    expect(at).toBeGreaterThanOrEqual(0);
    const dry = doc.slice(at, doc.indexOf('\n## ', at + 4));
    const step1 = dry.slice(dry.indexOf('1. Run the **step 2** block'), dry.indexOf('\n2. '));
    expect(step1).toContain('dist.integrity');
    expect(step1).toContain('A **mismatch** fails the run');
    expect(step1).toContain('bump the version');
  });

  it('never pushes to the placeholder namespace and keeps the npm bans', () => {
    expect(reader).not.toContain(placeholderMirror);
    for (const banned of ['docker login -p', 'set -x', 'echo $T', 'echo "$T"', 'npm publish']) {
      expect(reader, banned).not.toContain(banned);
    }
  });
});

describe('Node image bump mode (#139, ADR 0029, security C7, C8)', () => {
  const doc = read('RELEASING.md');
  /** From `\n<level> <heading>` up to the next heading of that level or higher. */
  const section = (heading: string, level: '##' | '###'): string => {
    const start = doc.indexOf(`\n${level} ${heading}`);
    expect(start, heading).toBeGreaterThanOrEqual(0);
    const next = doc.slice(start + 1).search(new RegExp(`\\n#{2,${level.length}} `));
    return next === -1 ? doc.slice(start) : doc.slice(start, start + 1 + next);
  };
  const step2 = section('2. Build container', '###');
  const open = step2.indexOf("bash -c '") + "bash -c '".length;
  const script = step2.slice(open, step2.indexOf("' >/dev/null", open));

  it('allows exactly release, dry-run, check and image-bump, release by default (C7)', () => {
    const cases = [...step2.matchAll(/case "\$MODE" in ([^)]*)\)/g)].map((m) => m[1]);
    expect(cases).toEqual(['release|dry-run|check|image-bump']);
    expect(step2.indexOf('case "$MODE" in')).toBeLessThan(step2.indexOf('git bundle create'));
    expect(step2.indexOf('case "$MODE" in')).toBeLessThan(step2.indexOf('rm -rf'));
    expect(step2).toContain('MODE="${MODE:-release}"');
  });

  it('gives image-bump the release commands, never the #92 path (C7)', () => {
    // Exactly three branches: check, dry-run, and the final else (release and image-bump).
    expect(script).not.toContain('image-bump');
    expect([...script.matchAll(/\b(?:el)?if \[/g)].map((m) => m[0])).toEqual(['if [', 'elif [']);
    expect(script).toContain('if [ "$MODE" = check ]; then');
    const elif = script.indexOf('elif [ "$MODE" = dry-run ]; then');
    const otherwise = script.indexOf('else', elif + 'elif'.length);
    expect(elif).toBeGreaterThan(-1);
    expect(otherwise).toBeGreaterThan(elif);
    const dryRun = script.slice(elif, otherwise);
    const release = script.slice(otherwise, script.lastIndexOf('fi'));
    expect(dryRun).toContain('pnpm release:dry-run');
    expect(script.split('pnpm release:dry-run')).toHaveLength(2);
    expect(release).toContain('pnpm pack:check --out /out');
    expect(release).not.toContain('release:dry-run');
    expect(script).not.toContain('npm publish');
  });

  it('says only the Node image bump sets image-bump (C8)', () => {
    const flat = step2.slice(step2.indexOf('`MODE` is `release`')).replace(/\s+/g, ' ');
    expect(flat).toContain('`image-bump`');
    expect(flat).toContain('Only the Node image bump in [Before you start](#before-you-start)');
    expect(flat).toContain('no registry lookup');
    expect(flat).toContain('(docs/decisions/0029-node-image-bump-verification.md)');
    // Outside "Before you start", step 2 and "Known limits", no image-bump at all.
    let rest = doc;
    for (const part of [section('Before you start', '##'), step2, section('Known limits', '##')]) {
      rest = rest.replace(part, '');
    }
    expect(rest).not.toContain('image-bump');
    expect(section('Dry run (QA)', '##')).toContain('MODE=dry-run');
  });

  describe('the bump procedure (#139 AC1-AC3, AC7, security C1, C6, C13-C15)', () => {
    const before = section('Before you start', '##');
    const bump = before.slice(
      before.indexOf('Bump the Node image only'),
      before.indexOf("NODE_IMAGE='node:24@"),
    );
    const flat = bump.replace(/\s+/g, ' ');
    const code = [...bump.matchAll(/```sh\r?\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');
    const check = code.find((block) => block.includes('same-content.ts')) ?? '';
    const lines = check.split(/\r?\n/).map((line) => line.trim());
    const at = (text: string): number => lines.findIndex((line) => line.startsWith(text));

    it('sets MODE=image-bump only in the bump bullets, never MODE=dry-run (C8, C15)', () => {
      expect(bump).toContain('export REL="$(mktemp -d)" MODE=image-bump');
      const count = (text: string): number => text.split('MODE=image-bump').length - 1;
      const limits = section('Known limits', '##');
      expect(count(limits)).toBe(1);
      expect(count(doc)).toBe(count(bump) + count(limits));
      expect(bump).not.toContain('MODE=dry-run');
      expect(flat).not.toMatch(/\bignore (the|a|any) (failure|error|mismatch)/i);
      expect(flat).not.toMatch(/treat a failed run as passed/i);
    });

    it('builds the old content first, on main, then two runs on the new digest (AC2, C6)', () => {
      const old = bump.indexOf('mv "$REL/out" "$REL/old"');
      const replace = bump.indexOf('Replace the digest in every block');
      expect(bump.indexOf('export OLD_M="$(git rev-parse main)"')).toBeGreaterThan(-1);
      expect(bump).toContain('export REF=main M="$OLD_M"');
      expect(old).toBeGreaterThan(-1);
      expect(old).toBeLessThan(replace);
      for (const text of [
        'twice',
        'cp "$REL/out/INTEGRITY.txt" "$REL/integrity-run1.txt"',
        'diff "$REL/integrity-run1.txt" "$REL/out/INTEGRITY.txt"',
        'identical',
        'baseline; record them in the PR',
      ]) {
        expect(flat.indexOf(text), text).toBeGreaterThan(flat.indexOf('Replace the digest'));
      }
    });

    it('checks the content in the old image, offline and read-only (C13, C14)', () => {
      expect(lines[0]).toBe('( set -euo pipefail');
      expect(lines[1]).toBe('export MSYS_NO_PATHCONV=1');
      expect(lines.at(-2)).toBe(')');
      expect(check).toContain('git show "$1":RELEASING.md');
      expect(check).toContain('OLD_NODE_IMAGE="$(PIN "$OLD_M")"; NEW_NODE_IMAGE="$(PIN "$M")"');
      const pinCheck = at('[[ "$OLD_NODE_IMAGE" =~ ^node:24@sha256:[0-9a-f]{64}$ ]] ||');
      const newCheck = at('[[ "$NEW_NODE_IMAGE" =~ ^node:24@sha256:[0-9a-f]{64}$ ]] ||');
      const differ = at('[ "$OLD_NODE_IMAGE" != "$NEW_NODE_IMAGE" ] ||');
      const dirs = at('for d in "$REL/old" "$REL/out"; do [ -d "$d" ] && [ ! -L "$d" ] ||');
      const run = at('out="$(docker run --rm --network none --read-only');
      for (const [name, index] of Object.entries({ pinCheck, newCheck, differ, dirs })) {
        expect(index, name).toBeGreaterThan(-1);
        expect(index, name).toBeLessThan(run);
      }
      expect(check).toContain('H="$(cygpath -m "$REL")"');
      expect(check).toContain('S="$(cygpath -m "$S")"');
      const docker = check.slice(check.indexOf('docker run'), check.indexOf('/old /new)"'));
      for (const flag of ['--cap-drop ALL', '--security-opt no-new-privileges', '-w /src']) {
        expect(docker, flag).toContain(flag);
      }
      for (const mount of ['"$S:/src:ro"', '"$H/old:/old:ro"', '"$H/out:/new:ro"']) {
        expect(docker, mount).toContain(`-v ${mount}`);
      }
      expect(docker).toContain('"$OLD_NODE_IMAGE" node scripts/release/same-content.ts');
      expect(docker).not.toMatch(/\s(-e|--env|--env-file|-p|--publish|--privileged)\s/);
      expect(check).toContain("grep -qx 'same-content: ok'");
    });

    it('scopes the check honestly and explains the new baseline (AC3, AC7, C1)', () => {
      for (const text of [
        'three `<file> content-sha512-...` lines',
        'stops the bump',
        'never re-run it with another old build',
        'regression check',
        'stays the defence against a tampered image',
        '`dist.integrity`',
        'zlib',
        'next packages release',
        'unset MODE REF M OLD_M REL',
      ]) {
        expect(flat, text).toContain(text);
      }
    });
  });

  it('pins one Node image digest everywhere in the doc, so the bump and the build agree', () => {
    // The bump reads the old pin from the first NODE_IMAGE line; every other
    // literal digest (step 2 build, reader image, rehearsals) must match it.
    const pins = [...doc.matchAll(/node:24@sha256:([0-9a-f]{64})\b/g)].map((m) => m[1]);
    expect(pins.length).toBeGreaterThanOrEqual(4);
    expect(new Set(pins).size).toBe(1);
    expect(doc).toMatch(/^NODE_IMAGE='node:24@sha256:[0-9a-f]{64}'$/m);
  });
});

describe('release candidate 1.1.0 (AC48, AC49)', () => {
  const GROUP_DIRS = [...PUBLISHED_DIRS, 'apps/sync-server'] as const;

  it.each(GROUP_DIRS)('%s is at 1.1.0 and keeps its 1.0.0 changelog entry', (dir) => {
    expect(manifest(dir).version).toBe('1.1.0');
    const changelog = read(join(dir, 'CHANGELOG.md'));
    expect(changelog).toMatch(new RegExp(`^# ${manifest(dir).name}$`, 'm'));
    expect(changelog).toMatch(/^## 1\.1\.0$/m);
    expect(changelog).toMatch(/^## 1\.0\.0$/m);
  });

  it('keeps the reader private at its own 1.0.0, outside the group (ADR 0023 B1)', () => {
    expect(manifest('apps/reader').version).toBe('1.0.0');
    expect(manifest('apps/reader').private).toBe(true);
    expect(read('apps/reader/src/config/version.ts')).toMatch(
      /^export const READER_VERSION = '1\.0\.0';$/m,
    );
    const changelog = read('apps/reader/CHANGELOG.md');
    expect(changelog).toMatch(/^# @mosherw\/sync-system-reader$/m);
    expect(changelog).toMatch(/^## 1\.0\.0$/m);
    const config = JSON.parse(read('.changeset/config.json')) as {
      fixed: string[][];
      ignore: string[];
    };
    expect(config.ignore).toEqual(['@mosherw/sync-system-reader']);
    expect(config.fixed.flat()).not.toContain('@mosherw/sync-system-reader');
  });

  it('states protocol 1 with minimum 1 and the notes for pre-release builds', () => {
    const entry = read('apps/sync-server/CHANGELOG.md').replace(/\s+/g, ' ');
    for (const text of [
      '`PROTOCOL_VERSION = 1`',
      '`MIN_CLIENT_PROTOCOL_VERSION = 1`',
      'Join by group ID removed (#10)',
      'Token format 2 (#13)',
      '`MAX_BUFFERED_BYTES` minimum',
      'Storage can now be Redis',
      'stopping every instance',
      'Unknown look-alike env variables stop startup (#36)',
      'GPL-3.0-only',
    ]) {
      expect(entry, text).toContain(text);
    }
    for (const dir of PUBLISHED_DIRS) {
      expect(read(join(dir, 'CHANGELOG.md')).replace(/\s+/g, ' ')).toContain(
        'Join by group ID removed (#10)',
      );
    }
  });

  it('has consumed the first changeset', () => {
    expect(existsSync(join(repoRoot, '.changeset/v1-first-release.md'))).toBe(false);
  });
});

// --- #200: the release code moved from RELEASING.md blocks to scripts/release ---
// Each test below is the script-side replacement of a RELEASING.md block test
// above (security #200 C11: no assertion is dropped without a replacement of
// equal or greater strength). The prose tests keep reading RELEASING.md.

describe('release.sh code (#200, migrated from the RELEASING.md blocks, C11)', () => {
  const doc = read('RELEASING.md');
  const shDir = join(repoRoot, 'scripts', 'release', 'sh');
  const files: [string, string][] = [
    ['scripts/release/release.sh', read('scripts/release/release.sh')],
    ...readdirSync(shDir)
      .filter((name) => name.endsWith('.sh'))
      .sort()
      .map((name): [string, string] => [
        `scripts/release/sh/${name}`,
        read(`scripts/release/sh/${name}`),
      ]),
  ];
  /** All release script code: release.sh and sh/*.sh. */
  const script = files.map(([, text]) => text).join('\n');
  const codeLines = (text: string): string[] =>
    text.split(/\r?\n/).filter((line) => !/^\s*#/.test(line));

  /**
   * The lines of the function `name() (` or `name() {` up to its closer at
   * column 0. Fails closed (C11): a missing, duplicated, wrong-kind or
   * unbalanced function throws, never returns an empty text.
   */
  const fn = (name: string, kind: 'subshell' | 'brace' = 'subshell'): string[] => {
    const open = kind === 'subshell' ? '(' : '{';
    const closer = kind === 'subshell' ? ')' : '}';
    const hits: string[][] = [];
    for (const [, text] of files) {
      const lines = text.split(/\r?\n/);
      lines.forEach((line, i) => {
        if (line !== `${name}() ${open}`) return;
        const end = lines.findIndex((l, j) => j > i && l === closer);
        if (end === -1) throw new Error(`${name}: no closing ${closer}`);
        const body = lines.slice(i, end + 1);
        if (body.slice(1, -1).some((l) => /^[a-z_][a-z0-9_]*\(\) [({]$/.test(l))) {
          throw new Error(`${name}: unbalanced extraction`);
        }
        hits.push(body);
      });
    }
    if (hits.length !== 1) throw new Error(`${name}: ${hits.length} ${kind} definitions`);
    return hits[0] as string[];
  };
  const text = (name: string, kind?: 'subshell' | 'brace'): string => fn(name, kind).join('\n');
  /** Index of the first line whose trimmed text starts with `start` (-1 if none). */
  const at = (lines: string[], start: string): number =>
    lines.findIndex((line) => line.trim().startsWith(start));

  const VERSION_RE = '^[0-9]+\\.[0-9]+\\.[0-9]+$';
  const expectStrictVersion = (line: string | undefined): void => {
    const src = /=~ (\S+) (\]\]|&&)/.exec(line ?? '')?.[1] ?? '';
    expect(src, line).toBe(VERSION_RE);
    const re = new RegExp(src);
    for (const ok of ['1.0.0', '10.2.33']) expect(re.test(ok), ok).toBe(true);
    for (const bad of ['1/../..', '1.0', 'v1.0.0', '1.0.0-rc.1', '', '1.0.0 ', ' 1.0.0', '1.0']) {
      expect(re.test(bad), JSON.stringify(bad)).toBe(false);
    }
  };

  // C11: on bash systems, fn() agrees with bash's own view of the function
  it.skipIf(process.platform === 'win32')('extracts the same functions bash sees', () => {
    const sources = ['pins', 'common', 'phase-a', 'phase-b', 'reader']
      .map((name) => `source scripts/release/sh/${name}.sh`)
      .join('; ');
    for (const name of ['step_4_publish', 'push_image', 'build_container', 'r1_tag']) {
      const declared = execFileSync('bash', ['-c', `${sources}; declare -f ${name}`], {
        cwd: repoRoot,
        encoding: 'utf8',
      });
      for (const message of text(name).matchAll(/\|\| die '([^']+)'/g)) {
        expect(declared, `${name}: ${message[1]}`).toContain(message[1]);
      }
    }
  });

  it('bans npm login, OTPs, workspace publishes, token env and xtrace in the script and the doc', () => {
    for (const source of [script, doc]) {
      for (const banned of [
        '--otp',
        'npm login',
        'pnpm -r publish',
        'changeset publish',
        '-e NPM_TOKEN',
        '--env-file',
        'export NPM_TOKEN',
        'set -x',
      ]) {
        expect(source, banned).not.toContain(banned);
      }
      expect(source).not.toMatch(/echo[^\n]*\$\{?NPM_TOKEN/);
      for (const token of source.matchAll(/_authToken=(\S*)/g)) {
        expect(token[1], token[0]).toMatch(/^%s/);
      }
    }
    expect(doc).not.toMatch(/\bNPM_TOKEN=/);
    // in the script only the declaration of the empty local (C2)
    const assigned = codeLines(script).filter((line) => /\bNPM_TOKEN=/.test(line));
    expect(assigned.map((line) => line.trim())).toEqual([
      "local NPM_TOKEN='' SAME='' C=sync-release-publish H=''",
    ]);
  });

  it('publishes tarballs by path with --access public and --ignore-scripts (step 4)', () => {
    const publishes = codeLines(script).filter((line) => /\bnpm publish\b/.test(line));
    expect(publishes).toHaveLength(1);
    expect(publishes[0]).toContain('npm publish "/release/$2" --access public --ignore-scripts');
    const publish = text('step_4_publish');
    for (const pkg of ['protocol', 'client', 'react']) {
      expect(publish).toContain(
        `publish @mosherw/sync-system-${pkg} "mosherw-sync-system-${pkg}-$V.tgz"`,
      );
      expect(text('publish_checks', 'brace')).toContain(`mosherw-sync-system-${pkg}-$V.tgz`);
    }
  });

  it('checks the tarballs before the token exists (L8) and the registry after the revocation', () => {
    const checks = text('publish_checks', 'brace');
    for (const check of [
      'find /release -mindepth 1 ! -type f',
      'tar -xOzf',
      'sha512-',
      'diff "$H/recomputed.txt"',
    ]) {
      expect(checks, check).toContain(check);
    }
    const publish = fn('step_4_publish');
    expect(at(publish, 'publish_checks')).toBeGreaterThan(-1);
    expect(at(publish, 'publish_checks')).toBeLessThan(at(publish, 'read -rs'));
    expect(publish.join('\n')).not.toContain('dist.integrity');
    expect(text('step_5_verify_registry')).toContain('dist.integrity');
    const steps = fn('phase_b_steps', 'brace');
    expect(at(steps, 'step_5_revoke')).toBeLessThan(at(steps, 'step_5_verify_registry'));
    expect(at(steps, 'step_4_no_container_left')).toBe(at(steps, 'step_4_publish') + 1);
  });

  it('hands the npm token over stdin into a mode-600 file only, checks it and the npm user', () => {
    const publish = text('step_4_publish');
    expect(publish).toMatch(/read -rs -p '[^']*' NPM_TOKEN/);
    expect(publish).toContain(
      `printf '//registry.npmjs.org/:_authToken=%s\\n' "$NPM_TOKEN" | docker exec -i "$C" sh -c 'umask 077 && cat > /root/.npmrc'`,
    );
    expect(publish).toContain('unset NPM_TOKEN');
    expect(publish).toContain('[ -n "${NPM_TOKEN:-}" ]');
    expect(publish).toContain('case "$NPM_TOKEN" in npm_*)');
    expect(publish).toContain(
      `[ "$(docker exec "$C" npm whoami)" = moshe-winberg ] || die 'npm whoami is not moshe-winberg'`,
    );
    expect(publish).not.toContain('npm org');
    expect(publish).toContain('docker exec "$C" rm -f /root/.npmrc');
    expect(publish).toMatch(/npm view "\$1@\$V" version/);
  });

  it.each([['step_4_publish'], ['push_image']])(
    '%s attaches no stdin and reads nothing but confirm before the first read -rs (L12)',
    (name) => {
      const lines = fn(name);
      const first = at(lines, 'read -rs');
      expect(first).toBeGreaterThan(-1);
      // the functions it calls before the prompt count too
      const before = [...lines.slice(0, first)];
      if (name === 'step_4_publish') before.push(...fn('publish_checks', 'brace'));
      for (const line of before) {
        expect(line).not.toMatch(/docker (exec|run)[^\n]* -(i|it)\b/);
        expect(line).not.toMatch(/(^|[;&|]\s*)read\b/);
      }
    },
  );

  it('removes the publish container on every exit path, failure-tolerant (M6)', () => {
    const publish = fn('step_4_publish');
    const trap = /trap '([^']*)' EXIT/.exec(publish.join('\n'))?.[1] ?? '';
    expect(trap).toContain('unset NPM_TOKEN');
    expect(trap).toMatch(/docker exec "\$C" npm logout[^;]*\|\| true/);
    expect(trap).toMatch(/docker rm -f "\$C"[^;]*\|\| true/);
    expect(at(publish, 'trap ')).toBeLessThan(at(publish, 'publish_checks'));
    expect(text('step_4_no_container_left')).toContain(
      'docker ps -a --filter name=sync-release-publish',
    );
  });

  it('makes every cleanup trap failure-tolerant (M6)', () => {
    const traps = [...script.matchAll(/trap '([^']*)' EXIT/g)].map((m) => m[1] ?? '');
    expect(traps.length).toBeGreaterThanOrEqual(6);
    for (const trap of traps) {
      for (const command of trap.split(';').map((c) => c.trim())) {
        if (command.startsWith('docker ')) expect(command, trap).toMatch(/\|\| true$/);
      }
    }
  });

  it('logs out of both registries and removes the temp config on every exit (C3, L9)', () => {
    const push = fn('push_image');
    const code = push.join('\n');
    const trap = /trap '([^']*docker logout[^']*)' EXIT/.exec(code)?.[1] ?? '';
    expect(trap).toMatch(/docker logout ghcr\.io[^;]*\|\| true/);
    expect(trap).toMatch(/docker logout docker\.io[^;]*\|\| true/);
    expect(trap).toContain('rm -rf "$DOCKER_CONFIG"');
    expect(at(push, 'trap ')).toBeLessThan(
      code.split('\n').findIndex((l) => l.includes('docker login')),
    );
    expect(code).toContain('--password-stdin');
    expect(text('credential_helper_lists', 'brace')).toContain('docker-credential-');
    expect(text('step_6_after_push')).toMatch(/revoke both registry tokens/i);
    expect(text('r4_push_image')).toContain('credential_helper_lists');
  });

  it('pushes the mirror to docker.io/moshewin and GHCR to ghcr.io/mosherw, all four tags (#65)', () => {
    const push = text('push_image');
    expect(push).toContain('docker login ghcr.io -u mosherw --password-stdin');
    expect(push).toContain('docker login docker.io -u moshewin --password-stdin');
    for (const [image, v] of [
      ['sync-system-server', '$V'],
      ['sync-system-reader', '$RV'],
    ]) {
      for (const tag of [v, '$MAJOR.$MINOR', '$MAJOR', 'latest']) {
        expect(push, `${image}:${tag}`).toContain(`ghcr.io/mosherw/${image}:${tag}`);
        expect(push, `${image}:${tag}`).toContain(`docker.io/moshewin/${image}:${tag}`);
      }
      expect(push).toContain(
        `REFS=("ghcr.io/mosherw/${image}:${v}" "docker.io/moshewin/${image}:${v}")`,
      );
    }
    expect(push).toContain('OUT="$(docker buildx imagetools inspect "$ref")"');
    // never the placeholder namespace (built at run time so this file doesn't match itself)
    expect(script).not.toContain(['docker.io/', 'mosherw/'].join(''));
  });

  it('pins every image by tag and digest, in sh/pins.sh only (L1, ADR 0037)', () => {
    const pins = read('scripts/release/sh/pins.sh');
    expect(pins).toMatch(/^NODE_IMAGE='node:24@sha256:[0-9a-f]{64}'$/m);
    expect(pins).toMatch(/^GITLEAKS_IMAGE='zricethezav\/gitleaks:v8\.24\.0@sha256:[0-9a-f]{64}'$/m);
    expect(pins).toMatch(/^BUILDKIT_IMAGE='moby\/buildkit:v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}'$/m);
    expect(pins).toMatch(/^REDIS_IMAGE='redis:[0-9.]+-alpine@sha256:[0-9a-f]{64}'$/m);
    for (const [path, body] of files) {
      if (path.endsWith('/pins.sh')) continue;
      expect(body, path).not.toContain('@sha256:');
      expect(body, path).not.toMatch(/\b(node:24|zricethezav\/gitleaks:|moby\/buildkit:|redis:7)/);
    }
    // the doc's literal pins (still in its blocks) agree with pins.sh
    const node = /^NODE_IMAGE='([^']+)'$/m.exec(pins)?.[1] ?? '';
    for (const match of doc.matchAll(/node:24@sha256:[0-9a-f]{64}/g)) {
      expect(match[0]).toBe(node);
    }
  });

  it('runs a pinned, offline, read-only gitleaks scan in step 0 (#65, ADR 0022, L1)', () => {
    const scans = fn('step_0_secret_scan').filter((line) => line.includes('"$GITLEAKS_IMAGE"'));
    expect(scans).toHaveLength(1);
    const scan = scans[0] ?? '';
    expect(scan).toMatch(/docker run --rm /);
    expect(scan).toContain('--network none');
    expect(scan).toContain(':/repo:ro"');
    expect(scan).toMatch(/ git \/repo --redact \|\| die /);
    expect(scan).not.toMatch(/\s(-e|--env|--env-file)\b/);
    expect(text('step_0_first_release')).toContain('step_0_secret_scan');
  });

  it('tags only on the host, from the verified merge commit, with one shared tag line (C2)', () => {
    const tags = codeLines(script).filter((line) => line.includes('git tag -a'));
    expect(tags.map((line) => line.trim())).toEqual([
      'git tag -a "$TAG" "$2" -m "$TAG" || die "git tag -a $TAG failed"',
    ]);
    const shared = text('tag_and_push', 'brace');
    expect(shared).toContain('git tag -a');
    expect(shared).toContain('git push origin "refs/tags/$TAG"');
    expect(shared).toContain('git rev-parse -q --verify "refs/tags/$TAG"');
    expect(shared).toContain('git ls-remote --tags origin "refs/tags/$TAG"');
    const step1 = text('step_1_tag');
    expect(step1).toContain('git merge-base --is-ancestor "$M" origin/main');
    expect(step1).toContain('mergeCommit');
    expect(step1).toContain('tag_and_push "v$V" "$M"');
    expect(text('r1_tag')).toContain('tag_and_push "reader-v$RV" "$RM"');
    // the only git pushes: the tag and Phase A's release branch
    const pushes = codeLines(script).filter(
      (line) => /\bgit push\b/.test(line) && !/confirm|skip|say/.test(line),
    );
    expect(pushes.map((line) => line.trim())).toEqual([
      'git push -u origin "$1" || die \'git push failed\'',
      'git push origin "refs/tags/$TAG" || die "git push of $TAG failed"',
    ]);
    const build = text('build_container');
    expect(build).toContain('git bundle create');
    expect(build).toContain('test "$(git rev-parse HEAD)" = "$SHA"');
    expect(build).toContain('test -z "$(git status --porcelain)"');
  });

  it('converts the local clone path with cygpath -m in the dry runs (AC54, Git Bash)', () => {
    const hostPath = text('host_path', 'brace');
    expect(hostPath).toContain('command -v cygpath');
    expect(hostPath).toContain('cygpath -m');
    for (const name of ['phase_b_dry_run', 'reader_dry_run']) {
      expect(text(name, 'brace'), name).toContain('SRC_URL="file://$(host_path "$TOP")"');
    }
    expect(script).not.toMatch(/file:\/\/\$\(pwd\)/);
  });

  it('sets REL and IMG of a live run only after the strict version check (#90 control 1, L11)', () => {
    const main = fn('phase_b_main', 'brace');
    const check = at(main, 'check_version "$V"');
    const rel = at(main, 'REL="$HOME/sync-release-$V"');
    expect(check).toBeGreaterThan(-1);
    expect(rel).toBeGreaterThan(check);
    expect(at(main, 'IMG="$REL/image"')).toBe(rel + 1);
    for (const line of [
      'home_guard',
      'outside_repo_guard "$REL"',
      '[ ! -L "$REL" ] || die "$REL is a symlink"',
      'mkdir -p "$REL" || die "cannot create $REL"',
      'chmod 700 "$REL" || die "chmod 700 $REL failed"',
      'release_dir_guard server',
    ]) {
      expect(at(main, line), line).toBeGreaterThan(rel);
    }
    expectStrictVersion(fn('check_version', 'brace')[1]);
    // the live folder is never a mktemp folder; the dry runs always are
    expect(text('phase_b_main', 'brace')).not.toContain('mktemp');
    expect(text('dry_dir_create', 'brace')).toContain('mktemp -d "${TD%/}/tmp.XXXXXXXXXX"');
  });

  it('guards the release folder exactly as step 6 and step 8 did (#90, #122, C7)', () => {
    const guard = fn('release_dir_guard', 'brace');
    for (const line of [
      '[[ "${V:-}" =~ ^[0-9]+\\.[0-9]+\\.[0-9]+$ ]] || die \'set V=X.Y.Z (Phase B setup)\'',
      '[ -n "${REL:-}" ] && [ "${IMG:-}" = "$REL/image" ] || die \'set REL and IMG (Phase B setup)\'',
      '[ "${REL:-}" = "$HOME/sync-release-$V" ] || die \'REL is not the release folder of V (Phase B setup)\'',
      '[ "${REL:-}" = "$HOME/sync-release-reader-$RV" ] || die \'REL is not the reader release folder of RV (reader setup)\'',
      '[ -d "$REL" ] && [ ! -L "$REL" ] && [ ! -L "$IMG" ] || die \'REL is not a folder, or REL or IMG is a symlink (Phase B setup)\'',
      "*) die 'the release folder kind must be server or reader' ;;",
    ]) {
      expect(at(guard, line), line).toBeGreaterThan(-1);
    }
    expectStrictVersion(guard[at(guard, '[[ "${V:-}" =~')]);
    expectStrictVersion(guard[at(guard, '[[ "${RV:-}" =~')]);
    const dry = fn('dry_dir_guard', 'brace');
    for (const line of [
      'TD="${TMPDIR:-/tmp}"',
      '[ "$(dirname "$REL")" = "${TD%/}" ] && [[ "$(basename "$REL")" == tmp.* ]] || die \'MODE=dry-run: REL is not a mktemp -d folder (Dry run (QA))\'',
      '[ -d "$REL" ] && [ ! -L "$REL" ] && [ ! -L "$IMG" ] || die \'REL is not a folder, or REL or IMG is a symlink (Phase B setup)\'',
    ]) {
      expect(at(dry, line), line).toBeGreaterThan(-1);
    }
    // the old glob, where * also matched /, is gone
    expect(script).not.toContain('sync-release-[0-9]*');
  });

  it.each([
    ['step_6_check_image', 'release_dir_guard server'],
    ['r3_check_image', 'release_dir_guard reader'],
  ])('%s guards REL (dry run or live) before D, rm -rf and the clone (#122)', (name, live) => {
    const lines = fn(name);
    const ifAt = at(lines, 'if [ "$DRY_RUN" = 1 ]; then');
    expect(lines[ifAt + 1]?.trim()).toBe('dry_dir_guard');
    expect(lines[ifAt + 2]?.trim()).toBe('else');
    expect(lines[ifAt + 3]?.trim()).toBe(live);
    expect(lines[ifAt + 4]?.trim()).toBe('fi');
    const d = at(lines, 'D="$IMG"');
    const remove = at(lines, 'rm -rf "$D/src" "$D/checked"');
    const clone = at(lines, 'git clone --quiet --branch "$REF" --depth 1 "$SRC_URL" "$D/src"');
    expect(ifAt).toBeGreaterThan(0);
    expect(d).toBeGreaterThan(ifAt + 4);
    expect(remove).toBeGreaterThan(d);
    expect(clone).toBeGreaterThan(remove);
    const code = lines.join('\n');
    expect(code).toContain('[ -z "$(git -C "$D/src" status --porcelain --ignored)" ]');
    expect(code).not.toMatch(/status --porcelain\)/);
    expect(lines.slice(-4).join('\n')).toMatch(/echo "\$(M|RM)" > "\$D\/checked"/);
  });

  it('push_image: folder guard per branch, then the marker and the clone checks, before any login (#122, C8)', () => {
    const push = fn('push_image');
    const server = at(push, 'server)');
    const reader = at(push, 'reader)');
    expect(at(push.slice(server), 'release_dir_guard server')).toBeGreaterThan(-1);
    expect(at(push.slice(reader), 'release_dir_guard reader')).toBeGreaterThan(-1);
    const d = at(push, 'D="$IMG"');
    const marker = at(push, '[ -f "$D/checked" ] && [ "$(tail -n 1 "$D/checked")" = "$COMMIT" ]');
    const head = at(push, '[ "$(git -C "$D/src" rev-parse HEAD)" = "$COMMIT" ]');
    const clean = at(push, '[ -z "$(git -C "$D/src" status --porcelain --ignored)" ]');
    const login = push.findIndex((line) => line.includes('docker login'));
    expect(d).toBeGreaterThan(reader);
    expect(marker).toBe(d + 1);
    expect(head).toBe(marker + 1);
    expect(clean).toBe(head + 1);
    expect(login).toBeGreaterThan(clean);
    expect(push[head]).toContain('run the check block again');
    expect(push.join('\n')).not.toMatch(/\bMODE\b|dry-run/);
  });

  it('removes only the release folder of a valid version, after a y/N, no glob (#90 control 3)', () => {
    const remove = fn('remove_release_dir', 'brace');
    expect(remove[1]?.trim()).toBe('require_live');
    expect(remove[2]?.trim()).toBe('release_dir_guard "$1"');
    const confirm = at(remove, 'if confirm ');
    const rm = at(remove, 'rm -rf "$REL"');
    expect(confirm).toBeGreaterThan(2);
    expect(rm).toBe(confirm + 1);
    expect(text('step_8_after_release')).toContain('remove_release_dir server');
    expect(text('r6_after_release')).toContain('remove_release_dir reader');
    const cleanup = fn('dry_cleanup');
    expect(cleanup.map((line) => line.trim())).toEqual([
      'dry_cleanup() (',
      'dry_dir_guard',
      'rm -rf "$REL"',
      ')',
    ]);
  });

  // vitest on Windows may pick WSL's bash; there the release-sh.test.ts B5 run covers it in Git Bash
  it.skipIf(process.platform === 'win32')(
    'runs the folder guards: Phase B, reader and dry run pass, others stop (#122 table, C7)',
    () => {
      const root = mkdtempSync(join(tmpdir(), 'release-guard-200-'));
      try {
        const home = join(root, 'home');
        const tmp = join(root, 't');
        const elsewhere = join(root, 'elsewhere');
        for (const dir of [home, tmp, elsewhere]) mkdirSync(dir);
        mkdirSync(join(home, 'sync-release-1.0.0'));
        symlinkSync(elsewhere, join(home, 'sync-release-1.0.1'));
        mkdirSync(join(home, 'sync-release-1.0.2'));
        symlinkSync(elsewhere, join(home, 'sync-release-1.0.2', 'image'));
        mkdirSync(join(home, 'sync-release-reader-1.0.0'));
        const dry = mkdtempSync(join(tmp, 'tmp.'));
        const dryLinked = mkdtempSync(join(tmp, 'tmp.'));
        symlinkSync(elsewhere, join(dryLinked, 'image'));
        const run = (
          v: string,
          rel: string,
          kind: string,
        ): { status: number | null; out: string } => {
          const body = [
            'set -euo pipefail',
            `TOP=${JSON.stringify(repoRoot.replace(/\/$/, ''))}`,
            'source scripts/release/sh/common.sh',
            `V=${JSON.stringify(v)}; RV="$V"; REL=${JSON.stringify(rel)}; IMG="$REL/image"`,
            `case ${kind} in dry) dry_dir_guard ;; reader) release_dir_guard reader ;; *) release_dir_guard ${kind} ;; esac`,
            'echo GUARD-OK',
          ].join('\n');
          const result = spawnSync('bash', ['-c', body], {
            cwd: repoRoot,
            env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, TMPDIR: tmp },
            encoding: 'utf8',
          });
          return { status: result.status, out: `${result.stdout}${result.stderr}` };
        };
        const ok = (v: string, rel: string, kind: string): void => {
          const r = run(v, rel, kind);
          expect(r.out, `${v} ${rel} ${kind}`).toContain('GUARD-OK');
          expect(r.status).toBe(0);
        };
        const refused = (v: string, rel: string, kind: string): void => {
          const r = run(v, rel, kind);
          expect(r.out, `${v} ${rel} ${kind}`).not.toContain('GUARD-OK');
          expect(r.status).not.toBe(0);
        };
        ok('1.0.0', join(home, 'sync-release-1.0.0'), 'server');
        ok('1.0.0', join(home, 'sync-release-reader-1.0.0'), 'reader');
        ok('1.0.0', dry, 'dry');
        ok('1.0.0', `${dry}/`, 'dry');
        refused('1.0.0', home, 'server');
        refused('1.0.0', home, 'dry');
        refused('1.0.0', join(home, 'sync-release-1.0.0'), 'dry');
        refused('1.0.0', `${dry}/..`, 'dry');
        refused('1.0.0', elsewhere, 'dry');
        refused('1.0.0', dry, 'server');
        refused('1.0.0', join(home, 'sync-release-1.0.0'), 'reader');
        refused('1.0.0', join(home, 'sync-release-reader-1.0.0'), 'server');
        refused('1.0.1', join(home, 'sync-release-1.0.1'), 'server');
        refused('1.0.2', join(home, 'sync-release-1.0.2'), 'server');
        refused('1.0.0', dryLinked, 'dry');
        refused('1.0.3', join(home, 'sync-release-1.0.3'), 'server');
        refused('1/../..', join(home, 'sync-release-1/../..'), 'server');
        refused('1.0.0', join(home, 'sync-release-1.0.0'), 'other');
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  it('keeps the registry DOCKER_CONFIG a mktemp folder, never under $REL (L9, #81)', () => {
    for (const name of ['push_image', 'r6_anonymous_pull']) {
      const code = text(name);
      expect(code, name).toContain('CFG="$(mktemp -d)"');
      expect(code, name).toContain('export DOCKER_CONFIG="$CFG"');
    }
    expect(script).not.toMatch(/DOCKER_CONFIG=[^\n]*\$\{?(REL|IMG|H|D)\b/);
    expect(script).not.toMatch(/CFG=[^\n]*\$\{?(REL|IMG|H|D)\b/);
  });

  it('resumes from the state file and takes M from the tag after step 1 (#81 L5, C4)', () => {
    const main = text('phase_b_main', 'brace');
    expect(main).toContain('state_open server "$V" "$M" "$PR"');
    expect(main).toContain('if state_done step1; then');
    expect(main).toContain('TAGGED="$(git rev-parse --verify --quiet "refs/tags/v$V^{commit}")"');
    expect(main).toContain('[[ "$TAGGED" =~ ^[0-9a-f]{40}$ ]]');
    expect(main).toContain('git merge-base --is-ancestor "$TAGGED" origin/main');
    expect(main).toContain('[ "$TAGGED" = "$M" ]');
    expect(main.indexOf('require_clean_head "$M"')).toBeLessThan(main.indexOf('state_open'));
    // every step is recorded only after it ran, and step 1 never runs twice
    const steps = fn('phase_b_steps', 'brace');
    expect(at(steps, 'if ! state_done step1; then')).toBe(at(steps, 'step_1_tag') - 1);
    expect(text('state_open', 'brace')).toContain('revoke_pending_tokens');
  });

  it('verifies the registry anonymously after the revocation, ~5 minutes (#81 AC2, R4, M2, L6)', () => {
    const code = text('step_5_verify_registry');
    const runs = code.split(/\r?\n/).filter((line) => /docker (run|exec)\b/.test(line));
    expect(runs).toHaveLength(1);
    const run = runs[0] ?? '';
    expect(run).toContain(
      'docker run --rm "$NODE_IMAGE" npm view "$1@$V" dist.integrity --prefer-online',
    );
    expect(run).not.toMatch(/\s(-e|-i|-it|-v|--env|--env-file|--volume|--mount)\b/);
    expect(code).not.toMatch(/DOCKER_CONFIG|read -r|_authToken|NPM_TOKEN|\btrap\b/);
    expect(code).toContain('$(seq 30)');
    expect(code).toContain('sleep 10');
    expect(code).toContain('E404');
    expect(code).toContain(`awk -v f="$2" '$1 == f { print $2 }' "$H/out/INTEGRITY.txt"`);
    expect(code).toContain('echo "$2 expected $want"');
    expect(code).toContain('(not an incident): run release.sh again in a few minutes');
    expect(script.split('INCIDENT').length - 1).toBe(1);
    const equal = code.indexOf('if [ "$got" = "$want" ]');
    const nonEmpty = code.indexOf('if [ -n "$got" ]; then');
    expect(nonEmpty).toBeGreaterThan(equal);
    expect(code.indexOf('INCIDENT')).toBeGreaterThan(nonEmpty);
    expect(text('step_5_revoke')).toContain(
      "confirm 'Revoked every token created for this release",
    );
  });

  it('needs a classic GHCR token, checks its prefix, then its scopes on stdin, before the login (#81, #82)', () => {
    const push = fn('push_image');
    const prompt = at(push, "read -rs -p 'GHCR classic token (write:packages)");
    const prefix = at(push, 'case "$T" in ghp_*)');
    const scope = push.findIndex((line) =>
      /^\s*S="\$\(printf 'Authorization: token %s\\n' "\$T" \| curl -q -fsS -D - -H @- https:\/\/api\.github\.com\/user \|[^"]*\)" \|\| die '[^']*'$/.test(
        line,
      ),
    );
    const refuse = at(push, 'case "$S" in ');
    const login = at(push, 'printf \'%s\' "$T" | docker login ghcr.io');
    expect(at(push, 'trap ')).toBeLessThan(prompt);
    expect(prefix).toBe(prompt + 1);
    expect(scope).toBeGreaterThan(prefix);
    expect(refuse).toBe(scope + 1);
    expect(login).toBe(refuse + 1);
    expect(push[scope]).toContain("sed -n 's/^x-oauth-scopes://p'");
    const check =
      /^\s*case "\$S" in ((?:'[^'*?[\]]*')(?:\|'[^'*?[\]]*')*)\) ;; \*\) die "[^"]*" ;; esac$/.exec(
        push[refuse] ?? '',
      );
    expect(check, push[refuse]).not.toBeNull();
    const accepted = (check?.[1] ?? '').split('|').map((p) => p.slice(1, -1));
    expect(accepted).toEqual(['write:packages ', 'read:packages write:packages ']);
    for (const other of [
      '',
      'repo ',
      'read:packages ',
      'repo write:packages ',
      'delete:packages read:packages write:packages ',
    ]) {
      expect(accepted.includes(other), other).toBe(false);
    }
    const code = push.join('\n');
    expect(code).not.toMatch(/-H\s+["']?Authorization/i);
    expect(code).not.toMatch(/curl[^|\n]*\$\{?T\b/);
    expect(code.split('unset T').length - 1).toBe(4); // the start, the trap and after each login
  });

  it('pushes on the pinned builder, checked before the first prompt and right before the build (#82, #108, #145)', () => {
    const builder = fn('check_release_builder', 'brace');
    const pinned =
      read('scripts/release/sh/pins.sh').match(/^BUILDKIT_IMAGE='([^']+)'$/m)?.[1] ?? '';
    expect(pinned).toMatch(/^moby\/buildkit:v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/);
    for (const line of [
      `NODES="$(DOCKER_CONFIG="$HOST_CFG" docker buildx inspect sync-release | tr -d '\\r')" || NODES=''`,
      `RUN="$(DOCKER_CONFIG="$HOST_CFG" docker inspect --type container -f '{{.Config.Image}}' buildx_buildkit_sync-release0 | tr -d '\\r')" || RUN=''`,
      'DOCKER_CONFIG="$HOST_CFG" docker buildx inspect --bootstrap sync-release >/dev/null ||',
      '[ "$RUN" = "$BUILDKIT_IMAGE" ] ||',
    ]) {
      expect(at(builder, line), line).toBeGreaterThan(-1);
    }
    const single = builder[at(builder, `[ "$(grep -c '^Endpoint:' <<<"$NODES")" = 1 ] &&`)] ?? '';
    expect(single).toContain(`grep -Eq '^Driver: +docker-container$' <<<"$NODES"`);
    expect(single).toContain(`grep -Eq '^Name: +sync-release0$' <<<"$NODES"`);
    for (const line of builder.filter((l) => /\|\| die /.test(l))) {
      expect(line).toContain('docker buildx rm sync-release');
      expect(line).toContain('create the pinned builder again');
    }
    const push = fn('push_image');
    const hostCfg = at(push, 'HOST_CFG="${DOCKER_CONFIG:-$HOME/.docker}";');
    const bx = at(push, 'BX="${BUILDX_CONFIG:-$HOST_CFG/buildx}";');
    const exportBx = at(push, 'export BUILDX_CONFIG="$BX"');
    const cfg = at(push, 'CFG="$(mktemp -d)"');
    const exportCfg = at(push, 'export DOCKER_CONFIG="$CFG"');
    const trap = at(push, "trap 'unset T; docker logout ghcr.io");
    const inspect = at(push, 'docker buildx inspect sync-release ||');
    const bootstrap = at(push, 'check_release_builder bootstrap');
    const prompt = at(push, 'read -rs');
    const lastUnset = push.map((l) => l.trim()).lastIndexOf('unset T');
    const recheck = push.findIndex((l) => l.trim() === 'check_release_builder');
    const build = at(
      push,
      'docker buildx build --builder sync-release --platform linux/amd64,linux/arm64 --push',
    );
    expect(push[hostCfg]).toContain('cygpath -m "$HOST_CFG"');
    expect(push[bx]).toContain('cygpath -m "$BX"');
    for (const [a, b] of [
      [hostCfg, bx],
      [bx, exportBx],
      [exportBx, cfg],
      [cfg, exportCfg],
      [exportCfg, trap],
      [trap, inspect],
      [inspect, bootstrap],
      [bootstrap, prompt],
      [prompt, lastUnset],
      [lastUnset, recheck],
    ]) {
      expect(a, `${push[a ?? 0]} before ${push[b ?? 0]}`).toBeLessThan(b ?? -1);
    }
    expect(push.slice(lastUnset + 1, recheck).every((l) => /^\s*#/.test(l))).toBe(true);
    expect(build).toBe(recheck + 1);
    const code = push.join('\n');
    expect(code).not.toMatch(/BUILDX_CONFIG=[^\n]*\$\{?(CFG|DOCKER_CONFIG)\b/);
    expect(code.split('export DOCKER_CONFIG=').length - 1).toBe(1);
    expect(code).toContain('cp -R "$HOST_CFG/contexts/meta" "$CFG/contexts/"');
    expect(code).not.toMatch(/contexts\/tls|config\.json/);
    // exactly one --push in all the code, on the pinned builder
    const pushes = codeLines(script).filter((line) => /\s--push\b/.test(line));
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toContain('--builder sync-release');
    // creating the builder: the pin, after a y/N, never in a dry run
    const ensure = text('ensure_release_builder');
    expect(ensure).toContain(
      'docker buildx create --use --name sync-release --driver docker-container --driver-opt "image=$BUILDKIT_IMAGE"',
    );
    expect(text('step_6_after_push')).toContain('docker buildx use default');
    expect(text('r6_after_release')).toContain('docker buildx use default');
    for (const name of ['phase_b_steps', 'reader_steps']) {
      const steps = fn(name, 'brace');
      const check = at(steps, name === 'phase_b_steps' ? 'step_6_check_image' : 'r3_check_image');
      expect(steps[check - 1]?.trim(), name).toBe('ensure_release_builder');
    }
  });

  it('step 2: the MODE allow-list, the checks before the branch, check mode packs nothing (#128, #139 C7)', () => {
    const build = fn('build_container');
    const code = build.join('\n');
    const allow = at(build, 'case "$MODE" in release|dry-run|check|image-bump) ;; *) die ');
    expect(allow).toBeGreaterThan(-1);
    expect(allow).toBeLessThan(at(build, 'git bundle create'));
    expect(allow).toBeLessThan(at(build, 'rm -rf'));
    expect([...code.matchAll(/case "\$MODE" in ([^)]*)\) ;;/g)].map((m) => m[1])).toEqual([
      'release|dry-run|check|image-bump',
    ]);
    expect(code).not.toContain('MODE="${MODE:-');
    const open = code.indexOf("bash -c '") + "bash -c '".length;
    const container = code.slice(open, code.indexOf("' >/dev/null", open));
    expect(container).not.toContain("'");
    expect(container).not.toContain('image-bump');
    expect([...container.matchAll(/\b(?:el)?if \[/g)].map((m) => m[0])).toEqual(['if [', 'elif [']);
    const branch = container.indexOf('if [ "$MODE" = check ]; then');
    for (const cmd of [
      'pnpm install --frozen-lockfile',
      'pnpm audit --audit-level=high',
      'pnpm lint',
      'pnpm typecheck',
      'pnpm test',
      'pnpm build',
      'pnpm smoke',
    ]) {
      expect(container.indexOf(cmd), cmd).toBeGreaterThan(-1);
      expect(container.indexOf(cmd), cmd).toBeLessThan(branch);
    }
    const elif = container.indexOf('elif [ "$MODE" = dry-run ]; then');
    const otherwise = container.indexOf('else', elif + 4);
    const checkBranch = container.slice(branch, elif);
    for (const banned of ['pack:check', 'release:dry-run', '/out']) {
      expect(checkBranch).not.toContain(banned);
    }
    expect(container.slice(elif, otherwise)).toContain('pnpm release:dry-run');
    expect(container.split('pnpm release:dry-run')).toHaveLength(2);
    expect(container.slice(otherwise)).toContain('pnpm pack:check --out /out');
    expect(container).not.toContain('npm publish');
    // on the host: no output copy and no integrity lines for check
    const host = build.slice(at(build, 'docker start -a sync-release-build'));
    const guard = at(host, 'if [ "$MODE" = check ]; then');
    const otherwiseHost = at(host, 'else');
    const copy = at(host, 'docker cp sync-release-build:/out "$H/out"');
    expect(guard).toBeGreaterThan(-1);
    expect(otherwiseHost).toBeGreaterThan(guard);
    expect(copy).toBeGreaterThan(otherwiseHost);
    expect(at(host, 'cat "$H/out/INTEGRITY.txt"')).toBeGreaterThan(copy);
    // who sets which MODE: release only for Phase B, check only for the reader,
    // dry-run only in the Phase B dry run, image-bump only in the bump (ADR 0037)
    const setters: Record<string, string[]> = {};
    for (const [, body] of files) {
      let current = '';
      for (const line of body.split(/\r?\n/)) {
        current = /^([a-z_][a-z0-9_]*)\(\) [({]$/.exec(line)?.[1] ?? current;
        const mode = /^\s*MODE=(\S+)$/.exec(line)?.[1];
        if (mode !== undefined) (setters[mode] ??= []).push(current);
      }
    }
    expect(setters).toEqual({
      release: ['phase_b_main', 'step_2_build'],
      'dry-run': ['phase_b_dry_run'],
      'image-bump': ['image_bump_build'],
      check: ['reader_main', 'r2_checks', 'reader_dry_run'],
    });
  });

  it('the reader: blockers, a checked commit of origin/main, the version files (L1, control 4)', () => {
    expect(read('scripts/release/sh/reader.sh')).toMatch(/^READER_BLOCKERS="27 28"$/m);
    const tag = text('r1_tag');
    expect(tag).toContain('BLOCKERS="$READER_BLOCKERS"');
    expect(tag).toContain('gh issue view "$n" --json state,stateReason');
    expect(tag).toContain('[ "${S%% *}" = CLOSED ]');
    expect(tag).toContain('[ "$S" != \'CLOSED COMPLETED\' ]');
    expect(tag).toContain('closedByPullRequestsReferences');
    expect(tag).toContain('git merge-base --is-ancestor "$MC" "$RM"');
    expect(tag).toMatch(/confirm "Is the fix for #\$n in \$RM\?" yes/);
    expect(tag).not.toMatch(/closedAt|committerdate|%cI|%ct/);
    expect(tag).toContain('[[ "$RV" =~ ^[0-9]+\\.[0-9]+\\.[0-9]+$ ]]');
    expect(tag).toContain('[[ "$RM" =~ ^[0-9a-f]{40}$ ]]');
    expect(tag).toContain('git merge-base --is-ancestor "$RM" origin/main');
    const versions = text('reader_version_guard', 'brace');
    for (const file of [
      'apps/reader/package.json',
      'apps/reader/src/config/version.ts',
      'apps/reader/CHANGELOG.md',
    ]) {
      expect(versions, file).toContain(file);
    }
    expect(versions).toContain(`grep -q '"private": true'`);
    expect(text('reader_main', 'brace')).toContain('REL="$HOME/sync-release-reader-$RV"');
  });

  it('the reader image check: a fresh clone, /health, no root, no maps, labels, arm64, then the marker (control 5)', () => {
    const check = fn('r3_check_image');
    const code = check.join('\n');
    for (const textPart of [
      '/health',
      '\\"version\\":\\"$RV\\"',
      'id -u',
      "-name '*.map'",
      'org.opencontainers.image.revision=$RM',
      '--platform linux/arm64',
    ]) {
      expect(code, textPart).toContain(textPart);
    }
    const runs = check.filter((line) => /docker run\b/.test(line));
    expect(runs.map((line) => line.trim())).toEqual([
      'docker run -d --name sync-reader-health "sync-reader-check:$RV" >/dev/null || die \'cannot start the reader check container\'',
    ]);
    expect(check.at(-3)?.trim()).toBe(
      'echo "$RM" > "$D/checked" || die \'cannot write the check marker\'',
    );
  });

  it('the reader release: --verify-tag, never Latest; anonymous pulls against the recorded digest (controls 8, 9)', () => {
    expect(text('r5_release')).toContain(
      'gh release create "reader-v$RV" --verify-tag --latest=false',
    );
    expect(text('step_7_release')).toContain('gh release create "v$V" --verify-tag');
    const pull = text('r6_anonymous_pull');
    expect(pull).toContain('export MSYS_NO_PATHCONV=1');
    expect(pull).toContain('CFG="$(cygpath -m "$CFG")"');
    expect(pull).toContain(`trap 'rm -rf "$DOCKER_CONFIG"' EXIT`);
    expect(pull).toContain('docker pull');
    expect(pull).toContain('want="$(state_get image_digest)"');
    expect(pull).not.toContain('docker login');
    expect(text('r6_after_release')).toContain('Set the GHCR package sync-system-reader public');
  });

  it('the dry runs never tag, log in, push, publish or ask for a token (C5)', () => {
    for (const name of ['phase_b_dry_run', 'reader_dry_run', 'phase_a_dry_run']) {
      const code = codeLines(text(name, 'brace'))
        .join('\n')
        .replace(/\bskip '[^']*'|\bskip "[^"]*"/g, '');
      expect(code, name).not.toMatch(
        /docker login|git tag|git push|--push|npm publish|gh release create|read -rs|push_image|tag_and_push/,
      );
    }
    expect(text('step_4_dry_run')).not.toMatch(/read -rs|NPM_TOKEN/);
  });

  it('writes the integrity values and the image digest into the release notes (L5)', () => {
    const notes = text('write_server_notes', 'brace');
    expect(notes).toContain('"$REL/out/INTEGRITY.txt"');
    expect(notes).toContain('state_get image_digest');
    expect(text('write_reader_notes', 'brace')).toContain('state_get image_digest');
    expect(text('step_7_release')).toContain('write_server_notes "$REL/notes.md"');
  });
});
