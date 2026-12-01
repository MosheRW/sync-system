import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PAUSE_MARKER,
  actionPinDirectoryViolations,
  actionPinViolations,
  workflowDirectoryViolations,
  workflowFiles,
  workflowPolicyViolations,
} from './helpers/workflow-policy.js';

// The ci.yml policy of ADR 0026 (#56): every bypass form of L1 (triggers)
// and L2 (token scopes), and the fixtures of security.md C8. The secrets
// context fixtures (C9) are from #134 and its security.md R1-R4. The
// directory fixtures are from #141 and its security.md R1-R7, in a temp dir
// only (R6), never under the repo's .github/workflows.

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const real = readFileSync(join(repoRoot, '.github/workflows/ci.yml'), 'utf8');

/** One backslash, built so the source never depends on escape handling (M2). */
const BS = String.fromCharCode(92);

const JOBS = `jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - run: echo ok
`;

/** Passing baseline, paused state (ADR 0018). */
const PAUSED = `name: CI

${PAUSE_MARKER} resume by uncommenting both triggers
# and deleting this comment.
on:
  workflow_dispatch:
  # push:
  # pull_request:

permissions:
  contents: read

${JOBS}`;

/** Passing baseline, active state (ADR 0018). */
const ACTIVE = `name: CI

on:
  push:
  pull_request:
  workflow_dispatch:

permissions:
  contents: read

${JOBS}`;

/** The only step of JOBS, replaced by the step fixtures. */
const STEP = '      - run: echo ok\n';

/** `base` with exactly one change; throws if `from` isn't in it. */
function variant(base: string, from: string, to: string): string {
  if (!base.includes(from)) throw new Error(`fixture: '${from}' not found`);
  return base.replace(from, to);
}

/** `base` with its only step replaced by `      - <line>`. */
function step(base: string, line: string): string {
  return variant(base, STEP, `      - ${line}\n`);
}

/** `base` with `env: X: <value>` added to its only step. */
function stepEnv(base: string, value: string): string {
  return variant(base, STEP, `${STEP}        env:\n          X: ${value}\n`);
}

/** The real file with CI resumed: marker comment gone, both triggers back. */
function toActive(workflow: string): string {
  const lines = workflow.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(PAUSE_MARKER));
  if (start === -1) return workflow;
  let end = start + 1;
  while (lines[end]?.startsWith('# ')) end += 1;
  lines.splice(start, end - start);
  return lines
    .map((line) => (/^ {2}# (push|pull_request):$/.test(line) ? line.replace('# ', '') : line))
    .join('\n');
}

describe('ci.yml policy: passing workflows', () => {
  it('passes the committed ci.yml', () => {
    expect(workflowPolicyViolations(real)).toEqual([]);
  });

  it('passes the committed ci.yml with CI resumed, and resuming twice changes nothing', () => {
    const active = toActive(real);
    expect(active).not.toContain(PAUSE_MARKER);
    expect(workflowPolicyViolations(active)).toEqual([]);
    expect(toActive(active)).toBe(active);
  });

  it.each([
    ['paused baseline', PAUSED],
    ['active baseline', ACTIVE],
    ['active without workflow_dispatch', variant(ACTIVE, '  workflow_dispatch:\n', '')],
    [
      'active, list form',
      variant(
        ACTIVE,
        'on:\n  push:\n  pull_request:\n  workflow_dispatch:\n',
        'on: [push, pull_request]\n',
      ),
    ],
    [
      'flow-style permissions',
      variant(PAUSED, 'permissions:\n  contents: read', 'permissions: {contents: read}'),
    ],
    ['CRLF line endings, paused (A3)', PAUSED.replace(/\n/g, '\r\n')],
    ['CRLF line endings, active (A3)', ACTIVE.replace(/\n/g, '\r\n')],
    ['paused, secrets path outside an expression', step(PAUSED, 'run: cat /run/secrets/x')],
    ['active, secrets path outside an expression', step(ACTIVE, 'run: cat /run/secrets/x')],
    ['github.ref expression', step(PAUSED, 'run: echo ${{ github.ref }}')],
    ['env.my_secrets_dir expression', step(PAUSED, 'run: ls ${{ env.my_secrets_dir }}')],
    [
      'steps.secrets-check expression',
      step(PAUSED, 'run: echo ${{ steps.secrets-check.outputs.x }}'),
    ],
    [
      'if without the secrets context',
      variant(PAUSED, STEP, "      - if: github.ref == 'refs/heads/main'\n        run: echo ok\n"),
    ],
  ])('passes the %s', (_name, workflow) => {
    expect(workflowPolicyViolations(workflow)).toEqual([]);
  });
});

/** [case, fixture, a word one of the messages must contain] */
type Bypass = [string, string, string];

const triggerBypasses: Bypass[] = [
  [
    'double-quoted trigger key',
    variant(ACTIVE, '  push:\n', '  push:\n  "workflow_run":\n'),
    'workflow_run',
  ],
  [
    'single-quoted trigger key',
    variant(ACTIVE, '  push:\n', "  push:\n  'workflow_run':\n"),
    'workflow_run',
  ],
  [
    'space before the colon',
    variant(ACTIVE, '  push:\n', '  push:\n  workflow_run :\n'),
    'workflow_run',
  ],
  [
    'trigger after a column-0 comment',
    variant(ACTIVE, '  workflow_dispatch:\n', '  workflow_dispatch:\n# note\n  workflow_run:\n'),
    'workflow_run',
  ],
  [
    'flow sequence',
    variant(
      ACTIVE,
      'on:\n  push:\n  pull_request:\n  workflow_dispatch:\n',
      'on: [push, pull_request, workflow_run]\n',
    ),
    'workflow_run',
  ],
  [
    'flow mapping',
    variant(
      ACTIVE,
      'on:\n  push:\n  pull_request:\n  workflow_dispatch:\n',
      'on: {push: , pull_request: , workflow_run: }\n',
    ),
    'workflow_run',
  ],
  [
    'escaped trigger key',
    variant(ACTIVE, '  push:\n', `  push:\n  "workflow${BS}x5frun":\n`),
    'workflow_run',
  ],
  [
    'duplicate on (on: plus "on":)',
    variant(ACTIVE, 'permissions:', '"on":\n  workflow_run:\n\npermissions:'),
    'DUPLICATE_KEY',
  ],
  [
    'pull_request_target, block form',
    variant(ACTIVE, '  push:\n', '  push:\n  pull_request_target:\n'),
    'pull_request_target',
  ],
  [
    'pull_request_target, string form',
    variant(
      ACTIVE,
      'on:\n  push:\n  pull_request:\n  workflow_dispatch:\n',
      'on: pull_request_target\n',
    ),
    'pull_request_target',
  ],
  [
    'pull_request_target, list form',
    variant(
      ACTIVE,
      'on:\n  push:\n  pull_request:\n  workflow_dispatch:\n',
      'on: [push, pull_request_target]\n',
    ),
    'pull_request_target',
  ],
  [
    'one-space trigger indentation',
    variant(
      ACTIVE,
      'on:\n  push:\n  pull_request:\n  workflow_dispatch:\n',
      'on:\n push:\n pull_request:\n workflow_run:\n',
    ),
    'workflow_run',
  ],
  [
    'four-space trigger indentation',
    variant(
      ACTIVE,
      'on:\n  push:\n  pull_request:\n  workflow_dispatch:\n',
      'on:\n    push:\n    pull_request:\n    workflow_run:\n',
    ),
    'workflow_run',
  ],
  [
    'non-string trigger in a list',
    variant(
      ACTIVE,
      'on:\n  push:\n  pull_request:\n  workflow_dispatch:\n',
      'on: [push, pull_request, 1]\n',
    ),
    'on:',
  ],
  ['YAML 1.1 on, written as true:', variant(ACTIVE, 'on:\n', 'true:\n'), 'key'],
  ['complex key', variant(ACTIVE, 'permissions:', '? [workflow_run]\n: x\n\npermissions:'), 'key'],
  ['top-level key in another case (On:)', variant(ACTIVE, 'on:\n', 'On:\n'), 'On'],
  [
    'missing on',
    variant(ACTIVE, 'on:\n  push:\n  pull_request:\n  workflow_dispatch:\n', ''),
    'on:',
  ],
  [
    'empty on',
    variant(ACTIVE, 'on:\n  push:\n  pull_request:\n  workflow_dispatch:\n', 'on:\n'),
    'on:',
  ],
];

const permissionBypasses: Bypass[] = [
  [
    'extra top-level scope',
    variant(PAUSED, '  contents: read\n', '  contents: read\n  actions: write\n'),
    'permissions',
  ],
  ['contents: write', variant(PAUSED, '  contents: read\n', '  contents: write\n'), 'permissions'],
  [
    'write-all',
    variant(PAUSED, 'permissions:\n  contents: read\n', 'permissions: write-all\n'),
    'permissions',
  ],
  [
    'read-all',
    variant(PAUSED, 'permissions:\n  contents: read\n', 'permissions: read-all\n'),
    'permissions',
  ],
  ['missing permissions', variant(PAUSED, 'permissions:\n  contents: read\n', ''), 'permissions'],
  [
    'null-valued extra scope',
    variant(PAUSED, '  contents: read\n', '  contents: read\n  actions:\n'),
    'permissions',
  ],
  [
    'extra scope after a column-0 comment',
    variant(PAUSED, '  contents: read\n', '  contents: read\n# x\n  actions: write\n'),
    'permissions',
  ],
  [
    'flow mapping with an extra scope',
    variant(
      PAUSED,
      'permissions:\n  contents: read\n',
      'permissions: {contents: read, actions: write}\n',
    ),
    'permissions',
  ],
  [
    'duplicate permissions',
    variant(
      PAUSED,
      'permissions:\n  contents: read\n',
      'permissions:\n  contents: read\npermissions: write-all\n',
    ),
    'DUPLICATE_KEY',
  ],
  [
    'job-level permissions block',
    variant(PAUSED, '    runs-on:', '    permissions:\n      contents: write\n    runs-on:'),
    'permissions',
  ],
  [
    'job-level permissions: {}',
    variant(PAUSED, '    runs-on:', '    permissions: {}\n    runs-on:'),
    'permissions',
  ],
  [
    'escaped job-level permissions key',
    variant(PAUSED, '    runs-on:', `    "permi${BS}x73sions": write-all\n    runs-on:`),
    'permissions',
  ],
  [
    'reusable-workflow job (uses)',
    variant(
      PAUSED,
      '    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n',
      '    uses: octo/repo/.github/workflows/x.yml@0123456789abcdef0123456789abcdef01234567\n',
    ),
    'uses',
  ],
  [
    'job with secrets: inherit',
    variant(PAUSED, '    runs-on:', '    secrets: inherit\n    runs-on:'),
    'secrets',
  ],
  ['job that is not a mapping', variant(PAUSED, JOBS, 'jobs:\n  check: hello\n'), 'jobs'],
  ['empty jobs', variant(PAUSED, JOBS, 'jobs: {}\n'), 'jobs'],
  ['missing jobs', variant(PAUSED, JOBS, ''), 'jobs'],
];

const ambiguityBypasses: Bypass[] = [
  ['anchor and alias', variant(PAUSED, 'name: CI', 'name: &n CI\nrun-name: *n'), 'anchor'],
  ['alias', variant(PAUSED, 'name: CI', 'name: &n CI\nrun-name: *n'), 'alias'],
  [
    'anchor on a sequence item',
    variant(PAUSED, '      - run: echo ok', '      - &step\n        run: echo ok'),
    'anchor',
  ],
  [
    'merge key',
    variant(
      PAUSED,
      'permissions:\n  contents: read\n',
      'permissions:\n  <<: {actions: write}\n  contents: read\n',
    ),
    'merge key',
  ],
  ['explicit tag on a value', variant(PAUSED, 'name: CI', 'name: !!str CI'), 'tag'],
  [
    'tag on a mapping',
    variant(PAUSED, 'permissions:\n  contents: read\n', 'permissions: !!map {contents: read}\n'),
    'tag',
  ],
  ['tag on a key', variant(PAUSED, 'name: CI', '!!str name: CI'), 'tag'],
  ['local tag', variant(PAUSED, 'name: CI', 'name: !foo CI'), 'tag'],
  ['second document', `${PAUSED}---\nname: other\n`, 'document'],
  ['top level that is not a mapping', '- name: CI\n', 'top level'],
  ['empty file', '', 'document'],
  ['comments only', '# nothing here\n', 'document'],
  ['%YAML 1.1 directive', `%YAML 1.1\n---\n${ACTIVE}`, 'directive'],
  [
    '%YAML 1.1 with a merge into the top level',
    `%YAML 1.1\n---\n<<: {permissions: write-all}\n${variant(ACTIVE, 'permissions:\n  contents: read\n', '')}`,
    'directive',
  ],
  ['%TAG directive', `%TAG !! tag:example.com,2000:\n---\n${ACTIVE}`, 'directive'],
];

const stateBypasses: Bypass[] = [
  ['marker present with push active', variant(PAUSED, '  # push:\n', '  push:\n'), 'paused'],
  ['marker present without the # push: comment', variant(PAUSED, '  # push:\n', ''), 'paused'],
  [
    'marker absent with only workflow_dispatch',
    variant(ACTIVE, '  push:\n  pull_request:\n', ''),
    'active',
  ],
];

/** C9 (#134): every form of the secrets context in an expression. */
const secretsBypasses: Bypass[] = [
  ['bracket form, single quotes', stepEnv(ACTIVE, "${{ secrets['TOKEN'] }}"), 'secrets'],
  ['bracket form, double quotes', stepEnv(ACTIVE, '${{ secrets["TOKEN"] }}'), 'secrets'],
  ['bracket form with spaces', stepEnv(PAUSED, '${{ secrets [ "TOKEN" ] }}'), 'secrets'],
  ['whole context, toJSON', step(ACTIVE, "run: echo '${{ toJSON(secrets) }}'"), 'secrets'],
  [
    'fromJSON(toJSON(secrets))',
    step(ACTIVE, 'run: echo ${{ fromJSON(toJSON(secrets)).TOKEN }}'),
    'secrets',
  ],
  ['format argument', step(PAUSED, "run: echo ${{ format('{0}', secrets) }}"), 'secrets'],
  ['upper case', step(ACTIVE, 'run: echo ${{ SECRETS.TOKEN }}'), 'secrets'],
  ['title case', step(ACTIVE, 'run: echo ${{ Secrets.TOKEN }}'), 'secrets'],
  ['dot form', step(ACTIVE, 'run: echo ${{ secrets.TOKEN }}'), 'secrets'],
  [
    'escaped secrets in a double-quoted scalar',
    step(ACTIVE, `run: "echo \${{ ${BS}x73ecrets.TOKEN }}"`),
    'secrets',
  ],
  [
    'escaped long s (U+017F) in a double-quoted scalar (R3)',
    step(ACTIVE, `run: "echo \${{ ${BS}u017Fecrets.X }}"`),
    'secrets',
  ],
  [
    'literal block, reference on its second line',
    step(ACTIVE, 'run: |\n          echo ok\n          echo ${{ secrets.X }}'),
    'secrets',
  ],
  [
    'expression in a key',
    variant(ACTIVE, STEP, `${STEP}        env:\n          "\${{ secrets.X }}": y\n`),
    'secrets',
  ],
  [
    'step-level if without ${{ }}',
    variant(ACTIVE, STEP, "      - if: secrets.TOKEN != ''\n        run: echo ok\n"),
    'secrets',
  ],
  [
    'job-level if without ${{ }} (R2)',
    variant(ACTIVE, '    runs-on:', "    if: secrets.X != ''\n    runs-on:"),
    'secrets',
  ],
  [
    'if key in another case (R2)',
    variant(ACTIVE, STEP, "      - If: secrets.TOKEN != ''\n        run: echo ok\n"),
    'secrets',
  ],
  [
    'if with ${{ }}',
    variant(ACTIVE, STEP, "      - if: ${{ toJSON(secrets) != '{}' }}\n        run: echo ok\n"),
    'secrets',
  ],
  [
    'if that is a collection (R2)',
    variant(ACTIVE, '    runs-on:', '    if: [x]\n    runs-on:'),
    'if',
  ],
  [
    'early }} in a string literal',
    step(ACTIVE, "run: echo ${{ format('}}', secrets) }}"),
    'secrets',
  ],
  [
    'secrets between an early }} and a quoted ${{ (R1)',
    step(ACTIVE, "run: echo ${{ contains('}}', 'x') || toJSON(secrets) || '${{' }}"),
    'secrets',
  ],
  [
    'quoted ${{ before secrets (R1)',
    step(ACTIVE, "run: echo ${{ format('${{', secrets) }}"),
    'secrets',
  ],
  [
    'second expression in a scalar (R1)',
    step(ACTIVE, 'run: echo ${{ github.ref }} ${{ toJSON(secrets) }}'),
    'secrets',
  ],
  ['unterminated, with secrets', step(ACTIVE, 'run: echo ${{ secrets.X'), 'secrets'],
  ['unterminated, without secrets', step(ACTIVE, 'run: echo ${{ github.ref'), 'expression'],
];

describe('ci.yml policy: every bypass is a violation', () => {
  it('builds the escaped-key fixtures with a real backslash (M2)', () => {
    expect(BS.charCodeAt(0)).toBe(92);
    const escaped = [...triggerBypasses, ...permissionBypasses].filter(([name]) =>
      name.startsWith('escaped'),
    );
    expect(escaped).toHaveLength(2);
    for (const [, fixture] of escaped) expect(fixture).toContain(BS);
    const escapedSecrets = secretsBypasses.filter(([name]) => name.startsWith('escaped'));
    expect(escapedSecrets).toHaveLength(2);
    for (const [, fixture] of escapedSecrets) expect(fixture).toContain(BS);
  });

  it.each([
    ...triggerBypasses.map(([n, f, w]): Bypass => [`L1 ${n}`, f, w]),
    ...permissionBypasses.map(([n, f, w]): Bypass => [`L2 ${n}`, f, w]),
    ...ambiguityBypasses.map(([n, f, w]): Bypass => [`ambiguity ${n}`, f, w]),
    ...stateBypasses.map(([n, f, w]): Bypass => [`ADR 0018 ${n}`, f, w]),
    ...secretsBypasses.map(([n, f, w]): Bypass => [`C9 ${n}`, f, w]),
  ])('%s', (_name, fixture, word) => {
    const violations = workflowPolicyViolations(fixture);
    expect(violations.length, 'at least one violation').toBeGreaterThan(0);
    expect(
      violations.some((message) => message.toLowerCase().includes(word.toLowerCase())),
      `a message names '${word}': ${JSON.stringify(violations)}`,
    ).toBe(true);
  });
});

describe('ci.yml policy: the secrets scan stays linear (R4)', () => {
  it.each([
    ['repeated ${{ with secrets-like words', `run: echo ${'${{ secretz '.repeat(10_000)}`],
    ['repeated ${{ and no }}', `run: echo ${'${{ '.repeat(25_000)}`],
  ])(
    'scans %s quickly',
    (_name, line) => {
      const fixture = step(ACTIVE, line);
      expect(fixture.length).toBeGreaterThan(100_000);
      const violations = workflowPolicyViolations(fixture);
      expect(violations.some((message) => message.startsWith('expression:'))).toBe(true);
      expect(violations.some((message) => message.startsWith('secrets:'))).toBe(false);
    },
    5_000,
  );
});

describe('workflow policy: every file in the workflows directory (#141)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'workflow-policy-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function write(name: string, content: string): void {
    writeFileSync(join(dir, name), content);
  }

  const TARGET = variant(
    ACTIVE,
    '  workflow_dispatch:\n',
    '  workflow_dispatch:\n  pull_request_target:\n',
  );
  const WRITE_TOKEN = variant(ACTIVE, 'contents: read', 'contents: write');

  it('passes compliant .yml and .yaml files (AC1, AC4)', () => {
    write('ci.yml', ACTIVE);
    write('extra.yaml', PAUSED);
    expect(workflowFiles(dir)).toEqual(['ci.yml', 'extra.yaml']);
    expect(workflowDirectoryViolations(dir)).toEqual([]);
  });

  it('names the extra file that uses pull_request_target (AC2)', () => {
    write('ci.yml', ACTIVE);
    write('other.yml', TARGET);
    const violations = workflowDirectoryViolations(dir);
    expect(violations).toEqual(
      workflowPolicyViolations(TARGET)
        .map((m) => `other.yml: ${m}`)
        .sort(),
    );
    expect(violations.length).toBeGreaterThan(0);
    expect(violations.every((message) => message.startsWith('other.yml: '))).toBe(true);
    expect(violations.some((message) => message.includes('pull_request_target'))).toBe(true);
  });

  it('names a .yaml file with a write token (AC2, AC4)', () => {
    write('ci.yml', ACTIVE);
    write('release.yaml', WRITE_TOKEN);
    expect(workflowDirectoryViolations(dir)).toEqual([
      'release.yaml: permissions: must be exactly { contents: read }',
    ]);
  });

  it('checks an upper-case BAD.YML (AC4)', () => {
    write('ci.yml', ACTIVE);
    write('BAD.YML', WRITE_TOKEN);
    expect(workflowFiles(dir)).toEqual(['BAD.YML', 'ci.yml']);
    expect(workflowDirectoryViolations(dir)).toEqual([
      'BAD.YML: permissions: must be exactly { contents: read }',
    ]);
  });

  it('fails on an empty directory', () => {
    expect(workflowFiles(dir)).toEqual([]);
    expect(workflowDirectoryViolations(dir)).toEqual([`no workflow files found in ${dir}`]);
  });

  it('fails on a missing directory with one violation, without throwing', () => {
    const missing = join(dir, 'missing');
    expect(workflowFiles(missing)).toEqual([]);
    expect(workflowDirectoryViolations(missing)).toEqual([
      `${missing}: could not be listed (ENOENT)`,
    ]);
  });

  it('fails on a directory with only non-workflow files', () => {
    write('README.md', '# workflows');
    expect(workflowDirectoryViolations(dir)).toEqual([
      'README.md: only .yml and .yaml files may be in .github/workflows',
      `no workflow files found in ${dir}`,
    ]);
  });

  it('names a file that is not .yml or .yaml', () => {
    write('ci.yml', ACTIVE);
    write('README.md', '# workflows');
    write('ci.yml.bak', ACTIVE);
    expect(workflowFiles(dir)).toEqual(['ci.yml']);
    expect(workflowDirectoryViolations(dir)).toEqual([
      'README.md: only .yml and .yaml files may be in .github/workflows',
      'ci.yml.bak: only .yml and .yaml files may be in .github/workflows',
    ]);
  });

  it('names a subdirectory, even one named like a workflow, and never reads it (R1)', () => {
    write('ci.yml', ACTIVE);
    mkdirSync(join(dir, 'nested'));
    writeFileSync(join(dir, 'nested', 'x.yml'), TARGET);
    mkdirSync(join(dir, 'dir.yml'));
    expect(workflowFiles(dir)).toEqual(['ci.yml']);
    expect(workflowDirectoryViolations(dir)).toEqual([
      'dir.yml: not a regular file',
      'nested: not a regular file',
    ]);
  });

  it('returns the violations sorted by file name (R7)', () => {
    write('b.yml', WRITE_TOKEN);
    write('a.yml', TARGET);
    write('ci.yml', ACTIVE);
    const violations = workflowDirectoryViolations(dir);
    expect(violations).toEqual([...violations].sort());
    expect(violations.map((message) => message.split(': ')[0])).toEqual([
      ...workflowPolicyViolations(TARGET).map(() => 'a.yml'),
      'b.yml',
    ]);
  });
});

/** A full 40-character commit SHA (any one; never fetched). */
const SHA = '0123456789abcdef0123456789abcdef01234567';

/** `base` with its block-style steps replaced by one flow-style line. */
function flowSteps(base: string, steps: string): string {
  return variant(base, `    steps:\n${STEP}`, `    steps: ${steps}\n`);
}

/** The line check of repo-hygiene, to show what it can't see (M-1). */
function lineCheckedUses(workflow: string): string[] {
  return workflow.split(/\r?\n/).filter((line) => /^\s*-?\s*uses:/.test(line));
}

describe('action pins on the parsed workflow (#141, security M-1)', () => {
  it('builds a 40-character SHA', () => {
    expect(SHA).toMatch(/^[0-9a-f]{40}$/);
  });

  it.each([
    ['no uses at all', ACTIVE],
    ['block style with a version comment', step(ACTIVE, `uses: actions/checkout@${SHA} # v7`)],
    ['double-quoted value', step(ACTIVE, `uses: "actions/checkout@${SHA}"`)],
    ['quoted key', step(ACTIVE, `"uses": actions/checkout@${SHA}`)],
    ['action in a subdirectory', step(ACTIVE, `uses: github/codeql-action/init@${SHA}`)],
    ['flow-style steps', flowSteps(ACTIVE, `[{ uses: actions/checkout@${SHA} }]`)],
    [
      'flow-style steps with a quoted key',
      flowSteps(ACTIVE, `[{ "uses": "actions/checkout@${SHA}" }]`),
    ],
  ])('passes %s', (_name, workflow) => {
    expect(actionPinViolations(workflow)).toEqual([]);
  });

  it.each([
    ['a tag in block style', step(ACTIVE, 'uses: actions/checkout@v4'), 'actions/checkout@v4'],
    ['a short SHA', step(ACTIVE, 'uses: actions/checkout@0123456'), 'actions/checkout@0123456'],
    [
      'an upper-case SHA',
      step(ACTIVE, `uses: actions/checkout@${SHA.toUpperCase()}`),
      `actions/checkout@${SHA.toUpperCase()}`,
    ],
    [
      'text after the SHA',
      step(ACTIVE, `uses: "actions/checkout@${SHA} x"`),
      `actions/checkout@${SHA} x`,
    ],
    ['no ref', step(ACTIVE, 'uses: actions/checkout'), 'actions/checkout'],
    ['a local action', step(ACTIVE, 'uses: ./.github/actions/x'), './.github/actions/x'],
    ['a docker action', step(ACTIVE, 'uses: docker://alpine:3'), 'docker://alpine:3'],
    [
      'flow-style steps',
      flowSteps(ACTIVE, '[{ uses: actions/checkout@v4 }]'),
      'actions/checkout@v4',
    ],
    ['a double-quoted key', step(ACTIVE, '"uses": actions/checkout@v4'), 'actions/checkout@v4'],
    ['a single-quoted key', step(ACTIVE, "'uses': actions/checkout@v4"), 'actions/checkout@v4'],
    [
      'flow-style steps with a quoted key',
      flowSteps(ACTIVE, '[{ "uses": actions/checkout@v4 }]'),
      'actions/checkout@v4',
    ],
    ['an upper-case key', step(ACTIVE, 'USES: actions/checkout@v4'), 'actions/checkout@v4'],
  ])('fails %s', (_name, workflow, action) => {
    expect(actionPinViolations(workflow)).toEqual([
      `uses: '${action}' is not pinned to a 40-character commit SHA`,
    ]);
  });

  it('misses flow-style and quoted-key uses in the line check, so the parsed check is needed', () => {
    expect(lineCheckedUses(flowSteps(ACTIVE, '[{ uses: actions/checkout@v4 }]'))).toEqual([]);
    expect(lineCheckedUses(step(ACTIVE, '"uses": actions/checkout@v4'))).toEqual([]);
  });

  it('fails a uses that is not a string', () => {
    expect(actionPinViolations(step(ACTIVE, 'uses:'))).toEqual([
      "uses: 'uses' must be a string 'action@<40-character SHA>'",
    ]);
    expect(actionPinViolations(step(ACTIVE, 'uses: [actions/checkout@v4]'))).toEqual([
      "uses: 'uses' must be a string 'action@<40-character SHA>'",
    ]);
  });

  it('fails a workflow that does not parse', () => {
    expect(actionPinViolations('jobs: [unclosed')).toEqual([
      'uses: the workflow does not parse, so its action pins were not checked',
    ]);
  });

  it('reports every unpinned uses, in file order', () => {
    const two = variant(
      ACTIVE,
      STEP,
      `      - uses: actions/checkout@v4\n      - uses: actions/setup-node@${SHA}\n      - uses: pnpm/action-setup@main\n`,
    );
    expect(actionPinViolations(two)).toEqual([
      "uses: 'actions/checkout@v4' is not pinned to a 40-character commit SHA",
      "uses: 'pnpm/action-setup@main' is not pinned to a 40-character commit SHA",
    ]);
  });
});

describe('action pins in every file of the workflows directory (#141, security M-1)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'workflow-pins-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function write(name: string, content: string): void {
    writeFileSync(join(dir, name), content);
  }

  it('passes pinned block, flow-style and quoted-key uses', () => {
    write('ci.yml', step(ACTIVE, `uses: actions/checkout@${SHA} # v7`));
    write('flow.yaml', flowSteps(ACTIVE, `[{ uses: actions/checkout@${SHA} }]`));
    write('quoted.yml', step(ACTIVE, `"uses": actions/checkout@${SHA}`));
    expect(actionPinDirectoryViolations(dir)).toEqual([]);
  });

  it('names the files with flow-style and quoted-key unpinned uses', () => {
    write('ci.yml', step(ACTIVE, `uses: actions/checkout@${SHA} # v7`));
    write('flow.yaml', flowSteps(ACTIVE, '[{ uses: actions/checkout@v4 }]'));
    write('quoted.yml', step(ACTIVE, '"uses": actions/setup-node@v4'));
    expect(actionPinDirectoryViolations(dir)).toEqual([
      "flow.yaml: uses: 'actions/checkout@v4' is not pinned to a 40-character commit SHA",
      "quoted.yml: uses: 'actions/setup-node@v4' is not pinned to a 40-character commit SHA",
    ]);
  });

  it('fails closed on the same listing as the policy check (R1, R2)', () => {
    expect(actionPinDirectoryViolations(dir)).toEqual([`no workflow files found in ${dir}`]);
    write('README.md', '# workflows');
    write('ci.yml', ACTIVE);
    expect(actionPinDirectoryViolations(dir)).toEqual([
      'README.md: only .yml and .yaml files may be in .github/workflows',
    ]);
  });
});
