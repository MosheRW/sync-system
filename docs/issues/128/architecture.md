# Architecture: #128 fix(release): run reader R2 checks without the npm packages dry run

Path: fast. Spec: [spec.md](spec.md). Folds in #100 (user decision at #100's
Gate 2, 2026-12-01; its analysis is in
[../100/architecture.md](../100/architecture.md)).

## Repo layout
Single repo with pnpm workspaces (no submodules). Touched: the root
`RELEASING.md` and `apps/sync-server/test/release-files.test.ts`. No release
script under `scripts/release/` changes.
Checks: `pnpm lint` (repo lint, `prettier --check .`, docs link check),
`pnpm typecheck`, `pnpm --filter @mosherw/sync-system-server test` (vitest,
runs `release-files.test.ts`; the Redis suites of that package need
`SYNC_TEST_REDIS_URL`, see the test plan).

## Decisions
Decisions: none open.

How R2 runs the checks is a release-procedure detail local to
`RELEASING.md`, not a project-wide choice, so it is decided here (no ADR;
0028 stays free).

| Option | For | Against |
|---|---|---|
| **A. `MODE=check` in the step 2 block** (chosen) | One block, one pinned `NODE_IMAGE`/`REDIS_IMAGE` digest pair; the Node bump procedure ("Replace the digest in every block") gets no new copy; R2 stays "run step 2 with these variables", as today | Touches the packages' load-bearing block, so release and dry-run behaviour must be pinned by tests |
| B. Reader-specific R2 block | Leaves step 2 untouched | Duplicates ~45 lines incl. both image digests, the bundle/clone/SHA checks and the Redis sidecar; two copies drift; doubles the next Node bump |
| C. R2 runs step 2 with `MODE=release` | No edit to step 2 | Packs the npm packages for nothing and prints "keep these three lines (paste them into the release notes draft)" for a reader release: misleading |

## Approach

### Step 2 block (`### 2. Build container (no credential)`)
1. Right after `REF="${REF:-v$V}"; MODE="${MODE:-release}"`, validate `MODE`
   on the host before anything is created:
   `case "$MODE" in release|dry-run|check) ;; *) echo 'MODE must be release, dry-run or check'; exit 1 ;; esac`
   (today any typo silently means `release`).
2. In the container script, the steps up to and including `pnpm smoke` are
   unchanged. The MODE branch becomes three-way; the `cat /out/INTEGRITY.txt`
   moves into the two packing branches:
   - `dry-run`: `pnpm release:dry-run`, `mkdir /out && cp .release-out/* /out/`,
     `cat /out/INTEGRITY.txt` (unchanged behaviour, so the #92 guard still runs
     and still fails Phase A/B dry runs for unreleased changes);
   - `release` (the `else`): `pnpm pack:check --out /out`,
     `cat /out/INTEGRITY.txt` (unchanged);
   - `check`: no `pack:check`, no `release:dry-run`, no `/out`; print one line
     such as `echo "MODE=check: checks passed, no npm package packed"`.
   **Pitfall:** the container script is inside `bash -c '...'`: no single
   quotes anywhere in it (use double quotes in the echo).
3. On the host after `docker start -a sync-release-build`: only when
   `MODE` is not `check`, run `docker cp sync-release-build:/out "$H/out"`, the
   `--- keep these three lines ...` echo and `cat "$H/out/INTEGRITY.txt"`.
   Suggested shape: `if [ "$MODE" = check ]; then echo '--- MODE=check: nothing to keep'; else ...three lines...; fi`.
   `rm -rf "$H/out" "$H/release.bundle"` at the top stays, so a check run
   never leaves stale integrity lines behind. The trap is unchanged.
4. Prose under the block: one short paragraph (2-4 lines) listing the three
   modes: `release` (default, step 2 of Phase B), `dry-run`
   ([Dry run (QA)](#dry-run-qa), Node image bump), `check` (reader
   [R2](#r2-checks-in-the-build-container-no-credential): all checks, no npm
   package packed or compared). Keep the first paragraph ("then keeps the three
   checked tarballs ...") as is or add "(not with `MODE=check`)".

`pnpm smoke` still packs tarballs into its own temp project; that is part of
the smoke test the spec keeps in R2, not the npm comparison, and needs no
registry.

### R2 (`### R2. Checks in the build container (no credential)`)
- Export line becomes `export REF="reader-v$RV" M="$RM" MODE=check`.
- Replace the paragraph after it (whole paragraph, as #100's plan expected)
  with: it must finish green; `MODE=check` runs install, audit, lint,
  typecheck, tests with Redis, build and smoke and packs or compares no npm
  package, so it does not depend on whether `packages/*` changed since their
  last release; the npm integrity check against the registry (#92) belongs to
  the packages release and its [dry run](#dry-run-qa) only. Then
  `unset REF M MODE`.
- Drop "ignore the integrity lines it prints" and "With `MODE=dry-run` ...".

### #100's criterion (integrity mismatch explained where the check runs)
After this change the #92 check runs for maintainers only in the packages
dry run ([Dry run (QA)](#dry-run-qa) step 1, used in Phase A and before
Phase B) and in step 2 with `MODE=dry-run` generally. Step 1 of Dry run (QA)
already says: for a version already on npm it compares the tarball's sha512
with the published `dist.integrity`; "A **mismatch** fails the run ... Run it
on the released tag, or bump the version." That meets the criterion, so no
wording change there; a new test pins it (it is unpinned today). The R2 link
to `#dry-run-qa` points the reader maintainer to it.

### #139 (Node image bump dry run), out of scope
The bump procedure in "Before you start" keeps `MODE=dry-run` and the two
`INTEGRITY.txt` runs; this plan neither changes it nor relies on it. Do not
switch that procedure to `check` (it needs the integrity lines). #139 may
later pick `MODE=release` there; the new MODE validation allows it.

### Alternatives rejected
See the decision table. Also rejected: making `check` the default `MODE`
(Phase B step 2 must keep `release` as default; the Phase B unset line
already clears a left-over `MODE`).

## Files to modify
- `RELEASING.md`: step 2 block (MODE validation, three-way branch, host-side
  output guarded for `check`) and one prose paragraph under it; R2 export
  line and paragraph. Nothing else (keep away from step 6, "Before you start",
  Phase B setup: #122 edits step 6 next and branches from this tip).
- `apps/sync-server/test/release-files.test.ts`: new `it`s inside the
  existing `RELEASING.md reader image release (#77, ...)` describe block only
  (far from the step 6 REL/IMG guard tests #122 edits); see test plan.

## Contracts / data model
None. Docker impact: none (same images and digests; the block's behaviour for
`release` and `dry-run` is unchanged).

Docs impact: `RELEASING.md` (the change itself). No README, conventions,
versioning or ADR change; `docs/roadmap.md` is not edited.

## Risks / edge cases
- Breaking `release` mode output (the three integrity lines feed step 4 and
  the release notes): pinned by tests; verify by a local run (test plan).
- Single quote inside the `bash -c '...'` container script breaks the whole
  block: tests assert the check branch text; the local `MODE=check` run
  proves it parses.
- `set -euo pipefail` with an `if/else` on the host: an `exit 0` inside the
  subshell would also work (the EXIT trap cleans up), but prefer if/else.
- Prettier reflows Markdown: run `pnpm exec prettier --write RELEASING.md`
  and check the diff stays inside step 2 and R2.
- Anchors: `#dry-run-qa` and `#r2-checks-in-the-build-container-no-credential`
  are checked by `check-links.ts`.
- Merge with #122 (branches from this tip): keep hunks inside step 2, R2 and
  the reader describe block.

## Security-sensitive areas
Security-sensitive: no
Release-procedure text and a no-credential build block; no token, secret,
endpoint, dependency or published bytes change (`release` mode is unchanged
and pinned by tests). The MODE allow-list slightly hardens the block.

## Implementer model
Implementer model: sonnet
Two files, no open decision, follows the existing step-2/`sub(...)` test
pattern in `apps/sync-server/test/release-files.test.ts`; the shell pitfalls
are spelled out above.

## Test plan
Run locally (CI does not run on PR branches, ADR 0018). Run suites one at a
time. For the server suites start Redis first:
`docker run -d --name sync-test-redis -p 6379:6379 redis:7` and export
exactly `SYNC_TEST_REDIS_URL=redis://localhost:6379`.

New tests in the reader describe block of `release-files.test.ts`:
1. **Step 2 modes** (AC1, AC4): in the step 2 section
   (`doc.indexOf('### 2. Build container')` up to the next heading) the
   block contains the `case "$MODE" in release|dry-run|check)` allow-list
   before `git bundle create`; `pnpm release:dry-run` is still in the block
   (the #92 guard path) and appears after `pnpm smoke`; `pnpm pack:check --out /out`
   is still there; install, audit, lint, typecheck, test, build and smoke
   each appear before the MODE branch; the check branch (slice from
   `"$MODE" = check` to the next `elif`/`else`) contains neither `pack:check`
   nor `release:dry-run`; the host-side `docker cp sync-release-build:/out`
   is guarded by the `check` condition; the container script (between
   `bash -c '` and `' >/dev/null`) contains no other `'`.
2. **R2 wording** (AC1, AC2, AC5): `sub('R2. Checks in the build container')`
   contains `export REF="reader-v$RV" M="$RM" MODE=check`, `unset REF M MODE`
   and `(#dry-run-qa)`; does not contain `MODE=dry-run`; does not match
   `/ignore the integrity lines/i`.
3. **#100 criterion** (AC6): the `## Dry run (QA)` section step 1 contains
   `dist.integrity`, `A **mismatch** fails the run` and `bump the version`.

Existing tests that must stay green unchanged: the step 2 bundle/SHA test,
the Node bump test (`twice`, `INTEGRITY.txt` diff), the step 4/5 tests, and
`scripts/release/dry-run.test.ts` (the #92 guard itself, untouched).

Commands: `pnpm lint`, `pnpm typecheck`,
`pnpm --filter @mosherw/sync-system-server test`,
`node --test "scripts/release/*.test.ts"`.

Manual verification (AC3, AC4; Docker with >= 2 GB, nothing else heavy,
one run at a time), on the committed branch HEAD, where `packages/client`
differs from the published 1.0.0 (#129):
```sh
export V=1.0.0 REL="$(mktemp -d)"
export REF="$(git rev-parse --abbrev-ref HEAD)" M="$(git rev-parse HEAD)"
```
- `MODE=check`, run the step 2 block: must finish green, print the check
  line, and leave no `$REL/out` (AC3).
- `MODE=dry-run`, run it again: must fail with
  `local sha512-... differs from the published ...` (AC4: the #92 guard
  still fails the packages dry run for unreleased changes).
- `MODE=bogus`: must stop at once with the MODE message.
- Then `unset REF M MODE V` and `rm -rf "$REL"`. Record the results in the
  PR description. `release` mode is not run (it is identical to today and
  pinned by tests).

## Implementation chunks
1. `fix(release): add MODE=check to the step 2 build block` (`RELEASING.md`
   step 2 block and its prose)
2. `fix(release): run reader R2 with MODE=check` (`RELEASING.md` R2)
3. `test(release): pin step 2 modes, R2 check mode and the #92 mismatch text`
   (`apps/sync-server/test/release-files.test.ts`)

Chunks 1-2 are the docs change itself; there is no separate docs chunk.
