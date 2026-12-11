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
function harness(
  sources: string[],
  body: string,
  env: NodeJS.ProcessEnv,
  input = '',
  cwd = repoRoot,
): Result {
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
    cwd,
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
function cloneWithScripts(dest: string, commit: boolean, extra: Record<string, string> = {}): void {
  execFileSync('git', ['clone', '--quiet', posix(repoRoot), posix(dest)]);
  const target = join(dest, 'scripts', 'release');
  mkdirSync(join(target, 'sh'), { recursive: true });
  writeFileSync(join(target, 'release.sh'), readFileSync(join(RELEASE_DIR, 'release.sh')));
  for (const name of readdirSync(SH_DIR)) {
    writeFileSync(join(target, 'sh', name), readFileSync(join(SH_DIR, name)));
  }
  for (const [path, text] of Object.entries(extra)) writeFileSync(join(dest, path), text);
  if (!commit) return;
  const git = (...args: string[]): void => {
    execFileSync('git', ['-C', posix(dest), ...args], { stdio: 'ignore' });
  };
  // a named branch, also when the source checkout is a detached tag (the build container).
  // D1's nested clone (inside the build container) is a clone of a release-sh-test checkout:
  // that branch is already there and is the clone's default branch, where Phase A refuses
  // to run, so it gets another name; -C creates or resets either one.
  const current = execFileSync('git', ['-C', posix(dest), 'rev-parse', '--abbrev-ref', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  const branch = current === 'release-sh-test' ? 'release-sh-test-nested' : 'release-sh-test';
  git('switch', '--quiet', '-C', branch);
  git('add', '--', 'scripts/release', ...Object.keys(extra));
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
      'GIT_CONFIG_PARAMETERS DOCKER_HOST DOCKER_CONTEXT GH_REPO GH_HOST BUILDX_BUILDER',
      'set -euo pipefail',
      'shopt -s inherit_errexit',
      'umask 077',
      "IFS=$' \\t\\n'",
      'unset CDPATH',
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
      'GH_REPO',
      'GH_HOST',
      'BUILDX_BUILDER',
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
    assert.ok(seen >= 15, `${seen} guarded commands`);
    assert.match(fn('die', 'brace').text, /\n\s*exit 1\n\}$/);
  });
});

// --- L9: the unset list covers the globals --------------------------------------

describe('inherited variables (C2, L9)', () => {
  const entry = fileText('release.sh');
  // the globals list (unset V PR ...), not the unset CDPATH next to the IFS reset
  const unsetText = /^unset (V (?:[^\n]*\\\n)*[^\n]*)$/m.exec(entry)?.[1] ?? '';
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
      // only in the environment of the reader dry run's smoke (env -u ... IMAGE=...)
      'IMAGE',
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
        [{ GH_REPO: 'someone/else' }, 'GH_REPO is set'],
        [{ GH_HOST: 'github.example.invalid' }, 'GH_HOST is set'],
        [{ BUILDX_BUILDER: 'elsewhere' }, 'BUILDX_BUILDER is set'],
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

// --- S2, S3, S6: credentials, forbidden commands, host code -----------------

/** A line with the quoted message of say/skip/die/confirm/ask_info blanked. */
const withoutMessages = (line: string): string =>
  line.replace(
    /\b(say|skip|die|confirm|ask_info|usage_error)\s+("(?:[^"\\]|\\.)*"|'[^']*')/g,
    '$1 MSG',
  );

/** The functions written over several lines (fn() reads those; one-liners hold no command here). */
const multiLineFunctions = (): string[] =>
  [...script.matchAll(/^([a-z_][a-z0-9_]*)\(\) [({](\s*#.*)?$/gm)].map((m) => m[1] ?? '');

const FORBIDDEN: [string, RegExp, string[]][] = [
  ['git tag -a', /\bgit tag -a\b/, ['tag_and_push']],
  ['git push', /\bgit push\b/, ['tag_and_push', 'phase_a_push']],
  ['docker login', /\bdocker login\b/, ['push_image']],
  ['--push', /\s--push\b/, ['push_image']],
  ['npm publish', /\bnpm publish\b/, ['step_4_publish']],
  ['gh release create', /\bgh release create\b/, ['step_7_release', 'r5_release']],
  ['docker buildx create', /\bdocker buildx create\b/, ['ensure_release_builder']],
  ['docker buildx rm', /\bdocker buildx rm\b/, ['ensure_release_builder']],
];

/** Code lines of a function with messages blanked, as [index in fn.lines, text]. */
const fnCode = (f: Fn): [number, string][] =>
  f.lines
    .map((line, i): [number, string] => [i, withoutMessages(line)])
    .filter(([, line]) => !/^\s*#/.test(line));

describe('token handling (S2, C2, C4, C12)', () => {
  const credential = ['step_4_publish', 'push_image'];
  const tokenOf: Record<string, string> = { step_4_publish: 'NPM_TOKEN', push_image: 'T' };

  it('reads a token with read -rs only in step_4_publish and push_image', () => {
    const readers = multiLineFunctions().filter((name) =>
      fn(name).lines.some((l) => /^\s*read -rs\b/.test(l)),
    );
    assert.deepEqual(readers.sort(), [...credential].sort());
  });

  for (const name of credential) {
    it(`${name}: subshell, require_live first, unset + local, trap, flush_input and PROMPTED=1 before each prompt`, () => {
      const f = fn(name, 'subshell');
      const token = tokenOf[name] as string;
      assert.equal(f.lines[1]?.trim(), 'require_live');
      const unsetAt = f.lines.findIndex((l) => new RegExp(`^\\s*unset (.* )?${token}\\b`).test(l));
      const localAt = f.lines.findIndex((l) => new RegExp(`^\\s*local (.* )?${token}=''`).test(l));
      const trapAt = f.lines.findIndex((l) => /^\s*trap '/.test(l));
      const reads = f.lines.flatMap((l, i) => (/^\s*read -rs\b/.test(l) ? [i] : []));
      assert.ok(unsetAt > 0 && localAt > unsetAt, `${name}: unset then local ${token}`);
      assert.ok(trapAt > localAt, `${name}: trap after the locals`);
      assert.ok(
        reads.length > 0 && trapAt < (reads[0] as number),
        `${name}: trap before the prompt`,
      );
      const trap = f.lines[trapAt] ?? '';
      assert.ok(trap.includes(`unset ${token}`) && trap.includes('token_reminder'), trap);
      const promptedAt = f.lines.findIndex((l) => l.trim() === 'PROMPTED=1');
      assert.ok(promptedAt > trapAt && promptedAt < (reads[0] as number), `${name}: PROMPTED=1`);
      for (const at of reads) {
        const before = f.lines.slice(at - 2, at).map((l) => l.trim());
        assert.ok(before.includes('flush_input'), `${name}: flush_input right before line ${at}`);
        assert.ok(new RegExp(`read -rs -p '[^']*' ${token}; echo$`).test(f.lines[at] ?? ''));
      }
      // the token key is written before the first prompt (C4)
      const requestedAt = f.lines.findIndex((l) => /state_set \S+ requested/.test(l));
      assert.ok(
        requestedAt > trapAt && requestedAt < (reads[0] as number),
        `${name}: requested first`,
      );
    });

    it(`${name}: the token only in the allow-listed line shapes`, () => {
      const f = fn(name);
      const token = tokenOf[name] as string;
      const use = new RegExp(`\\$\\{?${token}\\b`);
      const shapes = [
        new RegExp(`^\\s*read -rs -p '[^']*' ${token}; echo$`),
        new RegExp(`^\\s*\\[ -n "\\$(\\{${token}:-\\}|${token})" \\] \\|\\| die '[^']*'$`),
        new RegExp(`^\\s*case "\\$${token}" in [a-z]+_\\*\\) ;; \\*\\) die '[^']*' ;; esac$`),
        new RegExp(
          `^\\s*printf '[^']*' "\\$${token}" \\| docker (exec -i "\\$C" sh -c '[^']*'|login [a-z.]+ -u [a-z]+ --password-stdin) \\|\\| die '[^']*'$`,
        ),
        new RegExp(
          `^\\s*S="\\$\\(printf '[^']*' "\\$${token}" \\| curl -q -fsS -D - -H @- https://api\\.github\\.com/user \\|`,
        ),
      ];
      const uses = f.lines.filter((l) => !/^\s*#/.test(l) && use.test(l));
      assert.ok(uses.length >= 3, `${name}: ${uses.length} uses`);
      for (const line of uses) {
        assert.ok(
          shapes.some((shape) => shape.test(line)),
          `${name}: the token in an unexpected line: ${line.trim()}`,
        );
      }
    });
  }

  it('never exports the token names, passes them as a prefix, writes them to state or echoes them', () => {
    for (const line of codeLines(script)) {
      assert.ok(
        !/\b(export|declare -x|declare -gx)\b[^#]*\b(NPM_TOKEN|T)\b(?!\w)/.test(line),
        line,
      );
      assert.ok(!/(^|[;&|]\s*)(NPM_TOKEN|T)=\S*\s+[a-z]/.test(line.trim()), line);
      assert.ok(!/\bstate_set\b.*\$\{?(NPM_TOKEN|T)\b/.test(line), line);
      assert.ok(!/\becho\b.*\$\{?(NPM_TOKEN|T)\b/.test(line), line);
    }
    // only the two credential functions touch the values
    for (const name of multiLineFunctions()) {
      if (name === 'step_4_publish' || name === 'push_image') continue;
      assert.ok(!/\$\{?(NPM_TOKEN|T)\b/.test(fn(name).text), name);
    }
  });

  it('prints the revoke reminder from the trap, naming the token, never a value (C4)', () => {
    const r = fn('token_reminder', 'brace');
    assert.ok(r.text.includes('"${PROMPTED:-0}" = 1'), r.text);
    assert.ok(!/\$\{?(NPM_TOKEN|T)\b/.test(r.text));
    const revoke = fn('revoke_pending_tokens', 'brace');
    assert.ok(
      revoke.text.includes(
        "confirm 'Revoked every token created for this release, and the token pages list none?' yes || die",
      ),
    );
  });
});

describe('changes only after a y/N, never in a dry run (S3, C5, C8, C10)', () => {
  it('runs each forbidden command only in its allow-listed function, after require_live and a confirm', () => {
    for (const [label, pattern, allowed] of FORBIDDEN) {
      const users = multiLineFunctions().filter((name) =>
        fnCode(fn(name)).some(([, line]) => pattern.test(line)),
      );
      assert.deepEqual(users.sort(), [...allowed].sort(), label);
      for (const name of allowed) {
        const f = fn(name);
        const code = fnCode(f);
        assert.equal(f.lines[1]?.trim(), 'require_live', `${name} starts with require_live`);
        const first = code.find(([, line]) => pattern.test(line))?.[0] ?? -1;
        const confirmAt = code.find(([, line]) => /\bconfirm\b/.test(line))?.[0] ?? -1;
        assert.ok(confirmAt > 0 && confirmAt < first, `${label} in ${name}: a confirm comes first`);
      }
    }
    // release.sh itself runs none of them
    for (const line of codeLines(fileText('release.sh')).map(withoutMessages)) {
      for (const [label, pattern] of FORBIDDEN) assert.ok(!pattern.test(line), `${label}: ${line}`);
    }
  });

  it('removes folders with rm -rf only behind a folder guard or on its own mktemp config', () => {
    const users = multiLineFunctions().filter((name) =>
      fnCode(fn(name)).some(([, line]) => /\brm -rf\b/.test(line)),
    );
    assert.deepEqual(users.sort(), [
      'build_container',
      'dry_cleanup',
      'push_image',
      'r3_check_image',
      'r6_anonymous_pull',
      'remove_release_dir',
      'step_6_check_image',
    ]);
    for (const name of users) {
      const f = fn(name);
      for (const [, line] of fnCode(f).filter(([, l]) => /\brm -rf\b/.test(l))) {
        const onConfig = /rm -rf "\$DOCKER_CONFIG"/.test(line);
        assert.ok(
          onConfig || /\b(release_dir_guard|dry_dir_guard)\b/.test(f.text),
          `${name}: ${line}`,
        );
        assert.ok(!line.includes('*'), `${name}: no glob in ${line}`);
      }
    }
    assert.ok(fn('remove_release_dir').text.includes('confirm'));
  });

  it('never merges, approves, reviews or closes on GitHub', () => {
    assert.ok(!/\bgh (pr (merge|review|close)|issue close)\b/.test(script));
  });

  it('require_live checks the mode and the terminal; confirm dies in a dry run', () => {
    const live = fn('require_live', 'brace').text;
    assert.ok(live.includes('"${DRY_RUN:-1}" = 0') && live.includes('require_tty'), live);
    assert.ok(fn('require_tty', 'brace').text.includes('[ -t 0 ]'));
    const confirm = fn('confirm', 'brace');
    const dies = lineOf(confirm.lines, "die 'confirm reached in a dry run'");
    assert.ok(dies > 0 && dies < lineOf(confirm.lines, 'read -r'), confirm.text);
  });

  it('keeps image_bump_build free of any forbidden command and token prompt', () => {
    const bump = fnCode(fn('image_bump_build'));
    for (const [label, pattern] of FORBIDDEN) {
      assert.ok(!bump.some(([, line]) => pattern.test(line)), label);
    }
    assert.ok(!bump.some(([, line]) => /\bread -rs\b|\bpush_image\b/.test(line)));
  });

  it('push_image: a fixed case on server|reader with *) die, and the check marker before the prompt (C8)', () => {
    const push = fn('push_image', 'subshell');
    const caseAt = lineOf(push.lines, 'case "${1:-}" in');
    assert.ok(caseAt > 0);
    assert.ok(push.lines.some((l) => l.trim() === 'server)'));
    assert.ok(push.lines.some((l) => l.trim() === 'reader)'));
    assert.ok(push.lines.some((l) => /^\s*\*\) die /.test(l)));
    const checkedAt = lineOf(push.lines, '"$D/checked"');
    assert.ok(checkedAt > caseAt && checkedAt < lineOf(push.lines, 'read -rs'));
    assert.equal(push.lines.filter((l) => /\s--push\b/.test(l)).length, 1, 'one --push');
  });

  it('starts every curl with -q (no .curlrc, C10)', () => {
    const curls = codeLines(script)
      .map(withoutMessages)
      .filter((l) => /(^|[|;(&]\s*)curl\b/.test(l.trim()));
    assert.ok(curls.length > 0);
    for (const line of curls) assert.ok(/\bcurl -q\b/.test(line), line);
  });
});

describe('the host runs no project code (S6, C11)', () => {
  /** The lines that run on the host: not part of a docker run|exec|create. */
  function hostLines(text: string): string[] {
    const out: string[] = [];
    let docker = false;
    let quoteOpen = false;
    let continued = false;
    for (const raw of codeLines(text)) {
      const line = withoutMessages(raw);
      const inCommand = docker && (continued || quoteOpen);
      if (!inCommand) docker = /\bdocker (run|exec|create)\b/.test(line);
      if (!docker) out.push(line);
      const quotes = (line.replace(/"[^"']*"/g, '').match(/'/g) ?? []).length;
      if (docker && quotes % 2 === 1) quoteOpen = !quoteOpen;
      continued = /\\$/.test(line);
    }
    return out;
  }
  const projectCode =
    /(^|[\s;|&(])(node|pnpm|npx|corepack|yarn|bun|tsx)(\s|$)|node_modules\/\.bin|\S+\.ts(\s|$)/;

  for (const file of ['sh/common.sh', 'sh/phase-b.sh', 'sh/reader.sh', 'release.sh']) {
    it(`${file}: no node, pnpm, npx, corepack, yarn, bun, tsx or *.ts outside docker`, () => {
      for (const line of hostLines(fileText(file))) {
        assert.ok(!projectCode.test(line), `${file}: ${line.trim()}`);
      }
    });
  }

  it('sh/phase-a.sh: only pnpm changeset on the host', () => {
    for (const line of hostLines(fileText('sh/phase-a.sh'))) {
      const stripped = line.replace(/\bpnpm changeset\b|node_modules\/\.bin\/changeset\b/g, '');
      assert.ok(!projectCode.test(stripped), line.trim());
    }
  });

  it('sh/phase-a.sh: every host pnpm runs without MSYS_NO_PATHCONV (Git Bash, #201 Q1)', () => {
    const pnpmLines = hostLines(fileText('sh/phase-a.sh')).filter((line) =>
      /(^|[\s;|&(])pnpm\s/.test(line),
    );
    assert.ok(pnpmLines.length >= 2, pnpmLines.join('\n'));
    for (const line of pnpmLines) {
      assert.match(line.trim(), /^env -u MSYS_NO_PATHCONV pnpm /, line.trim());
    }
  });
});

// --- behavioural: credentials, failures, dry runs ----------------------------

const STUB_BIN = join(RELEASE_DIR, 'test-fixtures', 'stub-bin');
/** Bash lines that put the fixture stubs first on PATH (the real git behind them). */
const STUBS_ON_PATH = [
  'export STUB_REAL_GIT="$(command -v git)"',
  `PATH="$(cd ${q(posix(STUB_BIN))} && pwd):$PATH"`,
  'export PATH',
].join('\n');
const HEX = (c: string): string => c.repeat(40);
const DIGEST = `sha256:${'d'.repeat(64)}`;
const pkgVersion = (path: string): string =>
  (JSON.parse(readFileSync(join(repoRoot, path, 'package.json'), 'utf8')) as { version: string })
    .version;
const BUILDKIT = /^BUILDKIT_IMAGE='([^']+)'$/m.exec(fileText('sh/pins.sh'))?.[1] ?? '';
const integrity = (v: string): string =>
  ['protocol', 'client', 'react']
    .map((p) => `mosherw-sync-system-${p}-${v}.tgz sha512-${p}${'x'.repeat(20)}`)
    .join('\n');
const readIf = (path: string): string => (existsSync(path) ? readFileSync(path, 'utf8') : '');

interface StubRun {
  root: string;
  home: string;
  tmp: string;
  log: string;
  stdin: string;
  envDump: string;
  env: (extra?: Record<string, string>) => NodeJS.ProcessEnv;
}

/** A temp root whose stubs log argv, stdin and their environment to files there. */
function stubRun(prefix: string): StubRun {
  const t = tempRoot(prefix);
  const log = join(t.root, 'argv.log');
  const stdin = join(t.root, 'stdin.log');
  const envDump = join(t.root, 'env.log');
  return {
    ...t,
    log,
    stdin,
    envDump,
    env: (extra = {}) =>
      cleanEnv(t.home, t.tmp, {
        STUB_LOG: posix(log),
        STUB_STDIN: posix(stdin),
        STUB_ENV_DUMP: posix(envDump),
        ...extra,
      }),
  };
}

/** A throwaway repo with one commit (and the tag `tag`); returns its HEAD. */
function throwawayRepo(dir: string, tag?: string): string {
  mkdirSync(dir, { recursive: true });
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', posix(dir), ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet');
  writeFileSync(join(dir, 'README.md'), 'throwaway\n');
  git('add', 'README.md');
  git(
    '-c',
    'user.name=release-sh test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--quiet',
    '-m',
    'throwaway',
  );
  if (tag !== undefined) git('tag', tag);
  return git('rev-parse', 'HEAD');
}

const envNames = (dump: string): string[] =>
  dump.split(/\r?\n/).map((line) => line.split('=')[0] ?? '');

describe('credential functions with stubs (B8, B10, C2, C4, L7)', { skip: !runBash }, () => {
  const V = pkgVersion('packages/protocol');

  /** step_4_publish in the harness, after the release folder and tarballs exist. */
  function publish(s: StubRun, input: string, extra: Record<string, string> = {}): Result {
    const rel = join(s.home, `sync-release-${V}`);
    mkdirSync(join(rel, 'out'), { recursive: true });
    writeFileSync(join(rel, 'out', 'INTEGRITY.txt'), `${integrity(V)}\n`);
    return harness(
      ['pins', 'common', 'phase-b'],
      `${STUBS_ON_PATH}
V=${V}; REL="$HOME/sync-release-$V"; IMG="$REL/image"; STATE_KIND=server
step_4_publish
echo STEP-DONE`,
      s.env({
        NPM_TOKEN: 'inherited-npm',
        T: 'inherited-t',
        STUB_INTEGRITY: integrity(V),
        STUB_V: V,
        ...extra,
      }),
      input,
    );
  }

  /** push_image reader in the harness, after R3's marker and clone exist; `before` runs first. */
  function pushReader(
    s: StubRun,
    input: string,
    extra: Record<string, string> = {},
    before = '',
  ): Result {
    const rel = join(s.home, 'sync-release-reader-1.0.0');
    const src = join(rel, 'image', 'src');
    const rm = existsSync(src)
      ? execFileSync('git', ['-C', posix(src), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
      : throwawayRepo(src);
    writeFileSync(join(rel, 'image', 'checked'), `${rm}\n`);
    return harness(
      ['pins', 'common', 'reader'],
      `${STUBS_ON_PATH}
RV=1.0.0; RM=${rm}; REL="$HOME/sync-release-reader-$RV"; IMG="$REL/image"; STATE_KIND=reader
${before}
push_image reader
echo STEP-DONE`,
      s.env({
        NPM_TOKEN: 'inherited-npm',
        T: 'inherited-t',
        STUB_BUILDKIT: BUILDKIT,
        STUB_DIGEST: DIGEST,
        ...extra,
      }),
      input,
    );
  }

  it('B8: step_4_publish hands the npm token to docker exec -i on stdin only, never in argv or env', () => {
    const s = stubRun('release-sh-b8a-');
    try {
      const r = publish(s, 'yes\ny\nnpm_faketoken123\n');
      assert.equal(r.status, 0, r.out);
      assert.ok(r.stdout.includes('STEP-DONE'), r.out);
      const argv = readIf(s.log);
      assert.ok(/docker exec -i sync-release-publish sh -c/.test(argv), argv);
      assert.ok(argv.includes('npm publish /release/mosherw-sync-system-protocol-'), argv);
      // L7: the stub got the token, on its stdin
      assert.ok(
        readIf(s.stdin).includes('//registry.npmjs.org/:_authToken=npm_faketoken123'),
        readIf(s.stdin),
      );
      const dump = readIf(s.envDump);
      assert.ok(dump.length > 0, 'the docker stub dumped its environment');
      // the function's own token name never reaches a child (release.sh unsets the other, L9)
      assert.ok(!envNames(dump).includes('NPM_TOKEN'), 'NPM_TOKEN in a child environment');
      for (const text of [argv, dump, r.out]) assert.ok(!text.includes('npm_faketoken123'));
      const state = readFileSync(join(s.home, `sync-release-${V}`, 'state'), 'utf8');
      assert.ok(state.includes('step4_token=requested'), state);
    } finally {
      rmSync(s.root, { recursive: true, force: true });
    }
  });

  it('B8: push_image reader gives both registry tokens to curl and docker login on stdin only', () => {
    const s = stubRun('release-sh-b8b-');
    try {
      const r = pushReader(s, 'y\nghp_fakeghcr123\ndckr_fakehub456\n');
      assert.equal(r.status, 0, r.out);
      assert.ok(r.stdout.includes('STEP-DONE'), r.out);
      const argv = readIf(s.log);
      assert.ok(argv.includes('curl -q -fsS -D - -H @- https://api.github.com/user'), argv);
      assert.ok(argv.includes('docker login ghcr.io -u mosherw --password-stdin'), argv);
      assert.ok(argv.includes('docker login docker.io -u moshewin --password-stdin'), argv);
      assert.equal(argv.split('\n').filter((l) => / --push( |$)/.test(l)).length, 1, argv);
      // L7: the stubs got the tokens, on their stdin
      const stdin = readIf(s.stdin);
      assert.ok(stdin.includes('Authorization: token ghp_fakeghcr123'), stdin);
      assert.ok(stdin.includes('dckr_fakehub456'), stdin);
      const dump = readIf(s.envDump);
      assert.ok(dump.length > 0);
      assert.ok(!envNames(dump).includes('T'), 'T in a child environment');
      for (const text of [argv, dump, r.out]) {
        assert.ok(!text.includes('ghp_fakeghcr123') && !text.includes('dckr_fakehub456'));
      }
      const state = readFileSync(join(s.home, 'sync-release-reader-1.0.0', 'state'), 'utf8');
      assert.ok(state.includes('r4_token=requested'), state);
      assert.ok(state.includes(`image_digest=${DIGEST}`), state);
    } finally {
      rmSync(s.root, { recursive: true, force: true });
    }
  });

  it('B8: push_image names the host Docker context, not the temporary config one, before each token (#201 S1)', () => {
    const s = stubRun('release-sh-b8s-');
    try {
      // read -p shows no prompt without a terminal: print the question instead
      const r = pushReader(
        s,
        'y\nghp_fakeghcr123\ndckr_fakehub456\n',
        { STUB_HOST_CONTEXT: 'desktop-linux' },
        `confirm() { printf 'CONFIRM: %s\\n' "$1"; local a; read -r a; [ "$a" = y ]; }`,
      );
      assert.equal(r.status, 0, r.out);
      assert.ok(
        r.out.includes('CONFIRM: Push ') &&
          r.out.includes('on the Docker context desktop-linux. Ask for the GHCR token'),
        r.out,
      );
      assert.ok(r.out.includes('Docker context: desktop-linux'), r.out);
      assert.ok(!/Docker context:? default/.test(r.out), r.out);
    } finally {
      rmSync(s.root, { recursive: true, force: true });
    }
  });

  it('B8: push_image refuses without the check marker or with another name, before any prompt (C8)', () => {
    const s = stubRun('release-sh-b8c-');
    try {
      const rel = join(s.home, 'sync-release-reader-1.0.0');
      throwawayRepo(join(rel, 'image', 'src'));
      const r = harness(
        ['pins', 'common', 'reader'],
        `${STUBS_ON_PATH}
RV=1.0.0; RM=${HEX('a')}; REL="$HOME/sync-release-reader-$RV"; IMG="$REL/image"; STATE_KIND=reader
push_image reader`,
        s.env(),
        'y\nghp_x\n',
      );
      assert.equal(r.status, 1, r.out);
      assert.ok(r.stderr.includes('the image check has not passed'), r.out);
      assert.ok(!readIf(s.log).includes('login'), readIf(s.log));
      const other = harness(['pins', 'common'], `${STUBS_ON_PATH}\npush_image other`, s.env());
      assert.equal(other.status, 1, other.out);
      assert.ok(other.stderr.includes('push_image needs server or reader'), other.out);
    } finally {
      rmSync(s.root, { recursive: true, force: true });
    }
  });

  it('B10: a token left at requested is revoked first; anything but yes keeps it requested (C4)', () => {
    const s = stubRun('release-sh-b10a-');
    try {
      const rel = join(s.home, `sync-release-${V}`);
      mkdirSync(rel);
      const state = `commit=${HEX('b')}\nkind=server\npr=7\nstep0=done\nstep4_token=requested\nversion=${V}\n`;
      const open = (input: string): Result => {
        writeFileSync(join(rel, 'state'), state);
        return harness(
          ['pins', 'common'],
          `V=${V}; REL="$HOME/sync-release-$V"; IMG="$REL/image"
state_open server "$V" ${HEX('b')} 7
echo OPENED`,
          s.env(),
          input,
        );
      };
      for (const answer of ['no\n', 'y\n', 'YES\n', '']) {
        const r = open(answer);
        assert.equal(r.status, 1, `${JSON.stringify(answer)}: ${r.out}`);
        assert.ok(r.stderr.includes('step4_token stays requested'), r.out);
        assert.ok(!r.stdout.includes('Found'), r.out);
        assert.ok(readFileSync(join(rel, 'state'), 'utf8').includes('step4_token=requested'));
      }
      const ok = open('yes\ny\n');
      assert.equal(ok.status, 0, ok.out);
      assert.ok(ok.stdout.indexOf('(step4_token)') < ok.stdout.indexOf('Found'), ok.out);
      assert.ok(ok.stdout.includes('OPENED'));
      assert.ok(readFileSync(join(rel, 'state'), 'utf8').includes('step4_token=revoked'));
    } finally {
      rmSync(s.root, { recursive: true, force: true });
    }
  });

  it('B10: a credential step that fails after the prompt prints the revoke reminder, never the value', () => {
    const s = stubRun('release-sh-b10b-');
    try {
      const npm = publish(s, 'yes\ny\nnpm_faketoken789\n', { STUB_FAIL: '^docker exec -i' });
      assert.equal(npm.status, 1, npm.out);
      assert.ok(npm.stderr.includes(`revoke sync-system-release-v${V} on npmjs.com now`), npm.out);
      assert.ok(!npm.out.includes('npm_faketoken789'));
      assert.ok(readIf(s.log).includes('docker rm -f sync-release-publish'), 'the trap cleaned up');
      // stopped before the prompt: no reminder
      const before = publish(s, 'yes\nn\n');
      assert.equal(before.status, 1, before.out);
      assert.ok(!before.stderr.includes('a token was entered'), before.out);
      rmSync(s.log, { force: true });
      const registry = pushReader(s, 'y\nghp_fakeghcr999\n', { STUB_FAIL: '^curl' });
      assert.equal(registry.status, 1, registry.out);
      assert.ok(registry.stderr.includes('revoke both registry tokens now'), registry.out);
      assert.ok(!registry.out.includes('ghp_fakeghcr999'));
      assert.ok(!readIf(s.log).includes('docker login'), readIf(s.log));
    } finally {
      rmSync(s.root, { recursive: true, force: true });
    }
  });
});

describe(
  'failing commands stop the step through the dispatcher (B7, C1, M4)',
  { skip: !runBash },
  () => {
    it('B7a: docker start failing in R2 stops the reader run before R3; also when wrapped in if', () => {
      const s = stubRun('release-sh-b7a-');
      try {
        const repo = join(s.root, 'repo');
        const rm = throwawayRepo(repo, 'reader-v1.0.0');
        const rel = join(s.home, 'sync-release-reader-1.0.0');
        mkdirSync(rel);
        writeFileSync(
          join(rel, 'state'),
          `commit=${rm}\nkind=reader\nr0=done\nr1=done\nversion=1.0.0\n`,
        );
        const env = s.env({ STUB_FAIL: '^docker start' });
        const setup = `${STUBS_ON_PATH}
RV=1.0.0; RM=${rm}; REL="$HOME/sync-release-reader-$RV"; IMG="$REL/image"; STATE_KIND=reader
state_load`;
        const r = harness(['pins', 'common', 'reader'], `${setup}\nreader_steps`, env, '', repo);
        assert.equal(r.status, 1, r.out);
        assert.ok(r.stderr.includes('the build container failed (MODE=check)'), r.out);
        assert.ok(!readFileSync(join(rel, 'state'), 'utf8').includes('r2=done'));
        const argv = readIf(s.log);
        assert.ok(argv.includes('docker start -a sync-release-build'), argv);
        assert.ok(!argv.includes('buildx') && !argv.includes('--push'), argv);
        // the explicit guard, not errexit, stops build_container (M4)
        rmSync(s.log, { force: true });
        const wrapped = harness(
          ['pins', 'common', 'reader'],
          `${setup}\nMODE=check; REF=reader-v1.0.0; M="$RM"\nif build_container; then echo RETURNED-0; fi\necho AFTER-WRAPPER`,
          env,
          '',
          repo,
        );
        assert.ok(wrapped.stdout.includes('AFTER-WRAPPER'), wrapped.out);
        assert.ok(!wrapped.stdout.includes('RETURNED-0'), wrapped.out);
        assert.ok(!wrapped.stdout.includes('nothing to keep'), wrapped.out);
        assert.ok(readIf(s.log).includes('docker start -a sync-release-build'), readIf(s.log));
      } finally {
        rmSync(s.root, { recursive: true, force: true });
      }
    });

    it('B7b: git merge-base failing in step 1 records nothing and never tags or pushes', () => {
      const s = stubRun('release-sh-b7b-');
      try {
        const repo = join(s.root, 'repo');
        const m = throwawayRepo(repo);
        const V = pkgVersion('packages/protocol');
        const rel = join(s.home, `sync-release-${V}`);
        mkdirSync(rel);
        writeFileSync(
          join(rel, 'state'),
          `commit=${m}\nkind=server\npr=7\nstep0=done\nversion=${V}\n`,
        );
        const env = s.env({ STUB_FAIL: '^git merge-base', STUB_M: m });
        const setup = `${STUBS_ON_PATH}
V=${V}; PR=7; M=${m}; REL="$HOME/sync-release-$V"; IMG="$REL/image"; STATE_KIND=server
state_load`;
        const r = harness(
          ['pins', 'common', 'phase-b'],
          `${setup}\nphase_b_steps`,
          env,
          'y\n',
          repo,
        );
        assert.equal(r.status, 1, r.out);
        assert.ok(r.stderr.includes('M is not on origin/main'), r.out);
        assert.ok(!readFileSync(join(rel, 'state'), 'utf8').includes('step1=done'));
        const argv = readIf(s.log);
        assert.ok(argv.includes('git merge-base --is-ancestor'), argv);
        assert.ok(!/git (tag|push|show)\b/.test(argv), argv);
        rmSync(s.log, { force: true });
        const wrapped = harness(
          ['pins', 'common', 'phase-b'],
          `${setup}\nif step_1_tag; then echo RETURNED-0; fi\necho AFTER-WRAPPER`,
          env,
          'y\n',
          repo,
        );
        assert.ok(wrapped.stdout.includes('AFTER-WRAPPER'), wrapped.out);
        assert.ok(!wrapped.stdout.includes('RETURNED-0'), wrapped.out);
        assert.ok(readIf(s.log).includes('git merge-base --is-ancestor'), readIf(s.log));
        assert.ok(!/git (tag|push|show)\b/.test(readIf(s.log)), readIf(s.log));
      } finally {
        rmSync(s.root, { recursive: true, force: true });
      }
    });

    it('B7c: git bundle create and docker cp failures stop build_container, also when wrapped in if', () => {
      const s = stubRun('release-sh-b7c-');
      try {
        const repo = join(s.root, 'repo');
        const rm = throwawayRepo(repo, 'reader-v1.0.0');
        mkdirSync(join(s.home, 'sync-release-reader-1.0.0'));
        const setup = `${STUBS_ON_PATH}
RV=1.0.0; RM=${rm}; M=${rm}; MODE=check; REF=reader-v1.0.0
REL="$HOME/sync-release-reader-$RV"; IMG="$REL/image"`;
        const cases: [string, string, string][] = [
          ['^git bundle create', 'git bundle create failed', 'docker network create'],
          ['^docker cp .*release\\.bundle', 'docker cp of the bundle failed', 'docker start'],
        ];
        for (const [fail, message, never] of cases) {
          for (const call of [
            'build_container\necho NOT-REACHED',
            'if build_container; then echo RETURNED-0; fi',
          ]) {
            rmSync(s.log, { force: true });
            const r = harness(
              ['pins', 'common'],
              `${setup}\n${call}`,
              s.env({ STUB_FAIL: fail }),
              '',
              repo,
            );
            assert.ok(r.stderr.includes(message), `${fail}: ${r.out}`);
            assert.ok(!r.stdout.includes('NOT-REACHED') && !r.stdout.includes('RETURNED-0'), r.out);
            assert.ok(!readIf(s.log).includes(never), `${fail}: ${readIf(s.log)}`);
          }
        }
      } finally {
        rmSync(s.root, { recursive: true, force: true });
      }
    });
  },
);

describe('the dry runs with stubs (B6, C5, ADR 0036)', { skip: !runBash }, () => {
  const V = pkgVersion('packages/protocol');
  const RV = pkgVersion('apps/reader');

  /** release.sh in a throwaway clone with the stubs first on PATH; stdin is not a terminal. */
  function dryRun(
    s: StubRun,
    clone: string,
    args: string[],
    extra: Record<string, string>,
  ): Result {
    const result = spawnSync(
      'bash',
      ['-c', `${STUBS_ON_PATH}\nexec bash scripts/release/release.sh "$@"`, 'release-sh', ...args],
      { cwd: clone, env: s.env(extra), input: '', encoding: 'utf8' },
    );
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      out: `${result.stdout}${result.stderr}`,
    };
  }

  it('B6: phase-b, reader and phase-a dry runs pass, skip every change and leave live folders alone', () => {
    const s = stubRun('release-sh-b6-');
    try {
      const clone = join(s.root, 'clone');
      cloneWithScripts(clone, true, {
        'apps/reader/tools/smoke/mounted-resources.sh':
          '#!/usr/bin/env bash\necho "SMOKE-STUB-PASS IMAGE=${IMAGE:-} PATHCONV=${MSYS_NO_PATHCONV-unset}"\n',
      });
      const head = execFileSync('git', ['-C', posix(clone), 'rev-parse', 'HEAD'], {
        encoding: 'utf8',
      }).trim();
      // live folders with a state file: never touched, never offered for resume (C5)
      const liveState = `commit=${HEX('c')}\nkind=server\npr=7\nstep0=done\nversion=${V}\n`;
      const readerState = `commit=${HEX('c')}\nkind=reader\nr0=done\nversion=${RV}\n`;
      mkdirSync(join(s.home, `sync-release-${V}`));
      mkdirSync(join(s.home, `sync-release-reader-${RV}`));
      writeFileSync(join(s.home, `sync-release-${V}`, 'state'), liveState);
      writeFileSync(join(s.home, `sync-release-reader-${RV}`, 'state'), readerState);
      const stubs = {
        STUB_INTEGRITY: integrity(V),
        STUB_V: V,
        STUB_RV: RV,
        STUB_REVISION: head,
        STUB_DIGEST: DIGEST,
        STUB_BUILDKIT: BUILDKIT,
      };

      const b = dryRun(s, clone, ['phase-b', '--dry-run'], stubs);
      assert.equal(b.status, 0, b.out);
      for (const step of [
        'step 0',
        'step 1',
        'step 3',
        'step 4',
        'step 5',
        'step 6',
        'step 7',
        'step 8',
      ]) {
        assert.ok(b.stdout.includes(`[dry run] skipped: ${step}`), `${step}: ${b.out}`);
      }
      assert.ok(
        b.stdout.includes(
          '[dry run] auto-answered: Are these the three lines you kept from step 2? -> yes',
        ),
        b.out,
      );
      assert.ok(b.stdout.includes('Phase B dry run passed.'), b.out);

      const r = dryRun(s, clone, ['reader', '--dry-run'], stubs);
      assert.equal(r.status, 0, r.out);
      for (const step of ['R0', 'R1', 'R4', 'R5', 'R6']) {
        assert.ok(r.stdout.includes(`[dry run] skipped: ${step}`), `${step}: ${r.out}`);
      }
      // the smoke runs against R3's image, with Git Bash's path conversion (#201 Q2)
      assert.ok(
        r.stdout.includes(`SMOKE-STUB-PASS IMAGE=sync-reader-check:${RV} PATHCONV=unset`),
        r.out,
      );
      assert.ok(r.stdout.includes('Reader dry run passed.'), r.out);

      const a = dryRun(s, clone, ['phase-a', '--dry-run'], { ...stubs, STUB_GH_AUTH: '0' });
      assert.equal(a.status, 0, a.out);
      assert.ok(a.stdout.includes('[dry run] skipped: pnpm changeset version'), a.out);
      assert.ok(a.stdout.includes('Phase A dry run done.'), a.out);

      for (const result of [b, r, a]) {
        assert.ok(!result.out.includes('paste the token now'), result.out);
        assert.ok(!/Found .*state|Resume at the next step/.test(result.out), result.out);
      }
      const argv = readIf(s.log);
      for (const bad of [/\bpush\b/, /\blogin\b/, /\btag -a\b/, /npm publish/, /release create/]) {
        assert.ok(!bad.test(argv), `${bad.source} in the argv log:\n${argv}`);
      }
      assert.equal(readIf(s.stdin), '', 'no token hand-off ran');
      // every mktemp folder is gone; the live state files are byte-for-byte the same
      assert.deepEqual(readdirSync(s.tmp), []);
      assert.equal(readFileSync(join(s.home, `sync-release-${V}`, 'state'), 'utf8'), liveState);
      assert.equal(
        readFileSync(join(s.home, `sync-release-reader-${RV}`, 'state'), 'utf8'),
        readerState,
      );
      assert.deepEqual(readdirSync(join(s.home, `sync-release-${V}`)), ['state']);
      assert.deepEqual(readdirSync(join(s.home, `sync-release-reader-${RV}`)), ['state']);
    } finally {
      rmSync(s.root, { recursive: true, force: true });
    }
  });

  it('B6: the phase-a dry run runs the host pnpm without MSYS_NO_PATHCONV (#201 Q1)', () => {
    const s = stubRun('release-sh-b6p-');
    try {
      const clone = join(s.root, 'clone');
      cloneWithScripts(clone, true);
      // an installed changesets CLI, so phase-a takes the pnpm branch
      mkdirSync(join(clone, 'node_modules', '.bin'), { recursive: true });
      writeFileSync(join(clone, 'node_modules', '.bin', 'changeset'), '#!/usr/bin/env bash\n', {
        mode: 0o755,
      });
      // a pnpm that fails like the real one does in Git Bash when the variable is set
      const pnpmBin = join(s.root, 'pnpm-bin');
      mkdirSync(pnpmBin);
      writeFileSync(
        join(pnpmBin, 'pnpm'),
        [
          '#!/usr/bin/env bash',
          'if [ -n "${MSYS_NO_PATHCONV+set}" ]; then echo "PNPM-SAW-MSYS_NO_PATHCONV" >&2; exit 1; fi',
          'echo "PNPM-STUB $*"',
        ].join('\n') + '\n',
        { mode: 0o755 },
      );
      const a = dryRun(s, clone, ['phase-a', '--dry-run'], {
        PATH: `${posix(pnpmBin)}:${process.env.PATH ?? ''}`,
        STUB_GH_AUTH: '0',
      });
      assert.equal(a.status, 0, a.out);
      assert.ok(a.stdout.includes('PNPM-STUB changeset status'), a.out);
      assert.ok(!a.out.includes('PNPM-SAW-MSYS_NO_PATHCONV'), a.out);
      assert.ok(a.stdout.includes('Phase A dry run done.'), a.out);
    } finally {
      rmSync(s.root, { recursive: true, force: true });
    }
  });

  it('B6: confirm reached in a dry run stops the run (C5)', () => {
    const s = stubRun('release-sh-b6c-');
    try {
      const r = harness(
        ['pins', 'common'],
        "confirm 'Change something?'\necho NOT-REACHED",
        s.env({ HARNESS_DRY_RUN: '1' }),
        'y\n',
      );
      assert.equal(r.status, 1, r.out);
      assert.ok(r.stderr.includes('confirm reached in a dry run'), r.out);
      assert.ok(!r.stdout.includes('NOT-REACHED'));
    } finally {
      rmSync(s.root, { recursive: true, force: true });
    }
  });

  it('B3: --accept-unfixed must name a blocker in READER_BLOCKERS (exit 2, C6)', () => {
    const s = stubRun('release-sh-b3m-');
    try {
      const r = run(['reader', '--version', RV, '--accept-unfixed', '99', '--dry-run'], s.env());
      assert.equal(r.status, 2, r.out);
      assert.deepEqual(readdirSync(s.home), []);
      assert.deepEqual(readdirSync(s.tmp), []);
    } finally {
      rmSync(s.root, { recursive: true, force: true });
    }
  });
});

// --- D1: the real dry runs on Docker (opt-in, Gate 2 Q1) ----------------------

const dockerDryRun = process.env.RELEASE_DRY_RUN_DOCKER === '1';

describe(
  'the dry runs on Docker (D1, opt-in: RELEASE_DRY_RUN_DOCKER=1)',
  {
    skip: !dockerDryRun || !runBash,
  },
  () => {
    it('D1: reader --dry-run passes and phase-b --dry-run passes or stops at #92 on a throwaway clone of HEAD', (t) => {
      const info = spawnSync('docker', ['info'], { encoding: 'utf8' });
      if (info.status !== 0) {
        t.skip('docker info failed: no Docker here');
        return;
      }
      const s = stubRun('release-sh-d1-');
      try {
        const clone = join(s.root, 'clone');
        cloneWithScripts(clone, true);
        const env = cleanEnv(s.home, s.tmp);
        if (process.env.DOCKER_CONFIG !== undefined) env.DOCKER_CONFIG = process.env.DOCKER_CONFIG;
        // Docker Desktop on Windows finds its CLI plugins (buildx) under these folders;
        // without them `docker buildx build` stops at "unknown flag: --platform"
        for (const key of ['ProgramFiles', 'ProgramData']) {
          const value = process.env[key];
          if (value !== undefined) env[key] = value;
        }
        // the clone is under the system temp folder, and Docker Desktop on Windows can hang
        // on a bind mount from there (mounted-resources.sh): the smoke's folder goes to this
        // checkout's git-ignored .work instead, as in a real run
        env.SMOKE_TMP = posix(join(repoRoot, 'apps', 'reader', 'tools', 'smoke', '.work'));
        for (const args of [
          ['reader', '--dry-run'],
          ['phase-b', '--dry-run'],
        ]) {
          const result = spawnSync('bash', ['scripts/release/release.sh', ...args], {
            cwd: clone,
            env,
            input: '',
            encoding: 'utf8',
          });
          const out = `${result.stdout}${result.stderr}`;
          // HEAD's version is already on npm on every branch except a release PR
          // between Phase A and publish, so phase-b's dry run stops at the #92
          // check, which comes after install, audit, lint, typecheck, test, build
          // and smoke (#201 Q3b). Any other result fails.
          const stoppedAt92 =
            args[0] === 'phase-b' &&
            result.status === 1 &&
            out.includes('the published tarball differs from this checkout') &&
            out.includes('the build container failed (MODE=dry-run)');
          assert.ok(result.status === 0 || stoppedAt92, `${args.join(' ')}:\n${out}`);
        }
        assert.deepEqual(readdirSync(s.tmp), []);
      } finally {
        rmSync(s.root, { recursive: true, force: true });
      }
    });
  },
);
