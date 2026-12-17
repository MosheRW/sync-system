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

describe('RELEASING.md prose around release.sh (#200; was the load-bearing lines, reader and bump tests)', () => {
  const doc = read('RELEASING.md');
  const flat = (text: string): string => text.replace(/\s+/g, ' ');
  /** From `\n<level> <heading>` up to the next heading of that level or higher. */
  const section = (heading: string, level: '##' | '###' = '###'): string => {
    const start = doc.indexOf(`\n${level} ${heading}`);
    expect(start, heading).toBeGreaterThanOrEqual(0);
    const next = doc.slice(start + 1).search(new RegExp(`\\n#{2,${level.length}} `));
    return next === -1 ? doc.slice(start) : doc.slice(start, start + 1 + next);
  };
  const shell = [...doc.matchAll(/```sh\r?\n([\s\S]*?)```/g)].map((m) => m[1] ?? '').join('\n');

  it('keeps every heading other docs and tests link to', () => {
    for (const heading of [
      '## The rule',
      '## Before you start',
      '## Running the script',
      '## Phase A: the release PR',
      '## Phase B: release (maintainer only, after the merge)',
      '### Which PR',
      '### Resume in another terminal',
      '### 0. First release only: ownership checklist (before the repo goes public)',
      '### 1. Tag on the host',
      '### 2. Build container (no credential)',
      '### 3. Create the npm token (right before step 4, never earlier)',
      '### 4. Publish container (the npm token only)',
      '### 5. Revoke the npm token, then verify the registry',
      '### 6. The server image (on the host)',
      '### 7. GitHub release notes',
      '### 8. After the release',
      '## Reader image release',
      '### R0. First reader release only',
      '### R1. Tag on the host',
      '### R2. Checks in the build container (no credential)',
      '### R3. Check the image (no credential)',
      '### R4. Push the image (on the host)',
      '### R5. GitHub release',
      '### R6. After the reader release',
      '### Reader dry run (QA)',
      '## Dry run (QA)',
      '## Manual recovery',
      '## Residual risk',
      '## Known limits',
    ]) {
      expect(doc.split(/\r?\n/), heading).toContain(heading);
    }
    expect(doc.slice(0, doc.indexOf('\n## The rule'))).toContain(
      '[Reader image release](#reader-image-release)',
    );
  });

  it('pastes no release block any more: the shell lines only start the script, plus the bump check', () => {
    // no pin, token, tag, login or push in the doc's code; the pins live in sh/pins.sh
    expect(doc).not.toMatch(/@sha256:[0-9a-f]{64}/);
    for (const banned of [
      'read -rs',
      'NPM_TOKEN',
      'docker login',
      'git tag -a',
      'git push',
      '--push',
      'npm publish',
      'gh release create',
    ]) {
      expect(shell, banned).not.toContain(banned);
    }
    const commands = shell
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith('bash scripts/release/release.sh'));
    expect(commands.length).toBeGreaterThanOrEqual(7);
  });

  it('explains how to run the script: bash, a terminal, y/N, resume, refusals (#81 AC1, ADR 0041, C3, C10)', () => {
    const before = flat(section('Before you start', '##'));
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
      'it would print the token',
    ]) {
      expect(before, text).toContain(text);
    }
    const running = flat(section('Running the script', '##'));
    for (const text of [
      'bash scripts/release/release.sh phase-a [--dry-run]',
      'bash scripts/release/release.sh phase-b --version X.Y.Z [--pr N] [--dry-run]',
      '--accept-unfixed N[,N...]',
      'image-bump-build --ref <ref> --commit <40 hex> --dir <mktemp -d folder>',
      'Check out the release commit yourself.',
      'git switch --detach <M>',
      'Never run a live subcommand from a PR branch or from another clone',
      'These checks catch mistakes, not malice',
      'a live release needs a terminal',
      '[y/N]',
      'the exact word `yes`',
      'It refuses a changed shell in a live run.',
      '`BASH_ENV`/`ENV`',
      '`GIT_CONFIG_COUNT`/`GIT_CONFIG_PARAMETERS`',
      '`DOCKER_HOST`/`DOCKER_CONTEXT`',
      'docker context show',
      'confirm reached in a dry run',
      '[dry run] skipped:',
      '[dry run] auto-answered:',
      'never reads, resumes or removes a live `$HOME/sync-release-*` folder',
      'Resume at the next step? [y/N]',
      'never a secret, never run as code',
      '`step4_token`, `step6_token` or `r4_token` still `requested`',
    ]) {
      expect(running, text).toContain(text);
    }
    const recovery = flat(section('Manual recovery', '##'));
    for (const text of [
      'docker rm -f sync-release-publish',
      'docker network rm sync-release-net',
      'docker buildx use default',
      'A damaged state file',
      'revoke it first',
    ]) {
      expect(recovery, text).toContain(text);
    }
    const risk = flat(section('Residual risk', '##'));
    expect(risk).toContain('catch mistakes, not malice');
    expect(risk).toContain('not a defence against a compromised host');
  });

  it('describes Phase A through the script, which never merges or waits for a reviewer (C9)', () => {
    const a = flat(section('Phase A: the release PR', '##'));
    for (const text of [
      'bash scripts/release/release.sh phase-a',
      'pnpm changeset version',
      'chore(release): version packages for X.Y.Z',
      'stages those by name',
      'never `main`',
      'never waits for a reviewer, merges, approves or closes',
    ]) {
      expect(a, text).toContain(text);
    }
  });

  it('says which PR to release when there is no separate release PR (#81 AC5)', () => {
    const which = section('Which PR');
    expect(which).toContain('gh pr list --state merged --base main');
    expect(which).toContain('mergeCommit');
    expect(which).toMatch(/no separate release PR/);
    expect(which).toContain('newest merged PR on `main`');
  });

  it('resumes from the state file, takes M from the tag and never re-runs step 1 (#81, L5)', () => {
    const resume = flat(section('Resume in another terminal'));
    expect(resume).toContain('refs/tags/v$V^{commit}');
    expect(resume).toContain('never runs step 1 again');
    expect(resume).toContain('release notes draft');
    expect(resume).toMatch(/new token/);
  });

  it('keeps the release folder outside the repo, fixed per version (L11, #81, C7)', () => {
    const b = flat(section('Phase B: release (maintainer only, after the merge)', '##'));
    expect(b).toContain('`$HOME/sync-release-$V`');
    expect(b).toContain('not checked out at `$HOME` itself');
    expect(b).toContain('empty, `/` or relative');
    expect(flat(section('8. After the release'))).toContain('never by a glob');
  });

  it('has the first-release ownership checklist, the npm settings and the gitleaks scan (C5, E2, #65)', () => {
    const first = section(
      '0. First release only: ownership checklist (before the repo goes public)',
    );
    expect(first).toContain('`npm org ls mosherw`');
    expect(first).toContain('`npm logout`');
    expect(first).toContain('`moshewin` is your Docker Hub **username**');
    expect(first).toContain('npm access list packages @mosherw');
    expect(first).toContain('.gitleaksignore');
    expect(first).toContain('`no leaks found`');
    expect(flat(doc)).toContain('Bypass two-factor authentication');
    expect(flat(doc)).toContain('Require two-factor authentication or a granular access token');
    expect(doc).toContain('Organizations: no access');
  });

  it('explains the token hand-off, the cleanup and the revocation (C1, M6, L13)', () => {
    const four = flat(section('4. Publish container (the npm token only)'));
    for (const text of [
      'before** the token exists',
      '`docker exec -i` standard input',
      'mode-600 `/root/.npmrc`',
      '`npm whoami` is `moshe-winberg`',
      '--access public --ignore-scripts',
      'docker ps -a --filter name=sync-release-publish',
      'step 3 with a new token',
      'step4_token=requested',
    ]) {
      expect(four, text).toContain(text);
    }
    expect(doc).toContain('1 day');
    expect(doc).toMatch(/clipboard/i);
    const five = flat(section('5. Revoke the npm token, then verify the registry'));
    expect(five.indexOf('delete `sync-system-release-vX.Y.Z`')).toBeLessThan(
      five.indexOf('verifies'),
    );
    for (const text of [
      '2-3 minutes',
      '`--prefer-online`',
      '30 attempts, 10 s apart',
      'INCIDENT',
    ]) {
      expect(five, text).toContain(text);
    }
    for (const banned of ['--otp', 'npm login', 'pnpm -r publish', 'changeset publish', 'set -x']) {
      expect(doc, banned).not.toContain(banned);
    }
  });

  it('explains the GHCR classic token, its prefix and scope checks (#81 AC3, #82)', () => {
    const six = flat(section('6. The server image (on the host)'));
    for (const text of [
      '**Tokens (classic)**',
      '**untick `repo`**',
      'only `write:packages` and `read:packages`',
      'fine-grained',
      'The token provided does not match expected scopes',
      'never "No expiration"',
      'https://github.com/settings/tokens/new?scopes=write:packages',
      'Before you generate it, check the scope list',
      '`X-OAuth-Scopes`',
      '`ghp_`',
    ]) {
      expect(six, text).toContain(text);
    }
    expect(six).toMatch(/if `repo` is ticked, \*\*untick `repo`\*\*/);
  });

  it('explains the pinned builder, the context and the logins (#82, #108, #122, #145)', () => {
    const six = flat(section('6. The server image (on the host)'));
    for (const text of [
      'The push runs on the `sync-release` builder',
      'docker buildx rm sync-release',
      'it checks the builder again the same way, without bootstrapping it',
      'the cleanup has logged out, and you revoke both tokens',
      'the push never uses it',
      'Create the builder and run the push with the same current Docker context',
      '`docker buildx use default`',
      'contexts/meta',
    ]) {
      expect(six, text).toContain(text);
    }
    const before = flat(section('Before you start', '##'));
    for (const text of [
      'https://github.com/moby/buildkit/security/advisories',
      'When you start each release, check the',
      'if the pinned version is affected, bump it first, in its own PR',
      'own reviewed PR',
      'docker buildx imagetools inspect moby/buildkit:<vX.Y.Z>',
      'never `latest`, `buildx-stable-1`, `master`, `nightly` or an rc',
      '`attestation-manifest`',
      "--format '{{json .Provenance}}'",
      'https://github.com/moby/buildkit.git#refs/tags/<vX.Y.Z>',
      '`BUILDKIT_IMAGE`',
      'old and new index digests',
      '`docker buildx rm sync-release`',
    ]) {
      expect(before, text).toContain(text);
    }
  });

  it('treats the shared index.docker.io entry as unprovable and revocation as the control (#81 AC6, R6)', () => {
    const six = section('6. The server image (on the host)');
    const text = flat(six);
    for (const part of [
      '**Before the push block**',
      'Docker Desktop',
      'https://index.docker.io/v1/',
      'cannot be told apart from a leftover release login',
      'proves no logout',
      '`ghcr.io` must not be listed',
      'Revoking the Docker Hub token (below) is the control, and it is mandatory.',
      'This is mandatory whatever the lists show',
      'revoke both registry tokens',
    ]) {
      expect(text, part).toContain(part);
    }
    expect(text).not.toMatch(/neither may show `ghcr\.io` or `index\.docker\.io`/);
  });

  it('puts the integrity values and the image digest in the release notes (L5)', () => {
    const notes = section('7. GitHub release notes');
    expect(notes).toContain('sha512-');
    expect(notes).toContain('sha256:');
    expect(notes).toContain('--verify-tag');
  });

  it('describes the reader release through the script (#77, ADR 0023, Gate 1 decision 4)', () => {
    const reader = flat(section('Reader image release', '##'));
    expect(reader).toContain(
      'list the issues that must be closed before this reader release in `READER_BLOCKERS`',
    );
    expect(reader).toContain('or leave it empty; R1 enforces the list.');
    expect(reader).toContain('`READER_BLOCKERS`');
    expect(reader).toContain('bash scripts/release/release.sh reader --version X.Y.Z');
    expect(reader).toContain('`$HOME/sync-release-reader-$RV`');
    expect(reader).toContain('reader-v$RV');
    expect(reader).toContain('--accept-unfixed 28');
    expect(reader).toContain('closed as completed');
    expect(reader).toContain('--verify-tag --latest=false');
    expect(reader).toContain('if `repo` is ticked, untick it');
    expect(reader).toContain('"Read & Write"');
    expect(reader).toContain('(#6-the-server-image-on-the-host)');
    expect(reader).toContain('set the GHCR package `sync-system-reader` public');
    expect(reader).not.toContain(['docker.io/', 'mosherw/'].join(''));
    const dry = flat(section('Reader dry run (QA)'));
    expect(dry).toContain('bash scripts/release/release.sh reader --dry-run');
    expect(dry).toContain('`cygpath -m`');
    expect(dry).toContain('It never runs R1');
    expect(dry).toContain('bash apps/reader/tools/smoke/mounted-resources.sh');
    expect(dry).not.toMatch(/docker login|git tag|--push/);
    const r2 = flat(section('R2. Checks in the build container (no credential)'));
    expect(r2).toContain('`MODE=check`');
    expect(r2).toContain('(#dry-run-qa)');
    expect(r2).not.toMatch(/ignore the integrity lines/i);
  });

  it('describes the dry run and where the #92 integrity mismatch fails (AC54, #100)', () => {
    const dry = flat(section('Dry run (QA)', '##'));
    expect(dry).toContain('bash scripts/release/release.sh phase-b --dry-run');
    expect(dry).toContain('never the release folder of the same `V`');
    expect(dry).toContain('dist.integrity');
    expect(dry).toContain('A **mismatch** fails the run');
    expect(dry).toContain('bump the version');
    expect(dry).toContain('`cygpath -m`');
    expect(dry).toContain('It never pushes.');
    expect(dry).toContain('MODE=dry-run');
  });

  it('runs the Node image bump through image-bump-build, then the offline same-content check (#139, ADR 0029, 0042)', () => {
    const before = section('Before you start', '##');
    const bump = before.slice(
      before.indexOf('Bump the Node image only'),
      before.indexOf('Bump the gitleaks'),
    );
    const text = flat(bump);
    expect(bump).toContain('export REL="$(mktemp -d)" OLD_M="$(git rev-parse main)"');
    expect(bump).toContain(
      'bash scripts/release/release.sh image-bump-build --ref main --commit "$OLD_M" --dir "$REL"',
    );
    expect(bump).toContain('mv "$REL/out" "$REL/old"');
    const old = bump.indexOf('mv "$REL/out" "$REL/old"');
    expect(old).toBeLessThan(bump.indexOf('Replace the digest in `scripts/release/sh/pins.sh`'));
    for (const part of [
      'twice',
      'cp "$REL/out/INTEGRITY.txt" "$REL/integrity-run1.txt"',
      'diff "$REL/integrity-run1.txt" "$REL/out/INTEGRITY.txt"',
      'identical',
      'baseline; record them in the PR',
      'three `<file> content-sha512-...` lines',
      'stops the bump',
      'never re-run it with another old build',
      'regression check',
      'stays the defence against a tampered image',
      '`dist.integrity`',
      'zlib',
      'next packages release',
      'unset M OLD_M REL',
      'own PR',
      'second person',
      'docker buildx imagetools inspect docker.io/library/node:24',
      'attestation-manifest',
      'Provenance',
      'node --version',
      'https://nodejs.org/dist/index.json',
      'linux/amd64',
      'MODE=image-bump',
    ]) {
      expect(text, part).toContain(part);
    }
    expect(text).not.toMatch(/\bignore (the|a|any) (failure|error|mismatch)/i);
    // the offline check: PIN() reads pins.sh with sed only, never sources it (ADR 0042, C11)
    const check = [...bump.matchAll(/```sh\r?\n([\s\S]*?)```/g)]
      .map((m) => m[1] ?? '')
      .find((block) => block.includes('same-content.ts'));
    const lines = (check ?? '').split(/\r?\n/).map((line) => line.trim());
    expect(lines[0]).toBe('( set -euo pipefail');
    expect(lines[1]).toBe('export MSYS_NO_PATHCONV=1');
    expect(lines[2]).toBe(
      `PIN() { git show "$1":scripts/release/sh/pins.sh | sed -n "s/^NODE_IMAGE='\\(node:[^']*\\)'\\$/\\1/p"; }`,
    );
    expect(check).not.toMatch(/\bsource\b|<\(git show/);
    expect(check).toContain('OLD_NODE_IMAGE="$(PIN "$OLD_M")"; NEW_NODE_IMAGE="$(PIN "$M")"');
    const at = (start: string): number => lines.findIndex((line) => line.startsWith(start));
    const run = at('out="$(docker run --rm --network none --read-only');
    for (const start of [
      '[[ "$OLD_NODE_IMAGE" =~ ^node:24@sha256:[0-9a-f]{64}$ ]] ||',
      '[[ "$NEW_NODE_IMAGE" =~ ^node:24@sha256:[0-9a-f]{64}$ ]] ||',
      '[ "$OLD_NODE_IMAGE" != "$NEW_NODE_IMAGE" ] ||',
      'for d in "$REL/old" "$REL/out"; do [ -d "$d" ] && [ ! -L "$d" ] ||',
    ]) {
      expect(at(start), start).toBeGreaterThan(-1);
      expect(at(start), start).toBeLessThan(run);
    }
    const docker = (check ?? '').slice(
      (check ?? '').indexOf('docker run'),
      (check ?? '').indexOf('/old /new)"'),
    );
    for (const flag of ['--cap-drop ALL', '--security-opt no-new-privileges', '-w /src']) {
      expect(docker, flag).toContain(flag);
    }
    for (const mount of ['"$S:/src:ro"', '"$H/old:/old:ro"', '"$H/out:/new:ro"']) {
      expect(docker, mount).toContain(`-v ${mount}`);
    }
    expect(docker).not.toMatch(/\s(-e|--env|--env-file|-p|--publish|--privileged)\s/);
    expect(check).toContain("grep -qx 'same-content: ok'");
    // the PIN sed really reads the pin out of pins.sh
    const pins = read('scripts/release/sh/pins.sh');
    expect(/^NODE_IMAGE='(node:[^']*)'$/m.exec(pins)?.[1]).toMatch(/^node:24@sha256:[0-9a-f]{64}$/);
  });

  it('says only the Node image bump uses image-bump (C8)', () => {
    const step2 = flat(section('2. Build container (no credential)'));
    expect(step2).toContain('`image-bump`');
    expect(step2).toContain('Only the Node image bump in [Before you start](#before-you-start)');
    expect(step2).toContain('no registry lookup');
    expect(step2).toContain('(docs/decisions/0029-node-image-bump-verification.md)');
    let rest = doc;
    for (const part of [
      section('Before you start', '##'),
      section('Running the script', '##'),
      section('2. Build container (no credential)'),
      section('Known limits', '##'),
    ]) {
      rest = rest.replace(part, '');
    }
    expect(rest).not.toContain('image-bump');
  });

  it('states the residual risk and the known limits, pnpmfiles and reproducibility (#53, #63, ADR 0020, 0021)', () => {
    expect(doc).toMatch(/^## Residual risk$/m);
    expect(doc).toMatch(/^## Known limits$/m);
    expect(doc).toContain('provenance');
    const limits = flat(section('Known limits', '##'));
    for (const text of [
      '--config.ignore-pnpmfile=true',
      'pnpm-workspace.yaml',
      'configDependencies',
      'outer',
      'release-relevant',
      '(docs/decisions/0021-pack-with-pnpmfiles-ignored.md)',
      'exports it to the script as `npm_config_pnpmfile`',
      'fails closed',
      'linux/amd64',
      'workspace:',
      'pnpmfile',
      'gzip',
      'host OS',
      'zlib',
      'step 4',
      '(docs/decisions/0020-deterministic-packed-manifests.md)',
      '`MODE=image-bump`',
      'a regression check, not a tamper defence',
      '(docs/decisions/0029-node-image-bump-verification.md)',
      'run QA dry runs on the release PR',
      'RELEASE_DRY_RUN_DOCKER=1',
    ]) {
      expect(limits, text).toContain(text);
    }
    expect(limits).not.toContain('0019');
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

  it('keeps the reader private at its own 1.1.0, outside the group (ADR 0023 B1)', () => {
    expect(manifest('apps/reader').version).toBe('1.1.0');
    expect(manifest('apps/reader').private).toBe(true);
    expect(read('apps/reader/src/config/version.ts')).toMatch(
      /^export const READER_VERSION = '1\.1\.0';$/m,
    );
    const changelog = read('apps/reader/CHANGELOG.md');
    expect(changelog).toMatch(/^# @mosherw\/sync-system-reader$/m);
    expect(changelog).toMatch(/^## 1\.1\.0$/m);
    expect(changelog).toMatch(/^## 1\.0\.0$/m);
    expect(changelog).not.toMatch(/^## Unreleased$/m);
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

  it('pins every image by tag and digest, in sh/pins.sh only (L1, ADR 0042)', () => {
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
    // dry-run only in the Phase B dry run, image-bump only in the bump (ADR 0042)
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
    expect(read('scripts/release/sh/reader.sh')).toMatch(/^READER_BLOCKERS="[0-9 ]*"$/m);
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
