# Architecture: interactive release scripts (#200)

Spec: [spec.md](spec.md). Path: full. Branch `feat/200-interactive-release-scripts`,
stacked on `chore/devops-agent` (PR #199); the draft PR targets that branch and is
retargeted to `main` after #199 merges.

## Repo layout

- Layout: **monorepo** (pnpm workspace, no submodules, `git submodule status` empty).
  One issue, one branch, one PR.
- Touched areas:

| Path | What | Checks |
|---|---|---|
| `scripts/release/` (new `release.sh`, `sh/*.sh`, `release-sh.test.ts`) | The release scripts and their node:test tests | root `pnpm lint` (eslint over `scripts`, prettier, links), `pnpm typecheck` (`tsc -p scripts`), `pnpm test` (`node --test "scripts/release/*.test.ts"`) |
| `apps/sync-server/test/release-files.test.ts` | The guard tests of the release code, migrated from `RELEASING.md` blocks to the script | `pnpm --filter @mosherw/sync-system-server test` |
| `RELEASING.md`, `docs/conventions.md`, `docs/decisions/0036`, `0037`, `.claude/skills/release/SKILL.md`, `README.md` | Docs | `pnpm lint` (prettier, `check-links.ts`) |

No other repo is involved. Docker images, compose files and Dockerfiles are not changed.

## Decisions

Two ADRs, both `Proposed`, recommendation in each:

- [ADR 0036](../../decisions/0036-release-script-dry-run-without-a-terminal.md):
  live runs refuse without a terminal on stdin; `--dry-run` runs with or without
  one, never reaches a token prompt or a state change, and auto-answers only the
  informational questions of credential-free checks. **Recommended: option 2.**
  (Needed because "no TTY fails" and "QA/tests run the dry run" conflict.)
- [ADR 0037](../../decisions/0037-node-image-bump-entry-in-release-script.md):
  the Node image bump gets a narrow `release.sh image-bump-build` subcommand
  (step 2 with `MODE=image-bump`, mktemp folder only), and every image pin moves
  to `scripts/release/sh/pins.sh`, which the bump's `PIN()` reads.
  **Recommended: option 2.**

Everything else was decided at Gate 1 (spec "Decisions (Gate 1)").

## Approach

**Lift, don't rewrite.** Each `RELEASING.md` block becomes one bash function whose
body is the block, nearly verbatim: same `( set -euo pipefail ... )` subshell
(written as a subshell function `name() ( ... )`), same guards, same `trap ... EXIT`
cleanups, same `read -rs` lines, same token handling. What changes around the
bodies:

- Inputs come from validated arguments and the state file, never from leftover
  shell variables: `release.sh` `unset`s `V PR M REL IMG REF MODE SRC_URL RV RM
  ACCEPT_UNFIXED` before anything, then sets them itself.
- Every state change is preceded by a y/N `confirm` (default No), and every
  state-changing or credential function starts with `require_live`.
- Completed steps are written to a `key=value` state file, so a rerun offers to
  resume.
- Images come from `sh/pins.sh` only.
- Shared code exists once: the step 2 build (packages release, reader R2, image
  bump), the pinned-builder check, and the registry push (step 6 and R4 were two
  near-identical blocks; now one `push_image` function, with the stricter of the
  two token checks, the `ghp_` prefix, applied to both).

Keeping the bodies verbatim keeps the existing guard tests meaningful: most of
them keep their exact line and order assertions and only change *where* they read
the code from (see "Test migration").

**Alternatives rejected**

- *Rewrite the flow in TypeScript run on the host:* Gate 1 decision 7 (pure bash
  operator flow); it would also run project code with `node` on the host that
  holds the tokens.
- *Keep the blocks in `RELEASING.md` and have the script extract and run them:*
  executing code parsed out of Markdown is fragile and hides what runs; Gate 1
  decision 6 makes the scripts the source.
- *One monolithic `release.sh`:* about 1500 lines; split into sourced files per
  subcommand so reviewers and tests can address each part. Still one entry point
  (Gate 1 decision 1).

## Files to create / modify

Create:

- `scripts/release/release.sh`: the entry point. `#!/usr/bin/env bash`,
  `set -euo pipefail`, refuses xtrace, `export MSYS_NO_PATHCONV=1`, unsets the
  inherited names, parses arguments, checks the terminal rule (ADR 0036), sources
  `sh/*.sh` by fixed names from its own directory (refusing symlinks), dispatches.
- `scripts/release/sh/pins.sh`: `NODE_IMAGE`, `REDIS_IMAGE`, `GITLEAKS_IMAGE`,
  `BUILDKIT_IMAGE`, one `NAME='image:tag@sha256:<64 hex>'` line each, then
  `readonly`. The values are today's pins, unchanged.
- `scripts/release/sh/common.sh`: output and prompts (`say`, `skip`, `die`,
  `confirm`, `require_tty`, `require_live`, `refuse_xtrace`), `host_path`
  (`cygpath -m`), `check_version`, folder guards (`release_dir_guard`,
  `dry_dir_guard`, `remove_release_dir`), the state file (`state_load`,
  `state_get`, `state_set`, `state_done`), `require_clean_head <commit>`,
  `check_release_builder`, `ensure_release_builder`, `build_container`
  (old step 2 body), `push_image` (old step 6 / R4 push body).
- `scripts/release/sh/phase-a.sh`: `phase_a_main` and its steps.
- `scripts/release/sh/phase-b.sh`: `phase_b_main`, `phase_b_dry_run`,
  `step_0_first_release`, `step_0_secret_scan`, `step_1_tag`, `step_2_build`,
  `step_3_npm_token`, `step_4_publish`, `step_4_no_container_left`,
  `step_5_revoke`, `step_5_verify_registry`, `step_6_check_image`,
  `step_6_push_image`, `step_6_after_push`, `step_7_release`,
  `step_8_after_release`, `image_bump_build`.
- `scripts/release/sh/reader.sh`: `reader_main`, `reader_dry_run`,
  `r0_first_release`, `r1_tag`, `r2_checks`, `r3_check_image`, `r4_push_image`,
  `r5_release`, `r6_after_release`, `r6_anonymous_pull`; `READER_BLOCKERS="27 28"`
  (today's list; edited by PR as before).
- `scripts/release/release-sh.test.ts`: static and behavioural tests of the
  scripts (node:test, the `scripts/release/*.test.ts` style).
- `scripts/release/test-fixtures/stub-bin/` (`docker`, `gh`, `curl`): stub
  commands for the behavioural tests; they log their argv to a file and answer
  with fixtures. Test-only, never on the release `PATH`.
- `docs/decisions/0036-...md`, `docs/decisions/0037-...md` (this commit).

Modify:

- `apps/sync-server/test/release-files.test.ts`: code assertions read the script
  functions; prose assertions keep reading `RELEASING.md` (see "Test migration").
- `RELEASING.md`: blocks replaced by "run `release.sh ...`, it does ..."; headings
  and anchors kept; new "Running the script" and "Manual recovery" sections;
  "Resume in another terminal" describes the state file.
- `docs/conventions.md`: release rows mention `release.sh`; ADR 0036/0037 rows;
  next free ADR number.
- `.claude/skills/release/SKILL.md`: the script is the entry point; pins in
  `pins.sh`; the BuildKit rule ("identical in every `buildx create` and `BK=`")
  becomes "one `BUILDKIT_IMAGE` in `pins.sh`".
- `README.md`: the Releasing row names `scripts/release/release.sh`.
- `package.json` (root): optional script alias `"release": "bash scripts/release/release.sh"`
  is **not** added: `pnpm` would run the script through `pnpm run` and the
  terminal check would depend on pnpm's stdin handling. Not changed.

## CLI contract

```
bash scripts/release/release.sh phase-a [--dry-run]
bash scripts/release/release.sh phase-b --version X.Y.Z [--pr N] [--dry-run]
bash scripts/release/release.sh reader  --version X.Y.Z [--commit <40 hex>] [--accept-unfixed N[,N...]] [--dry-run]
bash scripts/release/release.sh image-bump-build --ref <ref> --commit <40 hex> --dir <mktemp -d folder>
bash scripts/release/release.sh --help
```

- Run from the repo root, in bash (Git Bash on Windows). No secret is ever an
  argument; no environment variable changes behaviour (the inherited names are
  unset).
- `--version` is checked with the strict `^[0-9]+\.[0-9]+\.[0-9]+$` before any
  path is built. In a dry run it is optional and read from the version files at
  `HEAD` (all four package versions must agree; the reader's three files must agree).
- `--pr` is `^[1-9][0-9]*$`. Without it, `phase-b` prints the "Which PR" list
  (`gh pr list --state merged --base main ...`) and asks for the number.
- Exit codes: `0` done (or clean dry run), `1` a check failed or the maintainer
  said No, `2` usage error. Every stop prints which check failed.
- Live runs: stdin must be a terminal (`[ -t 0 ]`), else
  `release.sh: a live release needs a terminal (run it yourself in Git Bash); for QA use --dry-run`, exit 1, before any check.
- xtrace: if `$-` contains `x` (for example `bash -x release.sh` or `SHELLOPTS`
  with `xtrace`), it stops at once with `release.sh: never run with -x (it would print tokens)`.

### Preconditions of a live run

- `phase-b`: clean tree (`git status --porcelain` empty); `git fetch origin`;
  `M` = merge commit of `--pr`; `M` on `origin/main`; the four `package.json`
  at `V` in `M`; **`HEAD` = `M`**, so the script that runs is the reviewed,
  released code. Each failed check is named (spec AC "refuses to start ...
  prints which check failed").
- `reader`: clean tree; `git fetch origin`; `RM` = `--commit` or `origin/main`;
  the R1 checks; **`HEAD` = `RM`**.
- `phase-a`: clean tree; not on `main`/the default branch; not detached; the
  branch name is shown and confirmed y/N.
- `image-bump-build`: clean tree; `HEAD` = `--commit`; `--dir` passes the
  dry-run folder guard.

## State file contract

- Server: `$HOME/sync-release-$V/state`. Reader: `$HOME/sync-release-reader-$RV/state`
  (Gate 1 decision 4: the reader gets its own fixed folder, replacing today's
  `mktemp -d` `REL`/`IMG`; its image clone is `$HOME/sync-release-reader-$RV/image`).
  `V`/`RV` pass the strict regex first, so `sync-release-reader-...` can never
  equal a server folder.
- The folder: created with `mkdir -p` + `chmod 700`; must be a directory and not
  a symlink (same guards as today's Phase B setup). The file: regular, not a
  symlink, `umask 077` (mode 600), written atomically (`state.tmp` in the same
  folder, then `mv`).
- Format: LF lines `key=value`; no quotes, spaces or comments. **Never `source`d.**
  `state_load` reads line by line, requires `^[a-z0-9_]+=[A-Za-z0-9._:@-]*$`,
  accepts only the keys below, validates each value, and stops on any other line
  (the file is advisory: a damaged file stops the run and the maintainer decides).
- Keys (value format):

| Key | Server | Reader | Value |
|---|---|---|---|
| `kind` | `server` | `reader` | literal |
| `version` | `V` | `RV` | strict semver, must equal `--version` |
| `pr` | yes | no | `^[1-9][0-9]*$`, must equal `--pr` if given |
| `commit` | `M` | `RM` | 40 hex |
| `step0` ... `step8` / `r0` ... `r6` | yes / yes | | `done` |
| `step5_revoked` | yes | | `confirmed` |
| `step6_check`, `step6_push`, `step6_revoked` | yes | | `done` / `confirmed` |
| `r4_revoked` | | yes | `confirmed` |
| `image_digest` | yes | yes | `sha256:[0-9a-f]{64}` (manifest list, after the push) |
| `updated` | yes | yes | UTC `YYYY-MM-DDTHH:MM:SSZ` |

- No secret is ever written: no token, no `.npmrc`, no `DOCKER_CONFIG`. A test
  checks that no token variable reaches `state_set` or a redirection.
- The integrity lines stay where they are today (`$REL/out/INTEGRITY.txt`), not
  in the state file.
- Resume: on start, if the state exists, the script prints the done steps and
  asks "Resume at step N? [y/N]"; No exits (restarting means removing the folder
  by step 8 or by hand). The state is advisory; each step re-checks reality
  before acting: the tag on origin (step 1/R1 is never re-run: `M` is taken from
  `refs/tags/v$V^{commit}` and must equal `commit` and `HEAD`), `npm view`
  (step 4 skips published packages, as today), `gh release view` (step 7/R5).
  A step marked done that published something (1, 4, 6 push, 7, R1, R4, R5) is
  never re-run without an explicit y/N, default No.
- Phase A keeps no state: every step is idempotent and re-derived from git
  (pending changesets, bumped versions, the version commit).
- Dry runs write their state (if any) only under their own `mktemp -d` folder,
  which they remove on exit.

## Mapping: every RELEASING.md block to a script step

| RELEASING.md block | Function | Live run | Dry run |
|---|---|---|---|
| Before you start: `NODE_IMAGE` / `GITLEAKS_IMAGE` lines; BuildKit reference | `sh/pins.sh` | sourced | sourced |
| Node bump: `REL`/`OLD_M` setup + "run the step 2 block" (x3) | `image_bump_build` via `release.sh image-bump-build` (ADR 0037) | step 2 body, `MODE=image-bump`, into `--dir` | n/a |
| Node bump: `same-content.ts` block | stays in `RELEASING.md` (not duplicated by any script); `PIN()` reads `scripts/release/sh/pins.sh` | | |
| Phase A 1-3 (prose: changeset, `pnpm changeset version`, commit, dry run) | `phase_a_main` | checks branch + clean tree; lists `.changeset/*.md` (stops if none); y/N `pnpm changeset version`; shows `git diff --stat` and the four versions (must agree); y/N commit `chore(release): version packages for X.Y.Z`; y/N run the Phase B dry run on this branch; y/N `git push -u origin <branch>` (refuses `main`); reports the PR read-only | checks + `pnpm changeset status`; skips version, commit, push; reports the PR |
| Phase A: PR state (new) | `phase_a_pr_status` | `gh pr view <branch> --json number,state,isDraft,mergeable,reviewDecision,statusCheckRollup`, printed; never waits for Copilot, never merges, approves or closes | same (skipped with a note if `gh` is not logged in) |
| Phase B setup (`unset`, `V`, `PR`, `REL`, `IMG`, `mkdir`/`chmod 700`) | `phase_b_main` | args, `release_dir_guard`, state init | `REL="$(mktemp -d)"`, `IMG="$REL/image"`, `REF` = branch, `M` = `HEAD` |
| Which PR: `gh pr list ...` | `phase_b_main` | printed when `--pr` is missing | not used |
| Resume in another terminal: `export M=...` + check | `phase_b_main` resume path | replaced by the state file (above) | n/a |
| 0. gitleaks scan block (+ checklist prose) | `step_0_first_release`, `step_0_secret_scan` | asks "first release?" y/N (default No); if yes, each checklist item confirmed, then the scan | scan skipped (printed) |
| 1. Tag block | `step_1_tag` | body as today; y/N before `git tag -a` + `git push origin "v$V"`; `commit` saved | skipped: prints the tag it would make |
| 2. Build container block | `build_container` (common), called by `step_2_build` | `MODE=release`, `REF=v$V` | `MODE=dry-run`, `REF` = branch |
| 3. npm token (prose) | `step_3_npm_token` | prints the token rules (short), waits for Enter | skipped |
| 4. Publish block | `step_4_publish` | body as today (checks before the token, `read -rs`, stdin into mode-600 `.npmrc`, publish, `trap` cleanup); y/N before the token prompt | pre-token checks run; then `[dry run] skipped: npm token and publish`; cleanup |
| 4. `docker ps -a --filter name=sync-release-publish` | `step_4_no_container_left` | run automatically after step 4; must list nothing | same |
| 5. Revoke (prose) + verify block | `step_5_revoke`, `step_5_verify_registry` | asks "revoked `sync-system-release-vX.Y.Z` and the page lists no token? type yes"; then the anonymous verify body as today | skipped |
| 6. Builder create (prose `docker buildx create ...`) | `ensure_release_builder` | if missing or not pinned: y/N `docker buildx rm` / `create` with `$BUILDKIT_IMAGE` | builder not touched (check block uses `--load` on the current builder, as today) |
| 6. Check block | `step_6_check_image` | body as today (`REL` guard, re-clone, `/health`) | body as today with `MODE=dry-run`, `SRC_URL=file://...` (`cygpath -m`) |
| 6. Credential helper `list` before the push (prose) | `step_6_push_image` | prints the platform's `docker-credential-* list` and waits for Enter | skipped |
| 6. Push block | `push_image server` via `step_6_push_image` | body as today; y/N before the first token prompt; digest saved | skipped |
| 6. After the push (prose: helper lists, revoke both tokens, `docker buildx use default`) | `step_6_after_push` | prints the lists again, "type yes" for the revocation, y/N switch back the builder | skipped |
| 7. Notes + `gh release create` | `step_7_release` | writes `$REL/notes.md` from `git show "$M:apps/sync-server/CHANGELOG.md"` (the `## V` section), the three integrity lines and the digest; shows it; y/N `gh release create "v$V" --verify-tag --title "v$V" --notes-file ...` (`--verify-tag` is new: the tag must already be on origin) | writes the draft in the dry-run folder, skips the release |
| 8. Remove folder block | `step_8_after_release` / `remove_release_dir` | first-release reminders; asks for the token pages; y/N remove `$REL` with today's guards | removes only its own mktemp folder |
| Reader setup (`RV`, `REL`/`IMG` mktemp) | `reader_main` | `$HOME/sync-release-reader-$RV` + `image/` (fixed, guarded) | `mktemp -d` |
| R0 (prose) | `r0_first_release` | "first reader release?" y/N, items confirmed | skipped |
| R1 tag block (blockers, version files, tag) | `r1_tag` | body as today; `--accept-unfixed` replaces `ACCEPT_UNFIXED`; y/N before tag + push | version-file checks at `HEAD` run; blockers (`gh`) and tag skipped |
| R2 (step 2 with `MODE=check`) | `r2_checks` → `build_container check` | `REF=reader-v$RV` | `REF` = branch |
| R3 check block | `r3_check_image` | body as today | body as today, `SRC_URL=file://...` |
| R4 push block | `push_image reader` via `r4_push_image` | body as today (`$IMG/checked` guard); y/N before the first token prompt; digest saved; then the revoke confirmation as step 6 | skipped |
| R5 notes + `gh release create ... --verify-tag --latest=false` | `r5_release` | notes from `apps/reader/CHANGELOG.md` at `RM` + digest; y/N create | draft only |
| R6 anonymous pull block + checklist | `r6_anonymous_pull`, `r6_after_release` | body as today; digests compared with `image_digest`; y/N remove the reader folder; y/N switch back the builder | skipped |
| Reader dry run (QA) setup + R3 + `mounted-resources.sh` | `reader_dry_run` | n/a | R1 file checks, R2 `MODE=check`, R3, then `bash apps/reader/tools/smoke/mounted-resources.sh` |
| Dry run (QA) setup + steps 2, 4 (to the prompt), 6 check | `phase_b_dry_run` | n/a | as in the rows above |

## Credential handling per step

| Step | Credential | Where it lives | Handling |
|---|---|---|---|
| Phase A | git login (host, for `push` of the release branch); `gh` login (read-only PR view) | host | normal host config; no token prompt |
| 0 scan | none | gitleaks container: `--network none`, repo `:ro`, no env | unchanged |
| 1 / R1 | git login, `gh` (read) | host | unchanged; only `git push origin <one tag>` |
| 2 / R2 / image bump | **none** | build container | unchanged; the bundle has no remote |
| 4 | npm token | host variable inside the `step_4_publish` subshell for one statement, then the publish container's mode-600 `/root/.npmrc` | `read -rs` after every check; `case npm_*`; `printf ... \| docker exec -i`; `unset`; `trap` logs out and removes the container on every exit; the publish container runs no project code |
| 5 verify / R6 pull | none | anonymous containers / temp `DOCKER_CONFIG` | unchanged |
| 6 push / R4 | GHCR classic token, Docker Hub token | host variable `T` inside `push_image`'s subshell, then the temporary `DOCKER_CONFIG` (`mktemp -d`, never under `$REL`) | `read -rs`; `ghp_` prefix (now for R4 too); scopes checked on stdin; `--password-stdin`; `unset T`; `trap` logs out of both and removes the config; builder checked before the prompt and before the build |
| 7 / R5 | `gh` login | host | `gh release create --verify-tag` |

Rules every function follows (and the static tests check): tokens only at a
`read -rs` prompt inside a `name() ( ... )` subshell whose `trap ... EXIT` is set
before the prompt; never in an argument, an environment variable of a command, a
file under the repo or `$REL`, the state file, or output; no `-x` anywhere; no
`node`, `pnpm` or `npx` on the host in `phase-b`, `reader` or `image-bump-build`
(project code runs only in the build container).

## Data model, contracts, Docker

- Data model changes: none (no database). The state file contract is above.
- API / realtime contracts: none. The CLI contract is above.
- `Docker impact: none` to images, Dockerfiles and compose files. The scripts run
  the same containers with the same pins as the blocks.

## Docs impact

- `RELEASING.md`: rewritten around the script (headings and anchors kept, since
  other docs link `#dry-run-qa`, `#reader-image-release`, `#the-reading-app` in
  versioning.md and others; `check-links.ts` guards this). Kept as prose: the rule,
  before-you-start, token creation (steps 3, 6, R4), revocation, credential helper
  checks, first-release checklists, residual risk, known limits, the Node and
  BuildKit bump procedures. New: "Running the script" (Git Bash, from the repo
  root at the released commit, subcommands, `--dry-run`, resume) and "Manual
  recovery" (short: rerun to resume; remove a stuck `sync-release-*` container;
  revoke tokens; `docker buildx use default`; what to do if the state file is
  damaged).
- `docs/conventions.md`, `README.md`, `.claude/skills/release/SKILL.md`,
  ADR 0036/0037 (accepted in chunk 1).

## Test migration (release-files.test.ts)

`release-files.test.ts` parses `RELEASING.md` today. Principle: **no assertion is
dropped without a replacement.** Code assertions read the script; prose assertions
keep reading `RELEASING.md`.

New helpers in the test file:

- `script` = the text of `release.sh` + `sh/*.sh` (replaces `shell`, "all sh blocks").
- `fn(name)` = the lines of the subshell function `name() (` up to its closing `)`
  at column 0 (replaces `step(...)`'s code block and `blocks(...)`); it fails if
  the function is missing or not a subshell function.
- `step(heading)` stays for prose.

| Test group (today) | Reads after the change |
|---|---|
| never `npm login`/`--otp`/workspace publish; `npm publish` lines with `--access public --ignore-scripts` | `script` + `RELEASING.md` (bans on both) |
| tarballs checked before the token; token over stdin; pasted-token check; trap removes the publish container; failure-tolerant traps; `npm whoami` | `fn('step_4_publish')`, `fn('step_4_no_container_left')`; "Paste only the first block below" becomes "the script runs the `docker ps` check itself" |
| registry verify after revocation | `fn('step_5_verify_registry')`; the "revoke first" order: `fn('step_5_revoke')` is called before `step_5_verify_registry` in `phase_b_main` |
| pins (Node, gitleaks, BuildKit, Redis) | `sh/pins.sh` is the only file with `@sha256:` in `scripts/release/**/*.sh`; `RELEASING.md` code holds no digest; same tag+digest regexes as today; `PIN()` in the bump block reads `pins.sh` |
| gitleaks scan (`--network none`, `:ro`, `--redact`, no env) | `fn('step_0_secret_scan')` |
| tag only on the host from the verified merge commit; exactly two `git tag -a` | `fn('step_1_tag')`, `fn('r1_tag')`; count over `script` |
| step 2 bundle/HEAD/clean checks, `MODE` allow-list, check/dry-run/release branches, image-bump C7/C8 | `fn('build_container')` (same assertions); "only the bump sets image-bump" becomes: `image-bump` only in `fn('image_bump_build')`, `fn('build_container')` and the doc's bump bullets / known limits |
| Phase B setup guards (#90 control 1) | `phase_b_main`'s `V` check before any `REL`/`IMG` assignment, `release_dir_guard` body (same guard lines) |
| step 6 REL/IMG/symlink guards (#122), dry-run branch; executed guard test (`skipIf win32`) | `fn('step_6_check_image')` / `fn('push_image')` for order; the executed test sources `common.sh` and calls `release_dir_guard` / `dry_dir_guard` with the same `ok`/`refused` table |
| step 8 removal guards (#90 control 3) | `fn('remove_release_dir')` |
| temp `DOCKER_CONFIG` never under `$REL`; re-clone and re-check before push | `fn('push_image')`, `fn('step_6_check_image')`, `fn('r3_check_image')` |
| resume sets `M` from the tag (#81 L5) | `fn('phase_b_main')` resume path (`refs/tags/v$V^{commit}`, 40-hex, ancestor of `origin/main`, equals `commit` and `HEAD`); prose: "never runs step 1 again", "new token" |
| bash only, PowerShell notes (#81 AC1) | prose in "Running the script" (bash, how to start Git Bash from PowerShell, "Paste a token only right after its token prompt is visible", history cleanup) |
| GHCR classic token, prefix and scope checks (#81, #82) | `fn('push_image')` (one copy; prompt text unified); the `$T` usage allow-list runs over `script` |
| pinned builder: create line, checks before the prompt and before the build, two pushes only on `--builder sync-release` (#82, #108, #145) | `fn('check_release_builder')` holds the check lines once; `fn('push_image')` calls it (with bootstrap) before the first `read -rs` and (without) right after the last `unset T`, directly before `docker buildx build`; exactly one `--push` line in `script`, on `--builder sync-release`; `fn('ensure_release_builder')` creates with `image=$BUILDKIT_IMAGE` |
| reader: blockers, tag, check image, push, scopes, `--verify-tag --latest=false`, anonymous pull, dry run, `MODE=check` | `fn('r1_tag')`, `fn('r3_check_image')`, `fn('push_image')`, `fn('r5_release')`, `fn('r6_anonymous_pull')`, `fn('reader_dry_run')`, `fn('r2_checks')` |
| reader folders in mktemp (#101) | **changed by Gate 1 decision 4**: the live reader folder is `$HOME/sync-release-reader-$RV` with the same guards as the server (strict `RV`, no symlink, exact path before `rm -rf`); the dry run keeps `mktemp -d`. Test rewritten accordingly. |
| prose-only tests (ownership checklist, npm settings, 1 day expiry, clipboard, residual risk, known limits, pnpmfile, reproducibility, Which PR, index.docker.io, release notes contents) | `RELEASING.md`, unchanged or with the wording the rewrite keeps; release-notes contents also checked in `fn('step_7_release')` (`sha512-`, `sha256:`) |

The license, metadata, changesets and release-candidate groups do not read the
blocks and stay as they are.

## Test plan (mapped to acceptance criteria)

New `scripts/release/release-sh.test.ts` (node:test):

Static (always, also in the build container):

- S1 (AC bash only): every `scripts/release/**/*.sh` starts with
  `#!/usr/bin/env bash`; `release.sh` has `set -euo pipefail` and
  `export MSYS_NO_PATHCONV=1` before the first command; no `set -x`,
  `-o xtrace`, `bash -x`, `BASH_XTRACEFD` anywhere; `release.sh` refuses `x`
  in `$-`.
- S2 (AC credentials): `read -rs` only in `step_4_publish` and `push_image`; each
  is a subshell function that calls `require_live` first and sets `trap ... EXIT`
  before the prompt; `NPM_TOKEN`/`T` only in the allow-listed line shapes
  (case match, `printf ... |` into `docker exec -i` / `docker login
  --password-stdin` / the scope check's stdin header), never in argv, `echo`,
  a redirection to a file, `state_set`, or `export`.
- S3 (AC y/N + dry run): each forbidden command (`git tag -a`, `git push`,
  `docker login`, `--push`, `npm publish`, `gh release create`, `rm -rf`,
  `docker buildx create`/`rm`) appears only in an allow-listed function that calls
  `require_live` (except `rm -rf` of the dry-run folder / clone, guarded) and has a
  `confirm` before it; `gh pr merge`, `gh pr review`, `gh pr close`,
  `gh issue close` appear nowhere.
- S4 (AC pins): `@sha256:` only in `pins.sh`; each pin `name:tag@sha256:<64>`;
  no `latest`, no unpinned `image=`.
- S5 (AC state): the state file is never `source`d or `.`-ed; `state_load`
  holds the key allow-list and the line regex.
- S6 (AC host runs no project code): no `node`, `pnpm`, `npx` outside
  `docker run|exec|create` lines in `phase-b.sh`, `reader.sh`, `common.sh`
  (phase-a.sh is allowed `pnpm changeset`).

Behavioural (bash; `it.skip` on `win32` like the existing guard test, since
`bash` there can be WSL's; run by hand in Git Bash during QA):

- B1 (AC no TTY): `release.sh phase-b --version 1.0.0 --pr 1 </dev/null` exits 1
  with the terminal message and calls no stub.
- B2 (AC `-x`): `bash -x release.sh ...` and `SHELLOPTS=xtrace` both refused
  before anything runs.
- B3: bad `--version` (`1/../..`, `1.0`, `v1.0.0`, `1.0.0\n`), bad `--pr`, unknown
  option, unknown subcommand: exit 2, nothing created under `HOME`.
- B4 (AC state): `state_load` refuses unknown keys, bad values, a symlinked
  state file or folder, CRLF, and a value like `$(touch pwned)` (the marker
  file is never created); a valid file resumes at the next step; `state_set`
  writes mode 600 atomically.
- B5 (AC folders): the #122 table (`ok`/`refused`) against
  `release_dir_guard`/`dry_dir_guard`, plus the reader folder cases.
- B6 (AC dry run): `phase-b --dry-run`, `reader --dry-run`, `phase-a --dry-run`
  with stub `docker`/`gh`/`curl` on `PATH` (fixtures emulate `docker cp` output,
  `INTEGRITY.txt`, `/health`, `ls -A /release`), stdin not a terminal (ADR 0036):
  exit 0; every skipped step printed; the argv log has no `push`, `login`,
  `tag -a`, `npm publish`, `release create`, `--push`; no `read -rs` prompt text
  in the output; the mktemp folder is gone afterwards.

Docker-backed (skipped when `docker info` fails, so skipped in the build
container): D1 runs `release.sh reader --dry-run` and `phase-b --dry-run` for
real on a throwaway clone of `HEAD`. See question Q1 about gating it further.

Existing tests: `release-files.test.ts` (migrated as above), `pack-check`,
`dry-run`, `same-content`, `lint`, `check-links` tests keep passing; root
`pnpm lint`, `pnpm typecheck`, `pnpm test` green.

Manual verification (QA, Git Bash on Windows): `release.sh phase-b --dry-run` and
`reader --dry-run` end with exit 0 on the PR branch; a live `phase-b` started from
PowerShell-launched Git Bash shows the terminal check passing and stops at the
first precondition (`HEAD` != `M`) without prompting for any token; `--help`.
QA never runs a live credential step.

## Risks / edge cases

- **The script itself runs on the host that holds the tokens.** It is product
  code from the repo, so a malicious change to it could read tokens. Mitigations:
  live runs require `HEAD` = the released, merged commit and a clean tree (the
  code that runs is the reviewed code on `main`); sourced files are fixed names
  under the script's own directory, symlinks refused; no project code (`node`,
  `pnpm`) on the host in the credential subcommands; reviewers treat any change
  under `scripts/release/*.sh` as release-relevant (skill checklist). This
  replaces "the maintainer reads each block before pasting it" with "the
  release runs only reviewed code", stated in `RELEASING.md` residual risk.
- `BASH_ENV`/`ENV` are read by bash before the script starts; a hostile
  environment is outside the script's reach (residual risk, documented).
- Git Bash: `[ -t 0 ]` is true for bash in mintty and in a console; QA checks it
  by hand. `read -rs` already works there (today's blocks).
- State drift (state says done, reality differs): reality wins; each step
  re-checks the tag, the registry, the release.
- Ctrl-C inside a credential function: the subshell's `trap ... EXIT` runs as
  today; the state is written only after a step finishes.
- Links/anchors into `RELEASING.md` from other docs: headings kept;
  `check-links.ts` fails otherwise.
- The reader folder moving to `$HOME`: a stale `$HOME/sync-release-reader-$RV`
  from an aborted run is offered for resume, never silently reused.
- ADR numbers 0036/0037 may collide with a parallel branch; renumber at merge if so.
- The step 7 release gains `--verify-tag` (safer; behaviour change noted).
- R4 gains the `ghp_` prefix check step 6 already had (safer; behaviour change).

## Security-sensitive areas

Security-sensitive: yes

- Tokens: npm granular token (step 4), GHCR classic and Docker Hub tokens
  (step 6, R4): reading, passing and cleanup move from pasted blocks into
  `step_4_publish` and `push_image`.
- Secrets/config: temporary `DOCKER_CONFIG`, `.npmrc` in the publish container,
  the new state file (must never hold a secret; parsed, never sourced).
- Running repo code on the credential-holding host (the script itself), and
  the "no project code on the host" rule.
- File-system operations with `rm -rf` on release folders (guards moved into
  functions; reader folder moves to `$HOME`).
- Publishing/tagging controls (y/N, dry run, no-TTY refusal, `-x` refusal).

## Implementer model

Implementer model: opus
Reason: security-sensitive credential flows, two open ADRs, ~10 files and a large,
order-sensitive test migration; none of the `sonnet` conditions hold.

## Questions for Gate 2

- Q1: The Docker-backed dry-run test runs a full build container (install, lint,
  typecheck, tests, build; 10+ minutes, network). Gate 1 said "skipped when
  Docker is not available". Recommendation: also skip it unless
  `RELEASE_DRY_RUN_DOCKER=1` is set, so `pnpm test` on a machine with Docker stays
  fast; QA sets it. (If you prefer it to run whenever Docker is up, say so.)
- Q2 (ADR 0036): dry run without a terminal, live only with one. Recommended
  option 2.
- Q3 (ADR 0037): `image-bump-build` subcommand and pins in `sh/pins.sh`.
  Recommended option 2.

## Implementation chunks

1. `docs(adr): accept 0036 release dry run and 0037 image bump entry` (status
   `Accepted` or the user's option, `docs/conventions.md` rows and next free number)
2. `feat(release): add release.sh entry, pins and shared helpers` (`release.sh`,
   `sh/pins.sh`, `sh/common.sh`: terminal and xtrace checks, prompts, guards,
   state file, builder check, `build_container`, `push_image`)
3. `test(release): cover the release.sh entry, guards and state file` (S1, S4,
   S5, B1-B5)
4. `feat(release): add the phase-b subcommand and its dry run` (`sh/phase-b.sh`)
5. `feat(release): add the reader subcommand and its dry run` (`sh/reader.sh`)
6. `feat(release): add the phase-a subcommand` (`sh/phase-a.sh`)
7. `feat(release): add the image-bump-build subcommand` (ADR 0037)
8. `test(release): cover credential handling and the dry runs` (S2, S3, S6, B6,
   D1, stub commands)
9. `test(sync-server): read the release code from release.sh` (migration of
   code assertions; `RELEASING.md` still has its blocks, both pass)
10. `docs(release): describe release.sh in RELEASING.md` (blocks replaced, "Running
    the script", "Manual recovery", state-file resume, bump bullets and `PIN()`;
    the prose assertions of `release-files.test.ts` updated in the same commit)
11. `docs(release): update the release skill, conventions and readme`
