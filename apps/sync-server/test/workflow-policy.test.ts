import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PAUSE_MARKER, workflowPolicyViolations } from './helpers/workflow-policy.js';

// The ci.yml policy of ADR 0026 (#56): every bypass form of L1 (triggers)
// and L2 (token scopes), and the fixtures of security.md C8.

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

/** `base` with exactly one change; throws if `from` isn't in it. */
function variant(base: string, from: string, to: string): string {
  if (!base.includes(from)) throw new Error(`fixture: '${from}' not found`);
  return base.replace(from, to);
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

describe('ci.yml policy: every bypass is a violation', () => {
  it('builds the escaped-key fixtures with a real backslash (M2)', () => {
    expect(BS.charCodeAt(0)).toBe(92);
    const escaped = [...triggerBypasses, ...permissionBypasses].filter(([name]) =>
      name.startsWith('escaped'),
    );
    expect(escaped).toHaveLength(2);
    for (const [, fixture] of escaped) expect(fixture).toContain(BS);
  });

  it.each([
    ...triggerBypasses.map(([n, f, w]): Bypass => [`L1 ${n}`, f, w]),
    ...permissionBypasses.map(([n, f, w]): Bypass => [`L2 ${n}`, f, w]),
    ...ambiguityBypasses.map(([n, f, w]): Bypass => [`ambiguity ${n}`, f, w]),
    ...stateBypasses.map(([n, f, w]): Bypass => [`ADR 0018 ${n}`, f, w]),
  ])('%s', (_name, fixture, word) => {
    const violations = workflowPolicyViolations(fixture);
    expect(violations.length, 'at least one violation').toBeGreaterThan(0);
    expect(
      violations.some((message) => message.toLowerCase().includes(word.toLowerCase())),
      `a message names '${word}': ${JSON.stringify(violations)}`,
    ).toBe(true);
  });
});
