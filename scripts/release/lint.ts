// pnpm lint, ESLint part (#91). One `eslint .` keeps one TypeScript program
// per workspace directory alive at once (~1.9 GB heap), which does not fit a
// 2 GB Docker engine. This runs ESLint once per workspace directory, each in
// its own process (~0.7 GB peak), then once for the rest of the root. The
// config and rules are unchanged, so the findings are the same.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { repoRoot } from './lib.ts';

export interface FsLike {
  /** 'file', 'dir' or undefined, for a repo-relative POSIX path. */
  kind(path: string): 'file' | 'dir' | undefined;
  read(path: string): string;
  /** Names of the entries of a repo-relative directory. */
  list(path: string): string[];
}

/** The `packages:` entries of pnpm-workspace.yaml (simple block list only). */
function workspaceGlobs(yaml: string): string[] {
  const globs: string[] = [];
  let inPackages = false;
  for (const raw of yaml.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trimEnd();
    if (line.trim() === '') continue;
    if (/^\S/.test(line)) {
      inPackages = /^packages:\s*$/.test(line);
      continue;
    }
    if (!inPackages) continue;
    const item = /^\s+-\s+['"]?([^'"]+?)['"]?\s*$/.exec(line)?.[1];
    if (item === undefined) throw new Error(`lint: cannot read workspace line: ${raw}`);
    globs.push(item);
  }
  return globs;
}

/**
 * The directories to lint in their own process: every workspace package
 * directory (only the `dir/*` glob form is supported; anything else throws so
 * a new shape cannot be skipped silently), sorted, plus `scripts`.
 */
export function lintTargets(fs: FsLike): string[] {
  const targets = new Set<string>(['scripts']);
  for (const glob of workspaceGlobs(fs.read('pnpm-workspace.yaml'))) {
    const parent = /^([\w.-]+(?:\/[\w.-]+)*)\/\*$/.exec(glob)?.[1];
    if (parent === undefined) {
      throw new Error(`lint: unsupported workspace glob "${glob}" (only "dir/*" is handled)`);
    }
    // `.` and `..` segments would point outside the workspace directory (or the repo).
    if (parent.split('/').some((segment) => segment === '.' || segment === '..')) {
      throw new Error(`lint: workspace glob "${glob}" must stay inside the repo`);
    }
    for (const name of fs.list(parent)) {
      const dir = `${parent}/${name}`;
      if (fs.kind(dir) === 'dir' && fs.kind(`${dir}/package.json`) === 'file') targets.add(dir);
    }
  }
  return [...targets].sort();
}

/**
 * ESLint arguments: one run per target, then the rest of the root. The target
 * is always the last argument, after `--`, and ignore patterns use the
 * `--ignore-pattern=` form, so a directory name starting with `-` is never
 * read as an option.
 */
export function lintCommands(targets: readonly string[]): string[][] {
  return [
    ...targets.map((dir) => ['--', dir]),
    [...targets.map((dir) => `--ignore-pattern=${dir}/**`), '--', '.'],
  ];
}

/** The real file system under `root`. */
export function diskFs(root: string): FsLike {
  return {
    kind(path) {
      try {
        return statSync(join(root, path)).isDirectory() ? 'dir' : 'file';
      } catch {
        return undefined;
      }
    },
    read: (path) => readFileSync(join(root, path), 'utf8'),
    list: (path) => readdirSync(join(root, path)),
  };
}

function main(): void {
  const fs = diskFs(repoRoot);
  const require = createRequire(join(repoRoot, 'package.json'));
  const eslintBin = join(dirname(require.resolve('eslint/package.json')), 'bin', 'eslint.js');
  const failed: string[] = [];
  for (const args of lintCommands(lintTargets(fs))) {
    const result = spawnSync(process.execPath, [eslintBin, ...args], {
      stdio: 'inherit',
      cwd: repoRoot,
    });
    // status is null when the child was killed (e.g. out of memory): a failure too.
    const target = args.at(-1);
    if (result.status !== 0) failed.push(target === '.' ? 'root files' : (target ?? '?'));
  }
  for (const name of failed) console.error(`lint: ${name} failed`);
  if (failed.length > 0) process.exitCode = 1;
}

if (import.meta.main) main();
