# Triage: #200 interactive release scripts (PR #201)

## Round 1

Inputs: QA round 1 (FAIL, 4 blocking findings and 2 unverified hunches),
security code review round 1 (PASS, 2 low advisories). No Copilot review was
requested. Reviewed at `94c2405`.

### Counts
- Findings: 10 (QA finding 2 is split into Q2 and Q2b; QA finding 3 into
  Q3a and Q3b; QA's two hunches are listed as Q5 and Q6)
- Verdicts: 9 REAL, 1 NOISE, 0 UNSURE
- Dispositions: FIX-NOW 6, FOLLOW-UP-NOW 0, FOLLOW-UP-LATER 1, ACCEPT 1,
  DISMISS 1, ASK-USER 1

### Table

| ID | Source | Severity (reported → rated) | Verdict | Disposition | Evidence | Reason |
|---|---|---|---|---|---|---|
| Q1 | QA 1 | blocking → blocking | REAL | FIX-NOW | `release.sh:42` exports `MSYS_NO_PATHCONV=1`; `phase-a.sh:31`, `:135` call host `pnpm`. Here: `MSYS_NO_PATHCONV=1 pnpm --version` → `Cannot find module` (node loader error); `env -u MSYS_NO_PATHCONV pnpm --version` → `10.28.0`. The worktree has `node_modules/.bin/changeset`, so the `pnpm` branch runs. | Phase A (live and dry run) can't run in Git Bash, the maintainer's platform. AC1, AC3, AC10 not met. |
| Q2 | QA 2 | blocking → blocking | REAL | FIX-NOW | `reader.sh:295` runs `mounted-resources.sh` without `IMAGE`, so it rebuilds with `dk build … "$root"` (POSIX `/c/...` path, `mounted-resources.sh:33-35`): `reader-dry.log` ends in `path "/c/Users/…" not found`. I ran the smoke against QA's R3 image: `MSYS_NO_PATHCONV=1 LC_ALL=C IMAGE=sync-reader-check:1.0.0 bash …/mounted-resources.sh` → exit 23 (`curl: (23) client returned ERROR on write`: the exported variable also breaks curl's `-o /c/...` output paths); `IMAGE=sync-reader-check:1.0.0` with `MSYS_NO_PATHCONV` unset → `PASS` (peak 188 MiB). | The reader dry run can't exit 0 in Git Bash. AC3 not met. Passing `IMAGE` alone is not enough. |
| Q2b | QA 2 (cause) | n/a → low | REAL | FOLLOW-UP-LATER | `mounted-resources.sh:24,33-35`: `dk` forces `MSYS_NO_PATHCONV=1` for `docker build … "$root"`, where `$root` comes from `pwd`. Same error as Q2 when it runs on its own in Git Bash without `IMAGE`. | This smoke script was there before #200 and runs standalone. It's outside this issue once Q2 passes `IMAGE`. |
| Q3a | QA 3a | blocking → blocking | REAL | FIX-NOW | `release-sh.test.ts:234` `git switch --quiet -c release-sh-test`. D1 clones the branch `release-sh-test` into the build container's `/src`, so the nested B6/B11 clone already has that branch: `d1b.log:981,1002` status 128, then `:1078` `the build container failed (MODE=check)`, `:1081` `1 !== 0`. | A test bug. D1 (Gate 2 Q1) can never pass. AC16 not met. |
| Q3b | QA 3b | blocking → blocking | REAL | FIX-NOW | `release-sh.test.ts:1845-1855` asserts exit 0 for `phase-b --dry-run` on an unchanged clone of HEAD. `phaseb-dry.log` (end): `release:dry-run: the published tarball differs from this checkout … (#92)`, then `the build container failed (MODE=dry-run)`. Bumping the clone fails on the pinned `release candidate 1.1.0` tests (`phaseb-dry2.log`). | The #92 stop is intended behaviour whenever HEAD's version is already on npm. That's true on every branch except a release PR between Phase A and publish, so the test's expected result is wrong. |
| Q4 | QA 4 | blocking → spec/plan conflict | REAL | ASK-USER | Spec AC (`spec.md:19`) lists "docker build" and "deleting a folder". The approved plan's mapping (`architecture.md:289, 295, 304, 305`: rows 2, 6 check, R2, R3) has no y/N for local builds, and the code follows it: `common.sh:390-391`, `phase-b.sh:336-342`, `reader.sh:155-176`. Each `rm -rf` runs after `release_dir_guard`/`dry_dir_guard` and only removes the script's own subfolders (`out`, `release.bundle`, `src`, `checked`). | The code matches the approved plan but not the spec text. Whether the criterion should be narrowed is a product decision. |
| Q5 | QA hunch 1 | n/a | NOISE | DISMISS | `reader.sh:229-243`: with a fresh `DOCKER_CONFIG`, `docker pull` goes to the `default` context. The digest that is compared comes from `docker buildx imagetools inspect`, which asks the registry, not the engine (`reader.sh:239`). An engine that can't be reached fails closed with `die` (`:238`). | R6 checks that anonymous pulls from the registry work and that the digests match. Which local engine pulls doesn't change the result. |
| Q6 | QA hunch 2 | n/a | REAL | ACCEPT | `phase-b.sh:425-427` writes `step8 done` only if `$REL` still exists; nothing reads `step8` (`grep step8` → that line only). | Dead state key. A resume only repeats step 8's confirmation. Not worth a change. |
| S1 | Security L1 | low → low | REAL | FIX-NOW | `common.sh:486` exports a temp `DOCKER_CONFIG`, then `:495` and `:506` print `$(docker context show)`. Here: the host context is `desktop-linux`; with an empty temp `DOCKER_CONFIG`, plus the copied `contexts/meta`, it prints `default`. | The y/N before the GHCR token names the wrong Docker context (L11 control). It's in scope and a 2-3 line fix. |
| S2 | Security L2 | low → low | REAL | FIX-NOW | `release.sh:33` refusal list has no `GH_REPO`, `GH_HOST` or `BUILDX_BUILDER`; `CDPATH` is never unset (`grep CDPATH scripts/release` → none); `release.sh:161` `cd -P -- "$(dirname …)"`. | Hardening of a control added in this PR (C10). Two lines plus a test case. |

### FIX-NOW details (for `engineer`, fix mode)

- **Q1**: run Phase A's host `pnpm` without the variable:
  `env -u MSYS_NO_PATHCONV pnpm changeset version` (`phase-a.sh:31`) and
  `env -u MSYS_NO_PATHCONV pnpm changeset status` (`phase-a.sh:135`). Keep
  the S6 phase-a test passing (it strips `pnpm changeset`). Add a test that
  fails if Phase A runs `pnpm` with `MSYS_NO_PATHCONV` set. For example, a
  B6-style Phase A dry run whose clone has an executable
  `node_modules/.bin/changeset` and a stub `pnpm` on `PATH` that exits 1 when
  `MSYS_NO_PATHCONV` is set. A static assertion that every host `pnpm` line in
  `phase-a.sh` starts with `env -u MSYS_NO_PATHCONV` is also acceptable.
- **Q2**: in `reader.sh:295`, run the smoke against the image R3 just built
  and checked, with the variable unset:
  `env -u MSYS_NO_PATHCONV IMAGE="sync-reader-check:$RV" bash apps/reader/tools/smoke/mounted-resources.sh || die …`.
  Both parts are needed (see the evidence). Update `RELEASING.md:798-800`:
  the smoke now runs against R3's `sync-reader-check:X.Y.Z` image instead of
  building one. Then run `bash scripts/release/release.sh reader --dry-run`
  in Git Bash and report the exit code.
- **Q3a**: in `cloneWithScripts` (`release-sh.test.ts:234`), use
  `git switch --quiet -C release-sh-test` (create or reset), so a clone that
  already has the branch works.
- **Q3b**: in D1 (`release-sh.test.ts:1845-1855`), keep `reader --dry-run`
  at exit 0. Accept `phase-b --dry-run` when it exits 0, **or** when it exits
  1 and its output contains both `the published tarball differs from this
  checkout` (the #92 stop, which comes after install, audit, lint,
  typecheck, test, build and smoke in `common.sh:407-417`) and
  `the build container failed (MODE=dry-run)`. Fail on any other result.
  Then run D1 for real
  (`RELEASE_SH_BASH_TESTS=1 RELEASE_DRY_RUN_DOCKER=1 node --test --test-name-pattern=D1 scripts/release/release-sh.test.ts`,
  Git Bash, Docker) and report the result. Fixes Q2 and Q3a are needed for
  its reader leg too.
- **S1**: in `push_image`, read the host context before the temporary
  config is exported (for example
  `local HOST_CTX; HOST_CTX="$(docker context show)" || die …` before
  `common.sh:486`) and show `$HOST_CTX` in the GHCR y/N text (`:495`) and in
  the line before the Docker Hub prompt (`:506`). Showing the `sync-release`
  builder's endpoint as well is optional.
- **S2**: add `GH_REPO GH_HOST BUILDX_BUILDER` to the C10 loop in
  `release.sh:33`. Add `unset CDPATH` next to the `IFS` reset
  (`release.sh:40`). Extend B9 with one of the new names (a live run refuses
  it).

### Follow-up groups (drafts for `pm`)

1. **later**: `fix(reader): build the mounted-folder smoke image from a Windows path in Git Bash`
   - Problem: `apps/reader/tools/smoke/mounted-resources.sh` without `IMAGE`
     passes the POSIX repo root to `docker build` with `MSYS_NO_PATHCONV=1`,
     so the standalone smoke fails in Git Bash (`path "/c/…" not found`).
   - Findings: Q2b (PR #201 triage round 1).
   - Acceptance criteria:
     - `bash apps/reader/tools/smoke/mounted-resources.sh` (no `IMAGE`)
       builds the image and ends in `PASS` in Git Bash on Windows.
     - The build context and `-f` path go through `cygpath -m` when
       `cygpath` exists; nothing changes on Linux.

### ASK-USER

- **Q4**: The spec says every docker build and every folder deletion asks
  y/N. The approved plan and the code ask y/N before tags, pushes, publishes,
  tokens, releases and removing the release folder. They don't ask before the
  local check builds (step 2 build container, step 6 check build, R2, R3) or
  before clearing the script's own subfolders inside the guarded release
  folder. These builds also run in the dry run, which can't prompt (ADR 0036).
  Which do you want?
  - (a) Narrow the spec (recommended): y/N applies to changes outside the
    machine (tag/push, image push, publish, token use, release creation) and
    to removing the release folder. Local, credential-free check builds and
    the script's own scratch subfolders don't need one. Only `spec.md` changes.
  - (b) Add a y/N in live runs before step 2, the step 6 check, R2 and R3
    builds and their subfolder clean-up (about 5 `confirm` lines plus test
    updates). Dry runs stay unprompted.

## Round 2

Inputs: QA round 2 (PASS, 1 advisory, 1 unverified hunch), security code
review round 2 (PASS, no findings, 1 unverified hunch). No Copilot review
(`@copilot` is not available on this repo). Reviewed at `f5a6850`. Fix diff
since round 1: `2ded503..2c63098` plus the spec change `61a8253`. Docker was
down, so the Docker-backed dry runs and D1 rest on the engineer's results at
`b3855c5` and `9aa552d` (QA re-ran everything else).

### Counts
- Findings: 3 (QA advisory Q7, QA hunch Q8, security hunch S3)
- Verdicts: 2 REAL, 1 NOISE, 0 UNSURE
- Dispositions: FIX-NOW 0, FOLLOW-UP-NOW 0, FOLLOW-UP-LATER 1, ACCEPT 1,
  DISMISS 1, ASK-USER 0

### Table

| ID | Source | Severity (reported → rated) | Verdict | Disposition | Evidence | Reason |
|---|---|---|---|---|---|---|
| Q7 | QA r2 advisory | advisory → low | REAL | FOLLOW-UP-LATER | `RELEASING.md:191-192` "Every tag, push, publish, login, release and folder removal waits for a `[y/N]`". Unprompted `rm -rf` of the script's own subfolders: `common.sh:391`, `phase-b.sh:337`, `reader.sh:156` (`rm -rf "$D/src" "$D/checked"`). Narrowed AC: `spec.md:19`. `git blame -L 189,193 RELEASING.md` → all `b90c2e97` (2026-12-11, before round 1). | The doc overstates the prompts against the narrowed AC. Wording only, behaviour is correct. The text predates the fix diff, so under the no-ping-pong rule it can't be FIX-NOW in round 2. |
| Q8 | QA r2 hunch | n/a → low | REAL | ACCEPT | `reader.sh:297` runs `apps/reader/tools/smoke/mounted-resources.sh` from the current checkout; the image comes from R3's fresh clone of `HEAD` (`reader.sh:156-163`). `reader.sh:275` already prints `note: uncommitted changes are not in the dry run`. The live path never runs the smoke (`grep mounted-resources scripts/release/sh/*.sh` → only `reader.sh:297`, inside `reader_dry_run`). | Dry run only. An uncommitted smoke edit can only make the check stricter or looser for a local run, never a release. Running the working-copy smoke also helps test smoke edits. Not worth a change. |
| S3 | Security r2 hunch | n/a | NOISE | DISMISS | `release.sh:33` refuses `GH_REPO`/`GH_HOST` (the target-redirect names). `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` only choose *which account* `gh` acts as; `gh` calls (`phase-a.sh:108`, `phase-b.sh:410-416`, `reader.sh:108,117,219-225`) still target this repo, and a different account without write access just fails. The "token never from the environment" rule (RELEASING.md:193-194) covers the npm/registry tokens the script reads itself, not `gh`'s own auth (`gh auth status`, `phase-a.sh:108`). | Out of the C10 threat model (redirection of the target, not the maintainer's choice of credential). Security itself found no harmful path. |

### Follow-up groups (drafts for `pm`; all rounds, max 3)

1. **later** (round 1): `fix(reader): build the mounted-folder smoke image from a Windows path in Git Bash` -> #211
   (unchanged from round 1; findings Q2b).
2. **later** (round 2): `docs(release): match RELEASING.md's y/N summary to the narrowed criterion` -> #212
   - Problem: `RELEASING.md:191-192` says every "folder removal" waits for a
     `[y/N]`, but since `61a8253` the criterion (and the code) only prompts
     before changes outside the machine and before removing the release
     folder itself; local check builds and the script's own scratch
     subfolders run unprompted.
   - Findings: Q7 (PR #201 triage round 2).
   - Acceptance criteria:
     - RELEASING.md says "removing the release folder" instead of "folder
       removal" and states that local check builds (step 2, step 6 check,
       R2, R3) and the script's own scratch subfolders run without a prompt.
     - `pnpm lint` passes.
   - Note: a two-line doc change; if an engineer pass on PR #201 happens
     anyway (for example when it is retargeted to `main`), it can be folded
     in there instead of a separate PR.

### ASK-USER

None.
