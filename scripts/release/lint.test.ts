// Unit tests of the per-directory lint runner (#91): every workspace
// directory is linted in its own process and the root run ignores the same set.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { diskFs, lintCommands, lintTargets, type FsLike } from './lint.ts';
import { repoRoot } from './lib.ts';

function memoryFs(workspace: string, files: string[], dirs: string[]): FsLike {
  return {
    kind(path) {
      if (files.includes(path)) return 'file';
      if (dirs.includes(path)) return 'dir';
      return undefined;
    },
    read(path) {
      if (path !== 'pnpm-workspace.yaml') throw new Error(`no ${path}`);
      return workspace;
    },
    list(path) {
      const prefix = `${path}/`;
      return [...files, ...dirs]
        .filter((entry) => entry.startsWith(prefix) && !entry.slice(prefix.length).includes('/'))
        .map((entry) => entry.slice(prefix.length));
    },
  };
}

const WORKSPACE = 'packages:\n  - apps/*\n  - packages/*\n';
const FILES = [
  'apps/reader/package.json',
  'apps/sync-server/package.json',
  'packages/client/package.json',
  'packages/protocol/package.json',
  'packages/react/package.json',
];
const DIRS = [
  'apps/reader',
  'apps/sync-server',
  'packages/client',
  'packages/protocol',
  'packages/react',
  'packages/notes',
];

describe('lintTargets', () => {
  it('lists the workspace directories and scripts, sorted', () => {
    assert.deepEqual(lintTargets(memoryFs(WORKSPACE, FILES, DIRS)), [
      'apps/reader',
      'apps/sync-server',
      'packages/client',
      'packages/protocol',
      'packages/react',
      'scripts',
    ]);
  });

  it('skips a directory without a package.json', () => {
    assert.ok(!lintTargets(memoryFs(WORKSPACE, FILES, DIRS)).includes('packages/notes'));
  });

  it('throws on a glob shape it does not handle', () => {
    assert.throws(
      () => lintTargets(memoryFs('packages:\n  - packages/**\n', FILES, DIRS)),
      /unsupported workspace glob/,
    );
  });

  it('throws on a glob that leaves the repo', () => {
    for (const glob of ['../x/*', 'apps/../../x/*', './apps/*']) {
      assert.throws(
        () =>
          lintTargets(
            memoryFs(
              `packages:
  - ${glob}
`,
              FILES,
              DIRS,
            ),
          ),
        /must stay inside the repo/,
        glob,
      );
    }
  });
});

describe('lintCommands', () => {
  const targets = ['apps/reader', 'packages/client', 'scripts'];
  const commands = lintCommands(targets);

  it('runs each target alone, then the rest of the root', () => {
    assert.deepEqual(commands.slice(0, -1), [
      ['--', 'apps/reader'],
      ['--', 'packages/client'],
      ['--', 'scripts'],
    ]);
    assert.deepEqual(commands.at(-1)?.slice(-2), ['--', '.']);
  });

  it('ignores exactly the targets in the root run', () => {
    const root = commands.at(-1) ?? [];
    const ignored = root
      .filter((arg) => arg.startsWith('--ignore-pattern='))
      .map((arg) => arg.slice('--ignore-pattern='.length));
    assert.deepEqual(
      ignored,
      targets.map((dir) => `${dir}/**`),
    );
  });

  it('never lets a dash-leading directory name be read as an option', () => {
    const dashed = lintCommands(['apps/reader', '--fix']);
    assert.deepEqual(dashed[1], ['--', '--fix']);
    const root = dashed.at(-1) ?? [];
    assert.deepEqual(root, [
      '--ignore-pattern=apps/reader/**',
      '--ignore-pattern=--fix/**',
      '--',
      '.',
    ]);
  });
});

describe('real repo', () => {
  const fs = diskFs(repoRoot);

  it('puts every tracked tsconfig.json inside a lint target', () => {
    const targets = lintTargets(fs);
    const tracked = execFileSync('git', ['ls-files', '--', '**/tsconfig.json'], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
      .split('\n')
      .filter((file) => /^(apps|packages|scripts)\//.test(file));
    assert.ok(tracked.length > 0);
    for (const file of tracked) {
      assert.ok(
        targets.some((dir) => file.startsWith(`${dir}/`)),
        `${file} is outside every lint target`,
      );
    }
  });
});
