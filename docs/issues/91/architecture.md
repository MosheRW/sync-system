# Architecture: #91 ci: ESLint needs >1.5 GB heap, release step 2 fails on a 2 GB Docker engine

Path: fast. Spec: [spec.md](spec.md).

## Repo layout

- Layout: `monorepo` (pnpm workspaces `apps/*`, `packages/*`; no submodules,
  `git submodule status` is empty).
- Touched: the repo root only (`package.json` lint script, a new script under
  `scripts/release/`, `RELEASING.md` step 2, `docs/conventions.md`). No
  package's source changes. Checks: root `pnpm lint`, `pnpm typecheck`
  (includes `tsc -p scripts`), `pnpm test` (includes
  `node --test "scripts/release/*.test.ts"`).

## Why lint is so big today

`eslint.config.js` runs `recommendedTypeChecked` with
`parserOptions.projectService: true` on `apps/*`, `packages/*` and `scripts/`.
One `eslint .` process therefore builds and keeps **six TypeScript programs
alive at once**, one per `tsconfig.json` (`apps/reader`, `apps/sync-server`,
`packages/client`, `packages/protocol`, `packages/react`, `scripts`). Each one
loads its own `lib.*.d.ts`, `@types/node` (and React/DOM types where
configured), and, through the `@mosherw/sync-system-source` custom condition,
the **sources** of the sibling packages it imports (reader pulls in react,
client and protocol; react pulls in client and protocol; and so on). The
project service never frees a program during the run, so the heap is the sum
of all six. The config is already on `projectService` (not a list of
`project` paths), so that cheap fix is already taken.

## Measurements (host, 2026-11-29)

Method: a `--require` preload (scratchpad, not committed) samples
`v8.getHeapStatistics().used_heap_size`, `total_heap_size` and
`process.memoryUsage().rss` every 20 ms and prints the peaks on exit;
`node node_modules/eslint/bin/eslint.js <target>` run from the repo root on
Windows 11, Node 24.18.0, ESLint 9.39, typescript-eslint 8.72, TypeScript 6.0.
"Unbounded" = Node's host default heap limit (4288 MB), so the peak includes
garbage V8 had no reason to collect yet; "bounded" runs set
`--max-old-space-size` and show the real working set under pressure. Wall
times are noisy (other sessions were using the machine) and are only a rough
guide.

| Target | Heap limit | Peak used heap | Peak total heap | Peak RSS | Result |
|---|---|---|---|---|---|
| `eslint .` (today) | 4288 MB (default) | **1886 MB** | 2003 MB | 2149 MB | pass, 208 s |
| `eslint .` (today) | 1.5 GB / 1 GB | - | - | - | **OOM** (reported in #91 / #81, Docker and host) |
| `eslint .` (today) | 1900 MB | - | - | - | pass (reported in #91), once OOM-killed (137) in a shared 2 GB engine |
| `apps/sync-server` | 4288 MB | 936 MB | 1047 MB | 1139 MB | pass, 40 s |
| `apps/reader` | 4288 MB | 814 MB | 911 MB | 999 MB | pass, 36 s |
| `packages/react` | 4288 MB | 497 MB | 576 MB | 657 MB | pass |
| `packages/client` | 4288 MB | 460 MB | 579 MB | 649 MB | pass |
| `packages/protocol` | 4288 MB | 246 MB | 362 MB | 432 MB | pass |
| `scripts` | 4288 MB | 163 MB | 284 MB | 354 MB | pass |
| `apps/sync-server` | 1024 MB | **627 MB** | 744 MB | 830 MB | pass |
| `apps/reader` | 1024 MB | **663 MB** | 772 MB | 865 MB | pass |
| `apps/sync-server` | 768 MB | 526 MB | 732 MB | 827 MB | pass |
| `apps/reader` | 768 MB | 533 MB | 711 MB | 805 MB | pass |
| `apps/sync-server` | 512 MB | 472 MB | 567 MB | 642 MB | pass |
| `apps/reader` | 512 MB | 480 MB | 503 MB | 599 MB | pass |
| root rest (`eslint . --ignore-pattern` the six dirs) | 4288 MB | 68 MB | 108 MB | 151 MB | pass, 12 s |

Summary: today's single process peaks at **~1.9 GB heap / ~2.1 GB RSS**,
more than a 2 GB engine holds. Linting **one workspace directory per process**
peaks at **~0.94 GB unbounded** and **~0.66 GB used / ~0.87 GB RSS** at a
1 GB limit (the largest one, `apps/reader`), so it passes at the default heap
of the 2 GB container with about a third of headroom, and still passes at
768 MB and even 512 MB (where V8 simply collects more often). The results are the same files with the same config and the same
nearest `tsconfig.json`, so the findings are identical.

## Decisions (open, for Gate 2)

No ADR file is written: the choice is a build-script detail recorded in
`docs/conventions.md` (Lint row), and ADR number 0025 is already claimed by
two open branches (#41, #56). If the user wants an ADR, the engineer adds it in
chunk 1 with the next free number at that time.

### D1. How to make lint fit the release container and CI

| Option | What changes | Measured impact | Trade-offs |
|---|---|---|---|
| **A. Lint per workspace directory** | `pnpm lint` runs ESLint once per directory (`apps/*`, `packages/*`, `scripts`) in sequence, each in its own child process, then once for the rest of the root with those directories ignored. Config and rules unchanged. | Peak heap 1.9 GB → **0.66 GB** at a 1 GB limit (0.94 GB unbounded). Passes at Node's default heap in a 2 GB container. | One small script to maintain; a new workspace directory is picked up automatically (it reads the globs) and a test guards it. Lint wall time changes a little either way (each process reloads `lib`/`@types`, but no process thrashes the GC); measured noise dominated. `eslint . --fix` by hand still works on a machine with enough memory. |
| A'. Scope type-aware rules to `src/` only | Drop `test/`, `e2e/`, configs from `recommendedTypeChecked` | Not measured: rejected up front | Changes rule coverage (`no-floating-promises` and `no-misused-promises` on tests are deliberate, H4) — out of scope per the spec ("unrelated lint rule changes"). |
| B. Set `NODE_OPTIONS=--max-old-space-size=...` | `-e NODE_OPTIONS=...` on the step 2 `docker create`, `env:` on the CI Lint step | Needs ~1.6-1.9 GB heap: already shown to pass, and shown to be **OOM-killed (137)** in a 2 GB engine shared with another container | Treats the symptom; heap limit close to the container's whole memory, so the kernel, not V8, decides. Grows again with every package. CI runners (7 GB) would be fine, the release container is not. |
| C. Document a minimum Docker memory | One paragraph in RELEASING.md step 2 | No code impact; only true if the maintainer reads it and resizes Docker Desktop | On its own, requires ≥ 4 GB for the engine (heap 1.9 GB + RSS overhead + Redis sidecar + `pnpm test` workers), a burden on the release machine. Cheap as a complement. |

**Recommendation: A + C.** A fixes the cause with no rule changes and no
memory tuning, so the release container and CI stay identical by
construction: both already run `pnpm lint` unchanged, so neither the step 2
block nor the CI Lint step needs an edit (this also avoids conflicts with PR
#107 on `ci.yml` and #90 on `RELEASING.md`). C adds two sentences in step 2:
the build container needs a Docker engine with at least 2 GB and nothing else
heavy running in it, plus the measured peak, so the next OOM is diagnosable.
B is not recommended: on a 2 GB engine it is exactly the configuration that
was OOM-killed.

Alternatives the user may pick: **C only** (then RELEASING.md states a 4 GB
minimum and nothing else changes), **B + C** (then the same `NODE_OPTIONS`
value goes into both the step 2 `docker create` line and the CI Lint step
`env:`, and RELEASING.md states a 3 GB minimum). The chunks below are for
A + C; a different choice replaces chunk 2 and the RELEASING.md text.

## Approach (A + C)

- New `scripts/release/lint.ts` (next to `check-links.ts`, which already runs
  inside `pnpm lint`; `scripts/release/*.test.ts` is the test glob that
  `pnpm test` runs, and `tsc -p scripts` typechecks it):
  - `lintTargets(root)`: expands the `packages:` globs of
    `pnpm-workspace.yaml` (only the simple `dir/*` form used today; anything
    else throws, so a new glob shape cannot be silently skipped) to the
    directories that exist, sorted, plus `scripts`. Pure, takes an `FsLike`
    style reader like `check-links.ts` for the unit test.
  - `lintCommands(targets)`: one `[eslint, <dir>]` argument array per target,
    then `[eslint, '.', '--ignore-pattern', '<dir>/**', ...]` for the rest of
    the root (`eslint.config.js`, any root `.js`).
  - `main`: runs each command with `spawnSync(process.execPath, [eslintBin,
    ...args], { stdio: 'inherit', cwd: root })` (argument arrays, no shell,
    as `lib.ts` requires), in sequence, runs all of them even after a
    failure, prints `lint: <dir> failed` for each failed one and exits 1 if
    any failed. `eslintBin` is resolved with `createRequire` from the root
    (`eslint/bin/eslint.js` via `require.resolve('eslint/package.json')`),
    so no `npx`/`pnpm exec` and no PATH lookup.
  - Each child inherits `process.env` unchanged, so a `NODE_OPTIONS` the
    user sets still applies.
- Root `package.json`: `"lint": "node scripts/release/lint.ts && prettier
  --check . && node scripts/release/check-links.ts"`. Nothing else in
  `package.json` changes (no dependency).
- `eslint.config.js`: unchanged.
- CI (`.github/workflows/ci.yml`): unchanged. The Lint step runs
  `pnpm lint`, which now lints per directory; the repo-hygiene test's
  `run: pnpm lint` ordering check keeps passing.
- RELEASING.md step 2: unchanged block; one short paragraph after it (see
  Docs impact).

Rejected: a hand-written `eslint apps/reader && eslint apps/sync-server ...`
chain in `package.json` (silently skips a new package); ESLint
`--concurrency` (each worker builds its own programs, so more memory, not
less); per-package `lint` scripts run with `pnpm -r lint` (five
`package.json` edits, five `eslint` devDependency resolutions, and the root
files need a separate run anyway).

## Files to create / modify

- `scripts/release/lint.ts` (new): per-directory ESLint runner as above.
- `scripts/release/lint.test.ts` (new): unit tests (see Test plan).
- `package.json`: `lint` script calls `node scripts/release/lint.ts` instead
  of `eslint .`.
- `RELEASING.md`: step 2 only, a paragraph after the block on memory.
- `docs/conventions.md`: Lint row says lint runs per workspace directory and
  why (one line).
- `README.md` line 65: comment stays accurate (`eslint, prettier --check and
  the docs link check`); no change unless the engineer finds it misleading.

Not touched: `.github/workflows/ci.yml`, `eslint.config.js`,
`docs/roadmap.md`, any other RELEASING.md section.

## Contracts

None (no API, no realtime messages). The only interface is `pnpm lint`'s
exit code and output, which keep their meaning: 0 when clean, non-zero with
ESLint's own report when not.

Docker impact: none (no image, Dockerfile or compose change; step 2's
`docker create` line is unchanged).

## Docs impact

- `RELEASING.md` step 2, after the code block: "The build container needs a
  Docker engine with at least 2 GB of memory and nothing else heavy running
  in it (`pnpm lint` lints one workspace directory at a time and peaks at
  about 0.7 GB of heap, #91). An exit code 137 means the engine ran out of
  memory: stop the other containers or give Docker more memory, and run the
  block again." (Wording may be tightened; keep the numbers.)
- `docs/conventions.md` Lint row: add "one ESLint process per workspace
  directory (`scripts/release/lint.ts`, #91)".

## Risks / edge cases

- A new top-level directory with TypeScript outside `apps/*`, `packages/*`,
  `scripts` would be linted by the root-rest run, which has no
  `projectService` match for it: identical to today (the config's `files`
  globs only cover those three), so no regression.
- `pnpm-workspace.yaml` gains a glob shape the parser does not handle: the
  script throws with a clear message instead of skipping it (tested).
- Output: findings now arrive in up to seven reports instead of one; each
  failure is named at the end. Acceptable for a CLI check.
- Windows: `spawnSync(process.execPath, [bin, ...])` avoids `.cmd` shims and
  shells; paths given to ESLint are POSIX relative paths, which ESLint
  accepts on Windows.
- Ignore patterns for the root-rest run must be the same list as the targets,
  so nothing is linted twice and nothing is skipped (tested).
- Memory still grows with the largest single package; at today's 0.66 GB
  there is room for growth well beyond the next few issues.

## Security-sensitive areas

Security-sensitive: no
No auth, user input, user data, secrets, crypto or dependencies. The new
script spawns only `process.execPath` with a fixed bin path and argument
arrays built from directory names in the repo (no shell), and it runs only
in dev/CI/the release build container, which already run arbitrary repo code.

## Implementer model

Implementer model: sonnet
Root-only build-script change, no schema/API/dependency, ~3 non-test files,
follows the existing `scripts/release/check-links.ts` + `lib.ts` pattern;
the only open decision (D1) is made by the user at Gate 2 before
implementation. If the user picks B, still sonnet (two one-line env edits).

## Test plan

Mapped to the acceptance criteria:

- AC1 (lint passes in the step 2 container on a 2 GB engine):
  - `scripts/release/lint.test.ts` (node:test, in-memory fs):
    `lintTargets` returns `apps/reader, apps/sync-server, packages/client,
    packages/protocol, packages/react, scripts` for today's workspace file
    and directories; ignores a glob entry whose directory has no
    `package.json`; throws on an unsupported glob (e.g. `packages/**`).
    `lintCommands` ends with the root-rest command whose `--ignore-pattern`
    list equals the targets; every command is an argument array.
  - A guard test against the real repo: every git-tracked `tsconfig.json`
    under `apps/`, `packages/`, `scripts/` lies inside one of the
    `lintTargets(repoRoot)` (so no type-aware file escapes).
  - Manual (engineer, recorded in the PR): `pnpm lint` passes on the host;
    a deliberately broken file in one package (local only, not committed)
    makes `pnpm lint` exit non-zero and names that directory; run each
    target with the peak-heap preload at `--max-old-space-size=1024` and
    record the largest peak.
  - Manual (maintainer or QA, if Docker is available): RELEASING.md step 2
    block in `MODE=dry-run` on a 2 GB Docker engine without `NODE_OPTIONS`
    finishes green. If Docker is not available to the agent, say so in the
    PR and leave it to the next release dry run.
- AC2 (consistent in release container and CI): both run `pnpm lint`
  unchanged; the existing repo-hygiene test (`run: pnpm lint` in ci.yml) and
  `pnpm test` keep passing. No `NODE_OPTIONS` anywhere.
- AC3 (peak heap measured and recorded): the Measurements table above is
  copied into the PR body, plus the engineer's post-change numbers.
- Regression: `pnpm typecheck`, `pnpm test` green.

## Implementation chunks

1. `docs(conventions): record per-directory lint for #91` (records the Gate 2
   decision D1 in `docs/conventions.md`; adds an ADR only if the user asks)
2. `fix(lint): lint each workspace directory in its own process`
   (`scripts/release/lint.ts`, `package.json` lint script)
3. `test(lint): cover lint targets and the root ignore list`
   (`scripts/release/lint.test.ts`)
4. `docs(release): state the build container memory for lint`
   (RELEASING.md step 2 paragraph)
