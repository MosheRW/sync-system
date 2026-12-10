// Tests of the interactive release script (#200): scripts/release/release.sh
// and scripts/release/sh/*.sh. Static checks always run; the behavioural ones
// run bash and skip on Windows (where `bash` can be WSL's), unless
// RELEASE_SH_BASH_TESTS=1 is set in Git Bash (QA runs them by hand there).
// None of them needs a credential, Docker or the network.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { describe, it } from 'node:test';
import { repoRoot } from './lib.ts';

const RELEASE_DIR = join(repoRoot, 'scripts', 'release');
const SH_DIR = join(RELEASE_DIR, 'sh');

/** release.sh plus every sourced file that exists, as [relative path, text]. */
function scriptFiles(): [string, string][] {
  const names = readdirSync(SH_DIR)
    .filter((name) => name.endsWith('.sh'))
    .sort();
  return [
    ['release.sh', readFileSync(join(RELEASE_DIR, 'release.sh'), 'utf8')],
    ...names.map((name): [string, string] => [
      `sh/${name}`,
      readFileSync(join(SH_DIR, name), 'utf8'),
    ]),
  ];
}

const files = scriptFiles();
const fileText = (path: string): string => {
  const hit = files.find(([name]) => name === path);
  assert.ok(hit, `${path} exists`);
  return hit[1];
};
/** All release script code (release.sh and sh/*.sh). */
const script = files.map(([, text]) => text).join('\n');
/** The code lines, without full-line comments. */
const codeLines = (text: string): string[] =>
  text.split(/\r?\n/).filter((line) => !/^\s*#/.test(line));

interface Fn {
  name: string;
  file: string;
  kind: 'subshell' | 'brace';
  text: string;
  lines: string[];
}

/**
 * The function `name() (` or `name() {` up to its closer at column 0. Fails
 * closed (security #200 C11): a missing, duplicated or unbalanced function
 * throws, never returns an empty text.
 */
function fn(name: string, want?: 'subshell' | 'brace'): Fn {
  const hits: Fn[] = [];
  for (const [file, text] of files) {
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      const open = new RegExp(`^${name}\\(\\) ([({])(\\s*#.*)?$`).exec(line);
      if (!open) return;
      const closer = open[1] === '(' ? ')' : '}';
      const end = lines.findIndex((l, j) => j > i && l === closer);
      if (end === -1) throw new Error(`${name}: no closing ${closer} at column 0`);
      const body = lines.slice(i, end + 1);
      const inner = body.slice(1, -1).find((l) => /^[a-z_][a-z0-9_]*\(\) [({]/.test(l));
      if (inner !== undefined) throw new Error(`${name}: unbalanced, reaches ${inner}`);
      hits.push({
        name,
        file,
        kind: open[1] === '(' ? 'subshell' : 'brace',
        text: body.join('\n'),
        lines: body,
      });
    });
  }
  if (hits.length !== 1) throw new Error(`${name}: ${hits.length} definitions, expected 1`);
  const hit = hits[0] as Fn;
  if (want !== undefined && hit.kind !== want) throw new Error(`${name} is a ${hit.kind} function`);
  return hit;
}

/** Every function defined in the scripts, by name. */
const definedFunctions = (): string[] =>
  [...script.matchAll(/^([a-z_][a-z0-9_]*)\(\) [({]/gm)].map((m) => m[1] ?? '');

/** Index of the first line containing `text` (-1 if none). */
const lineOf = (lines: string[], text: string): number =>
  lines.findIndex((line) => line.includes(text));

// --- behavioural helpers -----------------------------------------------------

const runBash = process.platform !== 'win32' || process.env.RELEASE_SH_BASH_TESTS === '1';
const posix = (path: string): string => path.replaceAll('\\', '/');
const q = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

interface Result {
  status: number | null;
  out: string;
  stdout: string;
  stderr: string;
}

/** A fresh temp root with HOME and TMPDIR folders; removed by the caller. */
function tempRoot(prefix: string): { root: string; home: string; tmp: string } {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const home = join(root, 'home');
  const tmp = join(root, 't');
  mkdirSync(home);
  mkdirSync(tmp);
  return { root, home, tmp };
}

/** The environment of a bash run: nothing from the developer's shell but PATH. */
function cleanEnv(
  home: string,
  tmp: string,
  extra: Record<string, string> = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: posix(home),
    TMPDIR: posix(tmp),
  };
  for (const key of ['SYSTEMROOT', 'SystemRoot', 'WINDIR', 'ComSpec']) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return { ...env, ...extra };
}

function run(
  args: string[],
  env: NodeJS.ProcessEnv,
  opts: { cwd?: string; input?: string; bashArgs?: string[] } = {},
): Result {
  const result = spawnSync(
    'bash',
    [...(opts.bashArgs ?? []), posix(join(RELEASE_DIR, 'release.sh')), ...args],
    { cwd: opts.cwd ?? repoRoot, env, input: opts.input ?? '', encoding: 'utf8' },
  );
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    out: `${result.stdout}${result.stderr}`,
  };
}

/**
 * Bash with the sourced files loaded, as the behavioural tests need them: the
 * terminal, live and type-ahead checks are overridden after sourcing
 * (test-only, never through the environment).
 */
function harness(sources: string[], body: string, env: NodeJS.ProcessEnv, input = ''): Result {
  const lines = [
    'set -euo pipefail',
    'shopt -s inherit_errexit',
    `TOP=${q(posix(repoRoot).replace(/\/$/, ''))}`,
    `SCRIPT_DIR=${q(posix(RELEASE_DIR))}`,
    'DRY_RUN="${HARNESS_DRY_RUN:-0}"',
    'PROMPTED=0',
    ...sources.map((name) => `source ${q(posix(join(SH_DIR, `${name}.sh`)))}`),
    'require_tty() { :; }',
    'require_live() { :; }',
    'flush_input() { :; }',
    body,
  ];
  const result = spawnSync('bash', ['-c', lines.join('\n')], {
    cwd: repoRoot,
    env,
    input,
    encoding: 'utf8',
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    out: `${result.stdout}${result.stderr}`,
  };
}

/** A PATH folder whose docker, gh, curl and npm only log that they ran. */
function loggingStubs(dir: string): { bin: string; log: string } {
  const bin = join(dir, 'stub-bin');
  const log = join(dir, 'stub.log');
  mkdirSync(bin, { recursive: true });
  for (const name of ['docker', 'gh', 'curl', 'npm']) {
    writeFileSync(
      join(bin, name),
      `#!/usr/bin/env bash\nprintf '%s %s\\n' ${name} "$*" >> ${q(posix(log))}\nexit 0\n`,
      { mode: 0o755 },
    );
  }
  return { bin, log };
}

const stubLog = (log: string): string => (existsSync(log) ? readFileSync(log, 'utf8') : '');

/**
 * A clone of this repo's HEAD with the working copy's release scripts on top,
 * committed when `commit` (so the tests check the code under review, not HEAD).
 */
function cloneWithScripts(dest: string, commit: boolean): void {
  execFileSync('git', ['clone', '--quiet', posix(repoRoot), posix(dest)]);
  const target = join(dest, 'scripts', 'release');
  mkdirSync(join(target, 'sh'), { recursive: true });
  writeFileSync(join(target, 'release.sh'), readFileSync(join(RELEASE_DIR, 'release.sh')));
  for (const name of readdirSync(SH_DIR)) {
    writeFileSync(join(target, 'sh', name), readFileSync(join(SH_DIR, name)));
  }
  if (!commit) return;
  const git = (...args: string[]): void => {
    execFileSync('git', ['-C', posix(dest), ...args], { stdio: 'ignore' });
  };
  git('add', '--', 'scripts/release');
  git(
    '-c',
    'user.name=release-sh test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--quiet',
    '--allow-empty',
    '-m',
    'test: the release scripts under review',
  );
}

// --- S1: bash only, the entry order, never -x ---------------------------------

describe('release.sh entry (S1, #200 C1.3, C10, L8)', () => {
  const entry = fileText('release.sh');
  const lines = entry.split(/\r?\n/);
  const at = (text: string): number => {
    const i = lineOf(lines, text);
    assert.ok(i > -1, text);
    return i;
  };

  it('starts every release shell file with the bash shebang', () => {
    for (const [name, text] of files) {
      assert.equal(text.split(/\r?\n/)[0], '#!/usr/bin/env bash', name);
    }
  });

  it('runs the version check, xtrace, the C10 detection, then set/shopt/umask, unset, args, decision, terminal, C3 and sourcing', () => {
    const order = [
      'BASH_VERSINFO[0] < 4',
      'if [[ $- == *x* ]]; then',
      '"$(declare -F)"',
      '"$(trap -p DEBUG ERR RETURN)"',
      '[[ -z "${BASH_ENV:-}"',
      'GIT_CONFIG_PARAMETERS DOCKER_HOST DOCKER_CONTEXT',
      'set -euo pipefail',
      'shopt -s inherit_errexit',
      'umask 077',
      "IFS=$' \\t\\n'",
      'export LC_ALL=C',
      'export MSYS_NO_PATHCONV=1',
      'unset V PR M REL IMG',
      'while [[ $# -gt 0 ]]; do',
      'readonly DRY_RUN',
      'refusing a live run in this shell',
      'a live release needs a terminal',
      'rev-parse --show-toplevel',
      'git diff --quiet HEAD -- scripts/release',
      'source "$SCRIPT_DIR/sh/$release_file.sh"',
      'phase-b) phase_b_main ;;',
    ];
    const indexes = order.map(at);
    for (let i = 1; i < indexes.length; i += 1) {
      assert.ok((indexes[i] ?? 0) > (indexes[i - 1] ?? 0), `${order[i - 1]} before ${order[i]}`);
    }
    // nothing runs before the bash version check but comments
    const first = lines.findIndex((line) => line.trim() !== '' && !line.startsWith('#'));
    assert.equal(first, at('BASH_VERSINFO[0] < 4'));
  });

  it('refuses -x in $- and has no xtrace anywhere', () => {
    assert.ok(entry.includes("echo 'release.sh: never run with -x (it would print tokens)' >&2"));
    for (const banned of ['set -x', '-o xtrace', 'bash -x', 'BASH_XTRACEFD', 'set -o xtrace']) {
      assert.ok(!script.includes(banned), banned);
    }
  });

  it('refuses the C10 names and the docker overrides (L11) in a live run only', () => {
    for (const name of [
      'GIT_DIR',
      'GIT_WORK_TREE',
      'GIT_INDEX_FILE',
      'GIT_OBJECT_DIRECTORY',
      'GIT_ALTERNATE_OBJECT_DIRECTORIES',
      'GIT_COMMON_DIR',
      'GIT_CONFIG_COUNT',
      'GIT_CONFIG_PARAMETERS',
      'DOCKER_HOST',
      'DOCKER_CONTEXT',
    ]) {
      assert.match(entry, new RegExp(`for release_name in [^\\n]*\\b${name}\\b`), name);
    }
    const decision = entry.slice(entry.indexOf('if [[ -n "$release_env_issues" ]]; then'));
    assert.ok(decision.indexOf('if [[ "$DRY_RUN" = 0 ]]; then') > -1);
    assert.ok(decision.indexOf('exit 1') < decision.indexOf('warning'));
  });

  it('checks the sourced files are tracked and unmodified before sourcing them (L10)', () => {
    const checks = at('git ls-files --error-unmatch -- "scripts/release/$release_file"');
    const diff = at('git diff --quiet HEAD -- scripts/release');
    const bits = at('if grep -q \'^[a-zS]\' <<<"$release_index"; then');
    const source = at('source "$SCRIPT_DIR/sh/$release_file.sh"');
    assert.ok(checks < source && diff < source && bits < source);
    assert.ok(at('if [[ "$DRY_RUN" = 0 ]]; then') < checks);
  });
});

// --- S4: pins -----------------------------------------------------------------

describe('image pins in sh/pins.sh only (S4, ADR 0037, C11)', () => {
  const pins = fileText('sh/pins.sh');

  it('holds only comments, NAME=pin lines and one readonly line', () => {
    const lines = pins.split(/\r?\n/).filter((line) => line !== '');
    const pinLines = lines.filter((line) => !line.startsWith('#') && !line.startsWith('readonly '));
    assert.equal(lines.filter((line) => line.startsWith('readonly ')).length, 1);
    assert.deepEqual(
      pinLines.map((line) => line.split('=')[0]),
      ['NODE_IMAGE', 'REDIS_IMAGE', 'GITLEAKS_IMAGE', 'BUILDKIT_IMAGE'],
    );
    for (const line of pinLines) {
      assert.match(line, /^[A-Z_]+='[a-z0-9./-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}'$/, line);
      assert.ok(!line.includes(':latest'), line);
    }
    assert.equal(
      lines.find((line) => line.startsWith('readonly ')),
      'readonly NODE_IMAGE REDIS_IMAGE GITLEAKS_IMAGE BUILDKIT_IMAGE',
    );
    assert.match(pins, /^NODE_IMAGE='node:24@sha256:[0-9a-f]{64}'$/m);
    assert.match(pins, /^GITLEAKS_IMAGE='zricethezav\/gitleaks:v8\.24\.0@sha256:[0-9a-f]{64}'$/m);
    assert.match(pins, /^BUILDKIT_IMAGE='moby\/buildkit:v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}'$/m);
  });

  it('is the only release script file with an image reference or a digest', () => {
    for (const [name, text] of files) {
      if (name === 'sh/pins.sh') continue;
      for (const banned of ['@sha256:', 'node:24', 'redis:7', 'zricethezav/', 'moby/buildkit:']) {
        assert.ok(!text.includes(banned), `${name}: ${banned}`);
      }
    }
  });

  it('uses the Redis pin of the CI workflow (one Redis image)', () => {
    const redis = /^REDIS_IMAGE='([^']+)'$/m.exec(pins)?.[1] ?? '';
    assert.ok(redis !== '');
    assert.ok(readFileSync(join(repoRoot, '.github/workflows/ci.yml'), 'utf8').includes(redis));
  });
});

// --- S5: the state file is parsed, never sourced -------------------------------

describe('state file parsing (S5, C7)', () => {
  it('is never sourced, evaluated or declared from', () => {
    for (const line of codeLines(script)) {
      assert.ok(!/(?:^|[;&|]\s*)(?:source|\.)\s+\S*state/.test(line.trim()), line);
      assert.ok(!/\beval\b/.test(line), line);
    }
    const load = fn('state_load', 'brace');
    assert.ok(!/\bdeclare\b/.test(load.text));
    assert.ok(load.text.includes('^([a-z0-9_]+)=([A-Za-z0-9._:@-]*)$'));
    // the pair is copied out of BASH_REMATCH before the guard's own =~ overwrites it
    assert.ok(load.text.includes('key="${BASH_REMATCH[1]}"'));
    assert.ok(load.text.includes('value="${BASH_REMATCH[2]}"'));
    assert.ok(load.text.includes('state_pair_guard "$key" "$value"'));
    assert.ok(load.text.indexOf('state_pair_guard') < load.text.indexOf('STATE[$key]="$value"'));
    const guard = fn('state_pair_guard', 'brace');
    for (const key of [
      'kind',
      'version',
      'pr',
      'commit',
      'step4_token',
      'step6_token',
      'r4_token',
      'image_digest',
      'updated',
    ]) {
      assert.ok(guard.text.includes(key), key);
    }
    const set = fn('state_set', 'brace');
    assert.ok(set.text.includes('tmp="$(mktemp "$REL/state.XXXXXX")"'));
    assert.ok(set.text.includes('chmod 600 "$tmp"'));
    assert.ok(set.text.includes('mv -f "$tmp" "$REL/state"'));
    assert.ok(!script.includes('state.tmp'));
  });
});

// --- S7: errexit-safe calls (C1, M4) --------------------------------------------

/** The C1.1 functions: never in a condition, never in $( ), never before && or ||. */
const C1_NAMES = String.raw`(?:phase_[a-z0-9_]+|step_[0-9a-z_]+|r[0-9]_[a-z0-9_]+|reader_[a-z0-9_]+|image_bump_build|build_container|push_image|check_release_builder|ensure_release_builder|[a-z0-9_]+_guard|remove_release_dir|require_[a-z0-9_]+|state_load|state_set)`;

describe('errexit-safe calls and explicit guards (S7, C1, M4)', () => {
  const lines = codeLines(script);

  it('never calls a step, guard or credential function from a condition, $( ) or an && / || list', () => {
    const after = new RegExp(
      String.raw`(?:\bif|\bwhile|\buntil|!|&&|\|\|)\s+${C1_NAMES}\b|\$\(\s*${C1_NAMES}\b`,
    );
    const before = new RegExp(String.raw`(?:^|[\s;])${C1_NAMES}(?:\s+[^;&|]*)?\s(?:&&|\|\|)`);
    for (const line of lines) {
      assert.ok(!after.test(line), line);
      if (/^\s*[a-z_][a-z0-9_]*\(\) [({]/.test(line)) continue;
      assert.ok(!before.test(line), line);
    }
  });

  it('lets only confirm, ask_info and state_done sit in a condition among the script functions', () => {
    const defined = new Set(definedFunctions());
    const allowed = new Set(['confirm', 'ask_info', 'state_done']);
    for (const line of lines) {
      for (const m of line.matchAll(/(?:\bif|\bwhile|\buntil)\s+(?:!\s+)?([a-z_][a-z0-9_]*)\b/g)) {
        const name = m[1] ?? '';
        if (defined.has(name)) assert.ok(allowed.has(name), line);
      }
    }
  });

  it('keeps the guard helpers brace functions and the steps subshell functions (M4)', () => {
    for (const name of [
      'die',
      'require_tty',
      'require_live',
      'require_reviewed_code',
      'require_clean_head',
      'check_version',
      'check_release_builder',
      'home_guard',
      'outside_repo_guard',
      'release_dir_guard',
      'dry_dir_guard',
      'state_pair_guard',
      'state_load',
      'state_set',
    ]) {
      fn(name, 'brace');
    }
    for (const name of ['build_container', 'push_image', 'ensure_release_builder', 'dry_cleanup']) {
      fn(name, 'subshell');
    }
    for (const name of definedFunctions()) {
      if (/_guard$/.test(name) || /^require_/.test(name)) fn(name, 'brace');
    }
  });

  it('sets inherit_errexit after set -euo pipefail, and declares before assigning $( )', () => {
    const entry = fileText('release.sh');
    assert.ok(entry.indexOf('shopt -s inherit_errexit') > entry.indexOf('set -euo pipefail'));
    for (const line of lines) {
      assert.ok(
        !/\b(local|declare|readonly)\s+(?:-[a-zA-Z]+\s+)?[A-Za-z_][A-Za-z0-9_]*="?\$\(/.test(line),
        line,
      );
    }
  });

  it('ends every check that must stop the release in || die (C1.2)', () => {
    // joins continuation lines, so a multi-line docker command is one line
    const joined = script
      .replace(/\\\r?\n/g, ' ')
      .split(/\r?\n/)
      .filter((l) => !/^\s*#/.test(l));
    const must = [
      /\bgit merge-base --is-ancestor\b/,
      /\bdocker start -a sync-release-build\b/,
      /\bgit bundle create\b/,
      /\bdocker cp\b/,
      /\bdocker exec -i\b/,
      /\bdocker login\b/,
      /\bdocker buildx build\b/,
      /\bmkdir -p "\$REL"/,
      /\bchmod 700\b/,
      /\bgit clone\b/,
      /\[ "\$\(git rev-parse HEAD\)" =/,
      /\[ -z "\$\(git status --porcelain\)" \]/,
    ];
    let seen = 0;
    for (const line of joined) {
      if (!must.some((re) => re.test(line))) continue;
      // the container script (inside bash -c '...') is not host code
      if (/^\s*git clone --quiet --branch "\$REF" \/release\.bundle/.test(line)) continue;
      seen += 1;
      assert.match(line, /\|\| (die\b|\{)/, line);
    }
    assert.ok(seen >= 5, `${seen} guarded commands`);
    assert.match(fn('die', 'brace').text, /\n\s*exit 1\n\}$/);
  });
});

// --- L9: the unset list covers the globals --------------------------------------

describe('inherited variables (C2, L9)', () => {
  const entry = fileText('release.sh');
  const unsetText = /^unset ((?:[^\n]*\\\n)*[^\n]*)$/m.exec(entry)?.[1] ?? '';
  const unsetList = new Set(unsetText.replace(/\\\n/g, ' ').split(/\s+/).filter(Boolean));

  it('unsets the token names and the helpers next to them before anything uses them', () => {
    for (const name of [
      'NPM_TOKEN',
      'T',
      'SAME',
      'S',
      'OK',
      'V',
      'PR',
      'M',
      'REL',
      'IMG',
      'REF',
      'MODE',
      'SRC_URL',
      'RV',
      'RM',
      'ACCEPT_UNFIXED',
      'PROMPTED',
      'DRY_RUN',
    ]) {
      assert.ok(unsetList.has(name), name);
    }
  });

  it('unsets every UPPERCASE name the scripts assign, except the deliberate environment ones', () => {
    // read from the environment on purpose, or only set for a container
    const deliberate = new Set([
      'IFS',
      'LC_ALL',
      'MSYS_NO_PATHCONV',
      'DOCKER_CONFIG',
      'BUILDX_CONFIG',
      'COREPACK_ENABLE_DOWNLOAD_PROMPT',
      'BASH_REMATCH',
    ]);
    const code = codeLines(script)
      .join('\n')
      // container environment (-e NAME=...) is not a shell variable
      .replace(/-e [A-Z_]+=/g, '-e ');
    const assigned = new Set<string>();
    for (const m of code.matchAll(/(?:^|[\s;(])([A-Z][A-Z0-9_]*)(?:\[[^\]]*\])?\+?=/gm))
      assigned.add(m[1] ?? '');
    for (const m of code.matchAll(/\blocal(?: -a)? ((?:[A-Za-z_][A-Za-z0-9_]*(?:=\S*)? ?)+)/g)) {
      for (const part of (m[1] ?? '').split(' ')) {
        const name = part.split('=')[0] ?? '';
        if (/^[A-Z]/.test(name)) assigned.add(name);
      }
    }
    for (const name of assigned) {
      if (deliberate.has(name)) continue;
      assert.ok(unsetList.has(name), `${name} is assigned but not in the unset list of release.sh`);
    }
  });
});

// --- behavioural: the entry point --------------------------------------------

describe('release.sh refusals (B1, B2, B3, B9, B11)', { skip: !runBash }, () => {
  it('B1: a live run without a terminal stops at once and runs no stub (ADR 0036)', () => {
    const t = tempRoot('release-sh-b1-');
    try {
      const { bin, log } = loggingStubs(t.root);
      const env = cleanEnv(t.home, t.tmp, { PATH: `${posix(bin)}:${process.env.PATH ?? ''}` });
      const r = run(['phase-b', '--version', '1.0.0', '--pr', '1'], env);
      assert.equal(r.status, 1, r.out);
      assert.ok(
        r.stderr.includes(
          'release.sh: a live release needs a terminal (run it yourself in Git Bash); for QA use --dry-run',
        ),
        r.out,
      );
      assert.equal(stubLog(log), '');
      assert.deepEqual(readdirSync(t.home), []);
    } finally {
      rmSync(t.root, { recursive: true, force: true });
    }
  });

  it('B2: bash -x and SHELLOPTS=xtrace are refused before anything runs', () => {
    const t = tempRoot('release-sh-b2-');
    try {
      const env = cleanEnv(t.home, t.tmp);
      for (const r of [
        run(['phase-b', '--dry-run'], env, { bashArgs: ['-x'] }),
        run(['phase-b', '--dry-run'], { ...env, SHELLOPTS: 'xtrace' }),
      ]) {
        assert.equal(r.status, 1, r.out);
        assert.ok(
          r.stderr.includes('release.sh: never run with -x (it would print tokens)'),
          r.out,
        );
        assert.ok(!r.out.includes('dry run'), r.out);
      }
    } finally {
      rmSync(t.root, { recursive: true, force: true });
    }
  });

  it('B3: bad arguments exit 2 and create nothing (C6)', () => {
    const t = tempRoot('release-sh-b3-');
    try {
      const env = cleanEnv(t.home, t.tmp);
      const cases: string[][] = [
        ['phase-b', '--version', '1/../..'],
        ['phase-b', '--version', '1.0'],
        ['phase-b', '--version', 'v1.0.0'],
        ['phase-b', '--version', '1.0.0', '--pr', '0'],
        ['phase-b', '--version', '1.0.0', '--pr', '1a'],
        ['phase-b', '--version', '1.0.0', '--oops'],
        ['phase-b'],
        ['release'],
        [],
        ['image-bump-build', '--ref', '-oops', '--commit', 'a'.repeat(40), '--dir', '/tmp/x'],
        [
          'image-bump-build',
          '--ref',
          '--upload-pack=x',
          '--commit',
          'a'.repeat(40),
          '--dir',
          '/tmp/x',
        ],
        ['image-bump-build', '--ref', 'a..b', '--commit', 'a'.repeat(40), '--dir', '/tmp/x'],
        ['image-bump-build', '--ref', 'main', '--commit', 'abc', '--dir', '/tmp/x'],
        [
          'image-bump-build',
          '--ref',
          'main',
          '--commit',
          'a'.repeat(40),
          '--dir',
          '/tmp/x',
          '--dry-run',
        ],
        ['reader', '--version', '1.0.0', '--accept-unfixed', '0'],
        ['reader', '--version', '1.0.0', '--accept-unfixed', '27,'],
        ['reader', '--version', '1.0.0', '--accept-unfixed', '27,,28'],
        ['reader', '--version', '1.0.0', '--accept-unfixed', '1e3'],
        ['reader', '--version', '1.0.0', '--pr', '3'],
        ['phase-a', '--version', '1.0.0'],
      ];
      // Windows drops a trailing line break from argv on the way to Git Bash
      if (process.platform !== 'win32') {
        cases.push(['phase-b', '--version', '1.0.0\n'], ['phase-b', '--pr', '1\n', '--dry-run']);
      }
      for (const args of cases) {
        const r = run(args, env);
        assert.equal(r.status, 2, `${JSON.stringify(args)}: ${r.out}`);
        // the value is never printed back
        assert.ok(!r.out.includes('1/../..') && !r.out.includes('--upload-pack=x'), r.out);
      }
      assert.deepEqual(readdirSync(t.home), []);
      assert.deepEqual(readdirSync(t.tmp), []);
    } finally {
      rmSync(t.root, { recursive: true, force: true });
    }
  });

  it('B9: a live run refuses a hostile shell before any stub runs (C10, L11)', () => {
    const t = tempRoot('release-sh-b9-');
    try {
      const { bin, log } = loggingStubs(t.root);
      const base = cleanEnv(t.home, t.tmp, { PATH: `${posix(bin)}:${process.env.PATH ?? ''}` });
      const cases: [Record<string, string>, string][] = [
        [{ 'BASH_FUNC_printf%%': '() { builtin printf "$@"; }' }, 'shell functions imported'],
        [{ BASH_ENV: '/dev/null' }, 'BASH_ENV or ENV is set'],
        [{ SHELLOPTS: 'errtrace' }, 'functrace or errtrace is on'],
        [{ GIT_DIR: 'elsewhere' }, 'GIT_DIR is set'],
        [{ GIT_CONFIG_COUNT: '1' }, 'GIT_CONFIG_COUNT is set'],
        [{ GIT_CONFIG_PARAMETERS: "'core.x=y'" }, 'GIT_CONFIG_PARAMETERS is set'],
        [{ DOCKER_HOST: 'tcp://elsewhere:2375' }, 'DOCKER_HOST is set'],
        [{ DOCKER_CONTEXT: 'remote' }, 'DOCKER_CONTEXT is set'],
      ];
      for (const [extra, message] of cases) {
        const r = run(['phase-b', '--version', '1.0.0', '--pr', '1'], { ...base, ...extra });
        assert.equal(r.status, 1, r.out);
        assert.ok(r.stderr.includes('refusing a live run in this shell'), r.out);
        assert.ok(r.stderr.includes(message), r.out);
        assert.ok(!r.stderr.includes('needs a terminal'), r.out);
      }
      assert.equal(stubLog(log), '');
    } finally {
      rmSync(t.root, { recursive: true, force: true });
    }
  });

  it('B11: release.sh of another clone, started from this clone, stops before any stub runs (C3)', () => {
    const t = tempRoot('release-sh-b11-');
    try {
      const { bin, log } = loggingStubs(t.root);
      const other = join(t.root, 'other');
      cloneWithScripts(other, false);
      const env = cleanEnv(t.home, t.tmp, { PATH: `${posix(bin)}:${process.env.PATH ?? ''}` });
      const result = spawnSync(
        'bash',
        [posix(join(other, 'scripts', 'release', 'release.sh')), 'phase-a', '--dry-run'],
        { cwd: repoRoot, env, input: '', encoding: 'utf8' },
      );
      assert.equal(result.status, 1, `${result.stdout}${result.stderr}`);
      assert.ok(result.stderr.includes('belongs to another clone'), result.stderr);
      assert.equal(stubLog(log), '');
      // and from a subfolder of this clone
      const sub = run(['phase-a', '--dry-run'], env, { cwd: join(repoRoot, 'scripts') });
      assert.equal(sub.status, 1, sub.out);
      assert.ok(sub.stderr.includes('run it from the repo root'), sub.out);
    } finally {
      rmSync(t.root, { recursive: true, force: true });
    }
  });

  it('B11: require_reviewed_code refuses a modified, assume-unchanged or skip-worktree script (C3, L10)', () => {
    const t = tempRoot('release-sh-b11b-');
    try {
      const clone = join(t.root, 'clone');
      cloneWithScripts(clone, true);
      const env = cleanEnv(t.home, t.tmp);
      const check = (): Result => {
        const result = spawnSync(
          'bash',
          [
            '-c',
            `set -euo pipefail; source scripts/release/sh/common.sh; require_reviewed_code; echo REVIEWED`,
          ],
          { cwd: clone, env, encoding: 'utf8' },
        );
        return {
          status: result.status,
          stdout: result.stdout,
          stderr: result.stderr,
          out: `${result.stdout}${result.stderr}`,
        };
      };
      const clean = check();
      assert.equal(clean.status, 0, clean.out);
      assert.ok(clean.out.includes('REVIEWED'));
      const common = join(clone, 'scripts', 'release', 'sh', 'common.sh');
      const original = readFileSync(common, 'utf8');
      writeFileSync(common, `${original}\n# local edit\n`);
      const edited = check();
      assert.equal(edited.status, 1, edited.out);
      assert.ok(edited.stderr.includes('differs from HEAD'), edited.out);
      for (const bit of ['--assume-unchanged', '--skip-worktree']) {
        execFileSync('git', [
          '-C',
          posix(clone),
          'update-index',
          bit,
          'scripts/release/sh/common.sh',
        ]);
        const r = check();
        assert.equal(r.status, 1, `${bit}: ${r.out}`);
        assert.ok(r.stderr.includes('assume-unchanged or skip-worktree'), r.out);
        execFileSync('git', [
          '-C',
          posix(clone),
          'update-index',
          bit.replace('--', '--no-'),
          'scripts/release/sh/common.sh',
        ]);
      }
    } finally {
      rmSync(t.root, { recursive: true, force: true });
    }
  });
});

// --- behavioural: state file and folders --------------------------------------

describe('state file and folder guards (B4, B5, C7)', { skip: !runBash }, () => {
  const V = '1.0.0';

  it('B4: state_load refuses bad files and never runs a value; a valid file loads', () => {
    const t = tempRoot('release-sh-b4-');
    try {
      const rel = join(t.home, `sync-release-${V}`);
      mkdirSync(rel);
      const env = cleanEnv(t.home, t.tmp);
      const load = (content: string | null): Result => {
        rmSync(join(rel, 'state'), { force: true });
        if (content !== null) writeFileSync(join(rel, 'state'), content);
        return harness(
          ['pins', 'common'],
          `V=${V}; REL="$HOME/sync-release-$V"; IMG="$REL/image"; STATE_KIND=server
state_load
echo "LOADED ${'$'}{#STATE[@]} step1=$(state_get step1)"`,
          env,
        );
      };
      const ok = load(
        `kind=server\nversion=${V}\npr=7\ncommit=${'a'.repeat(40)}\nstep0=done\nstep1=done`,
      );
      assert.equal(ok.status, 0, ok.out);
      // the last line has no newline and is still read
      assert.ok(ok.stdout.includes('LOADED 6 step1=done'), ok.out);
      const marker = join(t.root, 'pwned');
      for (const bad of [
        'unknown=1\n',
        `version=1.0\n`,
        'step1=yes\n',
        `commit=${'g'.repeat(40)}\n`,
        `kind=server\r\nversion=${V}\r\n`,
        `step1=$(touch ${posix(marker)})\n`,
        'step1=`touch x`\n',
        'kind=reader\n',
        'step4_token=maybe\n',
        'r4_token=requested\n',
        ' kind=server\n',
        'kind = server\n',
      ]) {
        const r = load(bad);
        assert.equal(r.status, 1, `${JSON.stringify(bad)}: ${r.out}`);
        assert.ok(r.stderr.includes('state file'), r.out);
      }
      assert.ok(!existsSync(marker));
      // a symlinked state file or folder
      if (process.platform !== 'win32') {
        rmSync(join(rel, 'state'), { force: true });
        writeFileSync(join(t.root, 'elsewhere'), 'kind=server\n');
        symlinkSync(join(t.root, 'elsewhere'), join(rel, 'state'));
        const linked = harness(
          ['pins', 'common'],
          `V=${V}; REL="$HOME/sync-release-$V"; IMG="$REL/image"; STATE_KIND=server; state_load`,
          env,
        );
        assert.equal(linked.status, 1, linked.out);
        assert.ok(linked.stderr.includes('is a symlink'), linked.out);
        rmSync(join(rel, 'state'));
      }
    } finally {
      rmSync(t.root, { recursive: true, force: true });
    }
  });

  it('B4: state_set writes mode 600 through a fresh name and never follows a planted link', () => {
    const t = tempRoot('release-sh-b4w-');
    try {
      const rel = join(t.home, `sync-release-${V}`);
      mkdirSync(rel);
      const target = join(t.root, 'target');
      if (process.platform !== 'win32') symlinkSync(target, join(rel, 'state.tmp'));
      const env = cleanEnv(t.home, t.tmp);
      const r = harness(
        ['pins', 'common'],
        `V=${V}; REL="$HOME/sync-release-$V"; IMG="$REL/image"; STATE_KIND=server
state_set kind server
state_set version ${V}
state_set step4_token requested
state_set step4_token revoked
cat "$REL/state"`,
        env,
      );
      assert.equal(r.status, 0, r.out);
      const state = readFileSync(join(rel, 'state'), 'utf8');
      assert.match(
        state,
        /^kind=server\nstep4_token=revoked\nupdated=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\nversion=1\.0\.0\n$/,
      );
      if (process.platform !== 'win32') {
        assert.equal(statSync(join(rel, 'state')).mode & 0o777, 0o600);
        assert.ok(!existsSync(target));
      }
      assert.deepEqual(
        readdirSync(rel).filter((name) => name.startsWith('state.') && name !== 'state.tmp'),
        [],
      );
      // a value that is not allowed is never written
      const refused = harness(
        ['pins', 'common'],
        `V=${V}; REL="$HOME/sync-release-$V"; IMG="$REL/image"; STATE_KIND=server; state_set step4_token npm_secret`,
        env,
      );
      assert.equal(refused.status, 1, refused.out);
      assert.ok(!readFileSync(join(rel, 'state'), 'utf8').includes('npm_secret'));
    } finally {
      rmSync(t.root, { recursive: true, force: true });
    }
  });

  it('B4: refuses an empty, root, relative or in-repo HOME, and a symlink or file as the folder', () => {
    const t = tempRoot('release-sh-b4h-');
    try {
      // REL is built from $HOME inside bash: Git Bash rewrites HOME to its /c/... form
      const guard = (home: string): Result =>
        harness(
          ['pins', 'common'],
          `V=${V}; REL="$HOME/sync-release-$V"; IMG="$REL/image"; release_dir_guard server; echo GUARD-OK`,
          cleanEnv(t.home, t.tmp, { HOME: home }),
        );
      // Git Bash replaces an empty, root or relative HOME, so those three run on Linux only
      const homes = [posix(repoRoot), `${posix(repoRoot)}/scripts`];
      if (process.platform !== 'win32') homes.push('', '/', 'relative/home');
      for (const home of homes) {
        // the repo checks come before the folder check: nothing is created in the repo
        const r = guard(home);
        assert.notEqual(r.status, 0, `${home}: ${r.out}`);
        assert.ok(!r.out.includes('GUARD-OK'), r.out);
      }
      // a regular file and (not on Windows) a symlink in place of the folder
      writeFileSync(join(t.home, `sync-release-${V}`), 'x');
      const file = guard(posix(t.home));
      assert.equal(file.status, 1, file.out);
      const removeFile = harness(
        ['pins', 'common'],
        `V=${V}; REL="$HOME/sync-release-$V"; IMG="$REL/image"; remove_release_dir server`,
        cleanEnv(t.home, t.tmp),
        'y\n',
      );
      assert.equal(removeFile.status, 1, removeFile.out);
      assert.ok(existsSync(join(t.home, `sync-release-${V}`)));
      rmSync(join(t.home, `sync-release-${V}`));
      if (process.platform !== 'win32') {
        mkdirSync(join(t.root, 'elsewhere'));
        symlinkSync(join(t.root, 'elsewhere'), join(t.home, `sync-release-${V}`));
        const link = harness(
          ['pins', 'common'],
          `V=${V}; REL="$HOME/sync-release-$V"; IMG="$REL/image"; remove_release_dir server`,
          cleanEnv(t.home, t.tmp),
          'y\n',
        );
        assert.equal(link.status, 1, link.out);
        assert.ok(existsSync(join(t.root, 'elsewhere')));
      }
    } finally {
      rmSync(t.root, { recursive: true, force: true });
    }
  });

  it('B5: the release and dry-run folder guards pass and refuse as step 6 did (#122 table)', () => {
    const t = tempRoot('release-sh-b5-');
    try {
      const { home, tmp, root } = t;
      const elsewhere = join(root, 'elsewhere');
      mkdirSync(elsewhere);
      mkdirSync(join(home, 'sync-release-1.0.0'));
      mkdirSync(join(home, 'sync-release-1.0.2'));
      mkdirSync(join(home, 'sync-release-reader-1.0.0'));
      const links = process.platform !== 'win32';
      if (links) {
        symlinkSync(elsewhere, join(home, 'sync-release-1.0.1'));
        symlinkSync(elsewhere, join(home, 'sync-release-1.0.2', 'image'));
        symlinkSync(elsewhere, join(home, 'sync-release-reader-1.0.1'));
      }
      const dry = mkdtempSync(join(tmp, 'tmp.'));
      const dryLinked = mkdtempSync(join(tmp, 'tmp.'));
      if (links) symlinkSync(elsewhere, join(dryLinked, 'image'));
      // folders as bash expressions, built from $HOME and $TMPDIR inside bash (Git Bash rewrites HOME)
      const inHome = (name: string): string => `"$HOME"/${q(name)}`;
      const inTmp = (name: string): string => `"\${TMPDIR%/}"/${q(name)}`;
      const homeDir = '"$HOME"';
      const elsewhereDir = `"$HOME"/../elsewhere`;
      const dryName = basename(dry);
      const dryLinkedName = basename(dryLinked);
      const check = (v: string, rel: string, mode?: string): Result =>
        harness(
          ['pins', 'common'],
          `V=${q(v)}; RV=${q(v)}; M=${'a'.repeat(40)}; REL=${rel}; IMG="$REL/image"; MODE=${q(mode ?? '')}
case "$MODE" in
  dry-run) dry_dir_guard ;;
  reader) release_dir_guard reader ;;
  *) release_dir_guard server ;;
esac
echo GUARD-OK`,
          cleanEnv(home, tmp),
        );
      const ok = (v: string, rel: string, mode?: string): void => {
        const r = check(v, rel, mode);
        assert.ok(r.out.includes('GUARD-OK'), `${v} ${rel} ${mode ?? ''}: ${r.out}`);
        assert.equal(r.status, 0);
      };
      const refused = (v: string, rel: string, mode?: string): void => {
        const r = check(v, rel, mode);
        assert.ok(!r.out.includes('GUARD-OK'), `${v} ${rel} ${mode ?? ''}: ${r.out}`);
        assert.notEqual(r.status, 0);
      };
      ok('1.0.0', inHome('sync-release-1.0.0'));
      ok('1.0.0', inHome('sync-release-1.0.0'), 'release');
      ok('1.0.0', inHome('sync-release-1.0.0'), 'check');
      ok('1.0.0', inTmp(dryName), 'dry-run');
      ok('1.0.0', inTmp(`${dryName}/`), 'dry-run');
      ok('1.0.0', inHome('sync-release-reader-1.0.0'), 'reader');
      refused('1.0.0', homeDir);
      refused('1.0.0', homeDir, 'dry-run');
      refused('1.0.0', inHome('sync-release-1.0.0'), 'dry-run');
      refused('1.0.0', inTmp(`${dryName}/..`), 'dry-run');
      refused('1.0.0', elsewhereDir, 'dry-run');
      refused('1.0.0', inTmp(dryName));
      refused('1.0.0', inTmp(dryName), 'check');
      refused('1.0.0', inTmp(dryName), 'DRY-RUN');
      refused('1.0.3', inHome('sync-release-1.0.3'));
      refused('1.0.0', inHome('sync-release-1.0.0'), 'reader');
      refused('1.0.0', inHome('sync-release-reader-1.0.0'));
      refused('1/../..', inHome('sync-release-1/../..'));
      refused('1.0.0\n', inHome('sync-release-1.0.0'));
      if (links) {
        refused('1.0.1', inHome('sync-release-1.0.1'));
        refused('1.0.2', inHome('sync-release-1.0.2'));
        refused('1.0.0', inTmp(dryLinkedName), 'dry-run');
        refused('1.0.1', inHome('sync-release-reader-1.0.1'), 'reader');
      }
    } finally {
      rmSync(t.root, { recursive: true, force: true });
    }
  });
});
