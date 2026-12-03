# Architecture: #122 fix(release): tighten step 6 REL/IMG guards (hand-set REL, symlinks)

Path: fast. Spec: [spec.md](spec.md). Stacked on #128 (PR #140); this
branch already contains #108's step 6 changes (merged into `main`) and
#128's step 2/R2 edits, which this plan does not touch.

## Repo layout
Single repo with pnpm workspaces, no submodules. Touched: the root
`RELEASING.md` and `apps/sync-server/test/release-files.test.ts`. No script
under `scripts/release/` changes; no package code changes, so no changeset.
Checks: `pnpm lint` (repo lint, `prettier --check .`, docs link check),
`pnpm typecheck`, `pnpm --filter @mosherw/sync-system-server test` (vitest;
runs `release-files.test.ts`).

## Decisions
Decisions: none open (no ADR; 0028 stays free). The guard shape is a
release-procedure detail local to `RELEASING.md`. Two plan options and
three optional advisories need a user decision at Gate 2. Each is listed
below with a recommendation.

### Q1: also tighten the step 6 push block guard?
The push block (`RELEASING.md` ~L620) has the same weak
`[ -n "${REL:-}" ] && [ "${IMG:-}" = "$REL/image" ]` guard. It runs no
`rm -rf` under `$REL`, but `"$D/src"` is the build context of the
credentialed multi-platform push.

| Option | For | Against |
|---|---|---|
| **A. Yes, strict (recommended)**: release folder of `V` only, plus the symlink and `-d` checks. No dry-run branch, because the dry run never runs the push block ("Do not run the push block") | Closes the #108 security review's note: a symlinked `IMG` pointing at a folder another local user can write lets them change files between the clean-tree check and `docker buildx build`. A hand-set or dry-run `REL` can never reach the push | One more guarded block to pin; a second scope for the security review |
| B. No, check block only (spec scope) | Smallest diff | The push builds whatever `$REL/image/src` resolves to. The `rev-parse`/`status` checks narrow the race but don't close it (low, multi-user Linux/macOS only) |

### Q2: is `MODE=dry-run` alone enough to accept a non-release `REL`?

| Option | For | Against |
|---|---|---|
| A. `MODE=dry-run` alone | One line; the spec's literal proposal | A hand-set `MODE=dry-run` (or one left over from a dry run in the same terminal) re-opens L1 entirely: `REL=$HOME` would again delete `~/image/src` |
| **B. `MODE=dry-run` and a `mktemp -d` folder (recommended)**: `dirname "$REL"` equals `${TMPDIR:-/tmp}` (trailing `/` stripped) and `basename "$REL"` matches `tmp.*` | Accepts exactly what the documented dry run creates (`REL="$(mktemp -d)"`). It implies "never the release folder of the same V", which the dry run's own comment asks for. With a wrong `REL`, `rm -rf` can only reach a fresh temp folder | Relies on `TMPDIR` being the same as when `mktemp` ran (same terminal, as documented). Verified in Git Bash: `TMPDIR=/c/Users/.../Temp`, `mktemp -d` gives `$TMPDIR/tmp.XXXXXXXXXX` and `dirname` matches. macOS `mktemp -d` gives `$TMPDIR/tmp.X` where `TMPDIR` ends in `/`. `dirname` collapses the `//`, so the stripped compare holds |

Under option B a `REL` such as `/tmp/tmp.x/../..` fails (`basename` is
`..`). A `REL` that is a symlink into temp fails the symlink check.

### Optional advisories from #108's security review (`docs/issues/108/security.md`)
Each is independent. The user can fold it in (adds the chunk shown), split
it into a follow-up issue, or accept it.

| Item | What | Cost | Benefit | Recommendation |
|---|---|---|---|---|
| **L-3 prose** | One sentence in the step 6 prose (after the `docker buildx create` paragraph): create the builder and run the push block with the same current Docker context (`docker context show`), because the block's `docker inspect` reads the current context while the build uses the builder's stored endpoint | Prose only; no test change (optional one-line pin) | Documents the one way the #108 check could pass on a different engine | **Fold in** (chunk 5). The `docker --context <Endpoint>` targeting variant is a code change to both push blocks and the #108 pins: **decline** that variant here |
| L-2 re-check | Repeat the `RUN=` read and the `[ "$RUN" = "$BK" ]` compare (no bootstrap) right before `docker buildx build` in **both** push blocks (step 6 and R4) | Edits R4 (out of this spec's scope). Breaks the existing #108 pin `checks(...).toHaveLength(6)` (it becomes 8) and needs the step 6/R4 identical-checks test adjusted. That changes a #108 assertion, which conflicts with AC5 ("unchanged") | Narrows a TOCTOU window that needs the maintainer's own action while typing tokens (low) | **Follow-up issue**, not here |
| R3/R4 `--ignored` | `git -C "$D/src" status --porcelain` becomes `status --porcelain --ignored` in R3 (~L883) and R4 (~L948) | Edits the reader flow (spec: out of scope). Breaks two #77 reader pins (test ~L1182, ~L1204) that pin the exact `status --porcelain)` text | Aligns the reader with step 6. R3 always clones fresh and the build writes nothing into `src`, so the practical gain is small | **Follow-up issue** (with L-2 if wanted: both are reader/push-block hardening) |

If the user folds in L-2 or R3/R4 anyway, see the conditional chunks 6 and 7.

## Approach
Keep the existing #90 guard line byte-identical in both step 6 blocks, so
the #90/#81 pins (`split(guard).length - 1 === 2`, guard before `D="$IMG"`)
pass unchanged (AC5). Add the new lines **directly after** it, before
`SRC_URL=`/`D="$IMG"` and so before `rm -rf "$D/src"`, inside the
`( set -euo pipefail` subshell.

### Check block (`### 6. The server image`, first `sh` block, after ~L530)
Q2 option B (recommended), exact text (two-space indent as in the block):
```sh
  if [ "${MODE:-release}" = dry-run ]; then
    TD="${TMPDIR:-/tmp}"
    [ "$(dirname "$REL")" = "${TD%/}" ] && [[ "$(basename "$REL")" == tmp.* ]] || { echo 'MODE=dry-run: REL is not a mktemp -d folder (Dry run (QA))'; exit 1; }
  else
    [ "${REL:-}" = "$HOME/sync-release-$V" ] || { echo 'REL is not the release folder of V (Phase B setup)'; exit 1; }
  fi
  [ -d "$REL" ] && [ ! -L "$REL" ] && [ ! -L "$IMG" ] || { echo 'REL is not a folder, or REL or IMG is a symlink (Phase B setup)'; exit 1; }
```
Q2 option A instead replaces the `if ... fi` with one line:
`[ "${REL:-}" = "$HOME/sync-release-$V" ] || [ "${MODE:-release}" = dry-run ] || { echo 'REL is not the release folder of V (Phase B setup)'; exit 1; }`

Notes for the engineer:
- The release-folder line is byte-identical to step 8's `folderGuard`,
  including the message. Reuse it.
- `[ -d "$REL" ]` (AC2 line) is new. Without it, a resumed terminal that
  skipped the setup would have `mkdir -p "$D"` create `$REL` without
  `chmod 700`. The symlink argument for the push relies on that `chmod 700`.
  The setup and the dry run's `mktemp -d` both create the folder, so AC3
  holds. `[ ! -L "$IMG" ]` is true when `IMG` doesn't exist yet (first run).
- `MODE=check` (reader R2 leftover) and `MODE=release` take the `else`
  branch: release folder only.
- `rm -rf` on a symlinked `$IMG/src` removes the link, not its target, so no
  `$IMG/src` check is added (and it would strand a re-run).

### Push block (Q1 option A, after ~L620)
```sh
  [ "${REL:-}" = "$HOME/sync-release-$V" ] || { echo 'REL is not the release folder of V (Phase B setup)'; exit 1; }
  [ -d "$REL" ] && [ ! -L "$REL" ] && [ ! -L "$IMG" ] || { echo 'REL is not a folder, or REL or IMG is a symlink (Phase B setup)'; exit 1; }
```
Placed after the existing guard and `MAJOR=`/`MINOR=`, before `D="$IMG"`
and the first `git -C "$D/src"`. The symlink line is byte-identical to the
check block's.

### Prose (same chunks as the code they describe)
- Step 6, the sentence before the check block: add that it runs only with
  the Phase B `REL` (or, with `MODE=dry-run`, the dry run's `mktemp -d`
  folder) and stops on a symlinked `REL` or `IMG`.
- Step 6, "Then push. The block checks the clone again ...": add "and that
  `REL` is the release folder of `V` and no symlink" (Q1 A only).
- `## Dry run (QA)` step 3: add that the check block accepts this `REL`
  only with `MODE=dry-run` from the export lines in the same terminal.
  Don't change the export lines (pinned).
- Keep `## Phase B` setup, steps 2-5, 8, R-sections unchanged.

### Alternatives rejected
- Replacing the #90 guard line with a combined one: breaks the #90/#81
  pins (AC5) for no gain.
- Resolving `REL` with `realpath`/`readlink -f` and comparing: not on
  every macOS and Git Bash combination, and it hides a symlink instead of
  refusing it.
- Ownership check (`[ -O "$REL" ]`): works in Git Bash here, but adds a
  platform assumption without covering a case the release-folder equality
  and `chmod 700` don't already cover.

## Files to modify
- `RELEASING.md`: step 6 check block (new guard lines), push block (Q1 A),
  the step 6 prose around both blocks, `## Dry run (QA)` step 3 sentence,
  optional L-3 sentence. Nothing in step 2, R2 (#128) or the reader blocks
  (unless chunk 7 is chosen).
- `apps/sync-server/test/release-files.test.ts`: new `it`s inside
  `describe('REL and IMG guards before rm -rf (#90, ...)')`. Update the file's
  header comment ("starts nothing") if the behavioural test below is added.
  Existing assertions are left as they are.

## Contracts / data model
None. Docker impact: none (same images, same builder; only shell guards
before the clone and the build).

Docs impact: `RELEASING.md` (the change itself). No README, conventions,
self-hosting or ADR change; `docs/roadmap.md` is not edited.

## Risks / edge cases
- A false refusal blocks a real release. The Phase B setup's values must
  pass: the test plan runs the guard with exactly the setup's `REL`/`IMG`.
- `TMPDIR` differs between the dry run's `mktemp` and the check block
  (another terminal). The block refuses with a message naming
  "Dry run (QA)"; re-run its export lines. That is the documented flow anyway.
- `set -euo pipefail`: the `if/else` and `[[ ]] || {}` forms match existing
  lines. `dirname`/`basename` are coreutils, available in Git Bash.
- Windows: `-L` detects native symlinks in Git Bash (MSYS). Junctions may
  not be reported as symlinks. On Windows the profile ACLs are the real
  control (already stated under the setup). Name this as a known limit in
  one clause of the prose, or leave it to the security review.
- Prettier: run `pnpm exec prettier --write RELEASING.md`; the diff must
  stay inside step 6 and the dry run section.
- Merge with #140: hunks are only in step 6, the dry run section and the
  #90 describe block, away from #128's step 2/R2/reader-describe hunks.
  After #140 merges, retarget this PR to `main`.

## Security-sensitive areas
Security-sensitive: yes
- Guards that protect `rm -rf "$D/src"` in step 6's check block (L1, L2).
- Step 6's push block: what the credentialed `docker buildx build --push`
  uses as its build context (Q1).
- Release-procedure secrets handling is unchanged (no token, login, scope
  or builder check is edited unless L-2 is folded in).

## Implementer model
Implementer model: opus
Security-sensitive guards in front of `rm -rf` and the credentialed push,
exact shell semantics under `set -euo pipefail` on Git Bash/Linux/macOS, and
conditional chunks that depend on Gate 2 choices.

## Test plan
Run locally (CI doesn't run on PR branches, ADR 0018). Run
`pnpm --filter @mosherw/sync-system-server exec vitest run test/release-files.test.ts`
on its own (load-flaky suites one at a time), then `pnpm lint`,
`pnpm typecheck`. The whole server suite needs Redis
(`docker run -d --name sync-test-redis -p 6379:6379 redis:7`,
`SYNC_TEST_REDIS_URL=redis://localhost:6379`) if run.

New `it`s in the `REL and IMG guards before rm -rf (#90, ...)` describe,
reusing `blocks`, `at` and `expectInSubshell`:
1. **Check block, hand-set REL (AC1, AC3, AC4):** the check block (the `sh`
   block with `rm -rf "$D/src"`) has, as trimmed lines, the
   `if [ "${MODE:-release}" = dry-run ]; then` line, the `TD=` line, the
   dirname/basename line, `else`, the release-folder line and `fi`, in that
   order. All come after the #90 guard and before `D="$IMG"` and
   `rm -rf "$D/src"`, and `expectInSubshell(check, [...], 'rm -rf "$D/src"')`
   holds. Under Q2 A: the single line instead.
2. **Check block, symlinks (AC2, AC4):** the exact symlink/`-d` line is in
   the check block before `rm -rf "$D/src"`, inside the subshell.
3. **Push block (Q1 A):** the release-folder line and the same symlink
   line are in the push block before `D="$IMG"` and before the first
   `git -C "$D/src"`. The push block has **no** `dry-run` text. The
   symlink line appears exactly twice in step 6.
4. **Behaviour (AC1-AC3), `it.skipIf(process.platform === 'win32')`:**
   extract the check block's lines from the `[[ "$V" =~` line up to (not
   including) `SRC_URL=`, append `echo GUARD-OK`, and run them with
   `execFileSync('bash', ['-c', '( set -euo pipefail\n' + lines + '\n)'])`
   with `HOME` and `TMPDIR` set to two different subfolders of one fresh
   temp folder (e.g. `<tmp>/home` and `<tmp>/t`). **Pitfall, seen in the
   architect's trial run:** if `HOME` is itself a `mktemp -d` folder directly
   under `TMPDIR`, the `REL=$HOME` dry-run case passes, as designed. Cases:
   - Phase B: `REL=$HOME/sync-release-1.0.0` (created), `IMG=$REL/image`,
     `MODE` unset: prints `GUARD-OK` (AC3).
   - Dry run: `REL=$(mktemp -d)` under that `TMPDIR`, `MODE=dry-run`:
     `GUARD-OK` (AC3).
   - `REL=$HOME`, `IMG=$HOME/image`, `MODE` unset: non-zero, no `GUARD-OK`
     (AC1). The same with `MODE=dry-run`: non-zero (Q2 B).
   - `MODE=dry-run` with `REL=$HOME/sync-release-1.0.0`: non-zero (Q2 B).
   - Symlinked `REL` (a symlink to a real folder), and a real `REL` with
     `IMG` a symlink: non-zero (AC2).
   - `REL` not created: non-zero.
   Use `M` = 40 hex chars and `V=1.0.0`. This makes a guard that is present
   but wrong fail, which a text pin can't catch. On Windows, vitest may
   resolve `bash` to WSL's, hence the skip. On Windows run the same cases
   by hand in Git Bash instead (see the manual check below).
5. **Order pin (AC4):** the text pins in 1-3 fail if a line is removed or
   moved after `rm -rf "$D/src"` / the first `git -C "$D/src"`. Check this
   once by moving the symlink line below `rm -rf` locally and seeing the
   test fail, then revert.
6. **AC5:** the existing #90, #81, #82, #91, #108 and #128 tests pass
   unchanged (`git diff` of the test file shows only added lines, apart
   from the header comment).
7. (Chunk 5, optional) one `toContain` pin for the L-3 sentence.

Manual check (Git Bash on Windows, and Linux/macOS if available):
paste the dry run's three export lines with `MODE=dry-run`, then run the
check block's guard part (up to `SRC_URL=`) with `echo ok`: it prints `ok`.
Repeat with `export REL=$HOME IMG=$HOME/image`: it stops with the new
message before any `rm`.

## Implementation chunks
Each chunk is a separate commit with `Refs: #122`. The **Depends on**
column shows which chunks to drop when an option is declined.

| # | Commit | Depends on |
|---|---|---|
| 1 | `fix(release): accept only the release or dry-run REL in step 6 check` (L1 lines, check-block and dry-run prose) | always; text per Q2 (B recommended, A alternative) |
| 2 | `fix(release): refuse a symlinked REL or IMG in step 6 check` (symlink/`-d` line, prose) | always |
| 3 | `fix(release): guard REL and symlinks in the step 6 push block` (push block lines, push prose) | Q1 = A only; drop if Q1 = B |
| 4 | `test(release): pin the step 6 REL and symlink guards` (tests 1-5; test 3 only if chunk 3; test 4's dry-run cases follow Q2) | always |
| 5 | `docs(release): create and push with the same docker context` (L-3 prose, optional pin) | only if L-3 is folded in |
| 6 | `fix(release): re-check the builder image right before the push` (both push blocks; adjusts the #108 count pin, a stated AC5 deviation) | only if L-2 is folded in (not recommended here) |
| 7 | `fix(release): check ignored files in the reader clone` (R3/R4 `--ignored`; adjusts the two #77 pins) | only if R3/R4 is folded in (not recommended here) |

No separate docs chunk: `RELEASING.md` *is* the documentation, and each
chunk updates its own prose.
