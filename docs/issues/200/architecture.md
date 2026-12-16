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
| `RELEASING.md`, `docs/conventions.md`, `docs/decisions/0041`, `0042`, `.claude/skills/release/SKILL.md`, `README.md` | Docs | `pnpm lint` (prettier, `check-links.ts`) |

No other repo is involved. Docker images, compose files and Dockerfiles are not changed.

## Decisions

Two ADRs, both `Proposed`, recommendation in each:

- [ADR 0041](../../decisions/0041-release-script-dry-run-without-a-terminal.md):
  live runs refuse without a terminal on stdin; `--dry-run` runs with or without
  one, never reaches a token prompt or a state change, and auto-answers only the
  informational questions of credential-free checks. **Recommended: option 2.**
  (Needed because "no TTY fails" and "QA/tests run the dry run" conflict.)
- [ADR 0042](../../decisions/0042-node-image-bump-entry-in-release-script.md):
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
  ACCEPT_UNFIXED NPM_TOKEN T SAME S OK` before anything, then sets them itself
  (the token names are also declared `local` in the credential functions, so they
  can never be exported; control C2).
- **Errexit never carries a guard on its own** (control C1). Bash turns `set -e`
  off inside a function called from `if`, `while`, `&&`, `||`, `!` (even a
  `name() ( ... )` subshell that sets `-e` again). So: every step, guard and
  credential function is called as a plain statement, `state_set` on the next
  line; every command a lifted block relies on to stop the release gets an
  explicit `|| die '<which check failed>'` (`die` prints and `exit 1`s); and
  `release.sh` sets `shopt -s inherit_errexit` so `$( ... )` keeps errexit.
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

- `scripts/release/release.sh`: the entry point. In this order:
  `#!/usr/bin/env bash`; refuse bash older than 4.4 (`BASH_VERSINFO`; Git Bash
  and the `node:24` image have 5.x); `set -euo pipefail`;
  `shopt -s inherit_errexit`; `umask 077`; `IFS=$' \t\n'`; `export LC_ALL=C`;
  refuses xtrace; for a live run, the hostile-shell refusals (C10, below);
  `export MSYS_NO_PATHCONV=1`; unsets the inherited names; resolves its own
  directory (symlinks refused) and ties it to the working directory's repo
  (C3); parses arguments; checks the terminal rule (ADR 0041); sources `sh/*.sh`
  by fixed names from its own directory (refusing symlinks); dispatches. The
  dispatcher calls each step as a plain statement and records it on the next
  line (C1).
- `scripts/release/sh/pins.sh`: `NODE_IMAGE`, `REDIS_IMAGE`, `GITLEAKS_IMAGE`,
  `BUILDKIT_IMAGE`, one `NAME='image:tag@sha256:<64 hex>'` line each, then
  `readonly`. The values are today's pins, unchanged.
- `scripts/release/sh/common.sh`: output and prompts (`say`, `skip`, `die`,
  `confirm`, `ask_info`, `flush_input`, `require_tty`, `require_live`,
  `refuse_xtrace`), `require_reviewed_code` (C3), `host_path`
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
- `docs/decisions/0041-...md`, `docs/decisions/0042-...md` (this commit).

Modify:

- `apps/sync-server/test/release-files.test.ts`: code assertions read the script
  functions; prose assertions keep reading `RELEASING.md` (see "Test migration").
- `RELEASING.md`: blocks replaced by "run `release.sh ...`, it does ..."; headings
  and anchors kept; new "Running the script" and "Manual recovery" sections;
  "Resume in another terminal" describes the state file.
- `docs/conventions.md`: release rows mention `release.sh`; ADR 0041/0042 rows;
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
- `--ref` (C6): no leading `-`; `git check-ref-format --allow-onelevel "$REF"`
  passes; it resolves as `refs/heads/$REF` or `refs/tags/$REF` (what
  `git clone --branch` accepts) and `git rev-parse --verify --quiet
  "<that ref>^{commit}"` equals `--commit`; `--` before revisions wherever git
  accepts it. `--commit` is `^[0-9a-f]{40}$`. `--dir` must pass `dry_dir_guard`.
- `--accept-unfixed` (C6): `^[1-9][0-9]*(,[1-9][0-9]*)*$`, and each number must
  be in `READER_BLOCKERS`.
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
- **Every subcommand, dry run included (C3):** `release.sh` resolves its own
  directory (`SCRIPT_DIR`, symlinks refused) and requires
  `git -C "$SCRIPT_DIR" rev-parse --show-toplevel` to equal
  `git rev-parse --show-toplevel` of the working directory (both strings come
  from git, so the Windows `C:/` vs `/c/` forms never mix), and
  `git rev-parse --show-prefix` to be empty (run from the top level). So
  `bash ../other-clone/scripts/release/release.sh` from a clean checkout stops.
- **Every live subcommand (`require_reviewed_code`, C3), on top of the
  clean-tree and `HEAD` checks above:** `release.sh` and each file it sources
  is tracked (`git ls-files --error-unmatch`); `git diff --quiet HEAD --
  scripts/release` passes; no line of `git ls-files -v -- scripts/release`
  starts with a lowercase letter (assume-unchanged) or `S` (skip-worktree).
- These checks catch mistakes (wrong branch, wrong clone, a local edit), not
  malicious code: an unreviewed script would simply skip them. `RELEASING.md`
  "Running the script" and "Residual risk" say so, and tell the maintainer to
  check out the release commit themselves (`git switch --detach <M>` or the
  tag) in a clone with no local changes, start the script from that clone's
  root, and never run a live subcommand from a PR branch or another clone.

## State file contract

- Server: `$HOME/sync-release-$V/state`. Reader: `$HOME/sync-release-reader-$RV/state`
  (Gate 1 decision 4: the reader gets its own fixed folder, replacing today's
  `mktemp -d` `REL`/`IMG`; its image clone is `$HOME/sync-release-reader-$RV/image`).
  `V`/`RV` pass the strict regex first, so `sync-release-reader-...` can never
  equal a server folder.
- The folder: created with `mkdir -p` + `chmod 700`, each with an explicit
  `|| die`; must be a directory and not a symlink (same guards as today's Phase
  B setup). `HOME` must be absolute and not `/`; the folder must not equal,
  contain or sit inside the repo top level (C7). The file: regular, not a
  symlink, `umask 077` (mode 600), written atomically through
  `mktemp "$DIR/state.XXXXXX"`, `chmod 600`, then `mv -f` (never a fixed
  `state.tmp` name, which a symlink could redirect; C7).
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
| `step4_token`, `step6_token` | yes | | `requested` / `revoked` (C4) |
| `r4_token` | | yes | `requested` / `revoked` (C4) |
| `image_digest` | yes | yes | `sha256:[0-9a-f]{64}` (manifest list, after the push) |
| `updated` | yes | yes | UTC `YYYY-MM-DDTHH:MM:SSZ` |

- No secret is ever written: no token, no `.npmrc`, no `DOCKER_CONFIG`. A test
  checks that no token variable reaches `state_set` or a redirection.
- The integrity lines stay where they are today (`$REL/out/INTEGRITY.txt`), not
  in the state file.
- `state_load` handles a missing trailing newline and CRLF exactly as B4
  expects (CRLF refused; a last line without newline read), and never `eval`s,
  `source`s or `declare`s a value (C7).
- Tokens (C4): each credential function writes `<step>_token=requested`
  (`step4_token`, `step6_token`, `r4_token`) **before** its prompt. The matching
  revocation confirmation (step 5, step 6 "after the push", R4's) writes both
  `<x>_revoked=confirmed` and `<step>_token=revoked`. On resume, any
  `*_token=requested` starts the run with the revocation confirmation ("revoke
  every token created for this release ... type yes") before anything else,
  then records `revoked`. (Deviation from C4's wording, stricter: the trigger
  is the `requested` value itself, not "no `_revoked` partner", so a token
  created by a re-run of step 4 after an earlier confirmation is still caught.)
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
  which they remove on exit (the cleanup trap calls `dry_dir_guard` before
  `rm -rf`). A dry run never reads, resumes, writes or removes any
  `$HOME/sync-release-*` folder, even of the same version (C5).

## Mapping: every RELEASING.md block to a script step

| RELEASING.md block | Function | Live run | Dry run |
|---|---|---|---|
| Before you start: `NODE_IMAGE` / `GITLEAKS_IMAGE` lines; BuildKit reference | `sh/pins.sh` | sourced | sourced |
| Node bump: `REL`/`OLD_M` setup + "run the step 2 block" (x3) | `image_bump_build` via `release.sh image-bump-build` (ADR 0042) | step 2 body, `MODE=image-bump`, into `--dir` | n/a |
| Node bump: `same-content.ts` block | stays in `RELEASING.md` (not duplicated by any script); `PIN()` reads `scripts/release/sh/pins.sh` | | |
| Phase A 1-3 (prose: changeset, `pnpm changeset version`, commit, dry run) | `phase_a_main` | checks branch + clean tree; lists `.changeset/*.md` (stops if none); y/N `pnpm changeset version`; shows `git diff --stat` and the four versions (must agree); refuses if `git status --porcelain` lists anything but the four `package.json`, the four `CHANGELOG.md` and deleted `.changeset/*.md` (C9); y/N commit `chore(release): version packages for X.Y.Z`, staging those paths by name (never `git add -A`/`.`); y/N run the Phase B dry run on this branch; y/N `git push -u origin <branch>` (refuses `main`); reports the PR read-only | checks + `pnpm changeset status`; skips version, commit, push; reports the PR |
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
| 6. Check block | `step_6_check_image` | body as today (`REL` guard, re-clone, `/health`); on success writes the new `$IMG/checked` marker = `M` (C8) | body as today with `MODE=dry-run`, `SRC_URL=file://...` (`cygpath -m`) |
| 6. Credential helper `list` before the push (prose) | `step_6_push_image` | prints the platform's `docker-credential-* list` and waits for Enter | skipped |
| 6. Push block | `push_image server` via `step_6_push_image` | body as today; requires `$IMG/checked` = `M` before the first token prompt (C8); y/N before the first token prompt; digest saved | skipped |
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
(project code runs only in the build container). Added by the security plan
review: the token names are `local` (never exported, C2); `PROMPTED=1` is set
right before `read -rs` and the `trap ... EXIT` prints the revoke reminder when
the function did not finish (C4); type-ahead is flushed right before each
`read -rs` and the prompt says "paste the token now" (C12); every `curl` starts
with `-q` (C10).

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
  ADR 0041/0042 (accepted in chunk 1).

## Test migration (release-files.test.ts)

`release-files.test.ts` parses `RELEASING.md` today. Principle: **no assertion is
dropped without a replacement.** Code assertions read the script; prose assertions
keep reading `RELEASING.md`.

New helpers in the test file:

- `script` = the text of `release.sh` + `sh/*.sh` (replaces `shell`, "all sh blocks").
- `fn(name)` = the lines of the subshell function `name() (` up to its closing `)`
  at column 0 (replaces `step(...)`'s code block and `blocks(...)`). It **fails
  closed** (C11): a missing function, a non-subshell function or an unbalanced
  extraction throws (a test failure), never returns an empty string that would
  pass `not.toContain`. On non-Windows it is cross-checked against
  `bash -c 'source <file>; declare -f name'` (same commands present).
- `step(heading)` stays for prose.

Rules for the migration (C11):

- Every assertion that scans the whole document (`doc`) or all `sh` blocks
  (`shell`) today now scans `script` **and** `RELEASING.md`: the bans
  (`npm login`, `--otp`, `export NPM_TOKEN`, `-e NPM_TOKEN`, `--env-file`,
  `\bNPM_TOKEN=`, `echo ... $NPM_TOKEN`, `set -x`), the pin regexes,
  `_authToken=` only with `%s`, the trap failure tolerance and the
  `npm publish` flags. A ban becomes stricter, never looser.
- The "no stdin attached before `read -rs`" assertion holds in
  `fn('step_4_publish')` and `fn('push_image')`, and also asserts that no
  `docker exec -i`/`docker run -i` and no stdin-reading command other than
  `confirm` comes before the first `read -rs`.
- Every removed `expect` has a replacement of equal or greater strength; the
  commit message body of chunk 9 lists the mapping.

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
  a redirection to a file, `state_set`, or `export`. Added (C2): the `unset`
  list contains `NPM_TOKEN` and `T`; both are declared `local` before `read -rs`;
  no `export`/`declare -x` of either and no `NAME=... cmd` prefix assignment
  with them; `flush_input` comes right before each `read -rs` (C12); a
  `PROMPTED=1` line before the prompt and the reminder in the trap (C4).
- S3 (AC y/N + dry run): each forbidden command (`git tag -a`, `git push`,
  `docker login`, `--push`, `npm publish`, `gh release create`, `rm -rf`,
  `docker buildx create`/`rm`) appears only in an allow-listed function that calls
  `require_live` (except `rm -rf` of the dry-run folder / clone, guarded) and has a
  `confirm` before it; `gh pr merge`, `gh pr review`, `gh pr close`,
  `gh issue close` appear nowhere. Added (C5): `require_live`'s body checks
  the mode variable and `[ -t 0 ]`; no forbidden command is preceded only by
  `ask_info`; `confirm`'s body dies in a dry run; `image_bump_build` is not in
  the allow-list. Added (C8): `push_image` has a `case` on `server|reader`
  with a `*) die` branch and checks `$IMG/checked` before the first `read -rs`.
  Added (C10): every `curl` has `-q` as its first argument.
- S4 (AC pins): `@sha256:` only in `pins.sh`; each pin `name:tag@sha256:<64>`;
  no `latest`, no unpinned `image=`. Added (C11): `pins.sh` holds only
  comment lines, `NAME='...'` pin lines and one `readonly` line; the bump's
  `PIN()` reads it with `sed` only (no `source`, no `<(git show ...)`).
- S5 (AC state): the state file is never `source`d or `.`-ed; `state_load`
  holds the key allow-list and the line regex.
- S6 (AC host runs no project code): no `node`, `pnpm`, `npx` outside
  `docker run|exec|create` lines in `phase-b.sh`, `reader.sh`, `common.sh`
  (phase-a.sh is allowed `pnpm changeset`). Added (C11): also no `corepack`,
  `yarn`, `bun`, `tsx`, `node_modules/.bin` or `*.ts` invocation; continuation
  lines (`\` and the multi-line `bash -c '...'`/`sh -c '...'` argument of a
  `docker run|exec|create`) count as part of that docker line.
- S7 (C1, errexit): over `script`, no step, guard or credential function name
  (the C1.1 list) appears after `if `, `while `, `until `, `! `, `&& `, `|| `
  or `$(`, nor before `&&`/`||`; only `confirm`, `ask_info`, `state_done` may
  sit in a condition; `release.sh` has `shopt -s inherit_errexit` after
  `set -euo pipefail` and the bash >= 4.4 check before it; no
  `local|declare|readonly name="$(`; each command on the C1.2 list is followed
  by `|| die` or `|| {` on its line (or its continuation); `die`'s body uses
  `exit`.

Behavioural (bash; `it.skip` on `win32` like the existing guard test, since
`bash` there can be WSL's; run by hand in Git Bash during QA):

- B1 (AC no TTY): `release.sh phase-b --version 1.0.0 --pr 1 </dev/null` exits 1
  with the terminal message and calls no stub.
- B2 (AC `-x`): `bash -x release.sh ...` and `SHELLOPTS=xtrace` both refused
  before anything runs.
- B3: bad `--version` (`1/../..`, `1.0`, `v1.0.0`, `1.0.0\n`), bad `--pr`, unknown
  option, unknown subcommand: exit 2, nothing created under `HOME`. Added (C6):
  `--ref` `-oops`, `--upload-pack=x`, `a..b`, a ref that resolves to another
  commit; `--commit` not 40 hex; `--accept-unfixed` `0`, `27,`, `27,,28`,
  `1e3`, a number not in `READER_BLOCKERS`.
- B4 (AC state): `state_load` refuses unknown keys, bad values, a symlinked
  state file or folder, CRLF, and a value like `$(touch pwned)` (the marker
  file is never created); a valid file resumes at the next step; `state_set`
  writes mode 600 atomically. Added (C7): a symlink planted at the temp name
  is never followed; a last line without newline is read; `HOME=` (empty),
  `HOME=/`, a relative `HOME` and a `HOME` at or inside the repo top level are
  refused; `remove_release_dir` refuses a symlink and a regular file.
- B5 (AC folders): the #122 table (`ok`/`refused`) against
  `release_dir_guard`/`dry_dir_guard`, plus the reader folder cases.
- B6 (AC dry run): `phase-b --dry-run`, `reader --dry-run`, `phase-a --dry-run`
  with stub `docker`/`gh`/`curl` on `PATH` (fixtures emulate `docker cp` output,
  `INTEGRITY.txt`, `/health`, `ls -A /release`), stdin not a terminal (ADR 0041):
  exit 0; every skipped step printed; the argv log has no `push`, `login`,
  `tag -a`, `npm publish`, `release create`, `--push`; no `read -rs` prompt text
  in the output; the mktemp folder is gone afterwards. Added (C5): a
  pre-created `$HOME/sync-release-$V/state` (and reader folder) is byte-for-byte
  untouched and not offered for resume; every auto-answer is printed with
  `[dry run] auto-answered`; `confirm` called in a dry run dies with "confirm
  reached in a dry run".

Harness for B7-B10: a bash test process sources `sh/*.sh`, then overrides
`require_tty`/`require_live` **after sourcing** (test-only; never through the
environment, which C10 refuses in a live run anyway), puts the stubs on `PATH`,
and calls the real dispatcher (`phase_b_main` / `reader_main`).

- B7 (C1, H1): failing stubs run through the dispatcher: (a) `docker start`
  exits 1 in `MODE=check` (R2): the run exits 1, `r2` is not recorded `done`,
  and the argv log never reaches R3's `docker buildx build` or any `--push`;
  (b) `git merge-base` exits 1 in step 1: exit 1, no `step1=done`, no
  `git tag -a` or `git push` in the argv log; (c) `git bundle create` and
  `docker cp` failures stop `build_container`. Each case also runs once with
  the step called through a deliberate `if step_x; then :; fi` wrapper in the
  harness, which proves the explicit guard (not errexit) stopped it.
- B8 (C2): with `NPM_TOKEN=inherited T=inherited` exported, the harness runs
  `step_4_publish` and `push_image reader` with a fake answer on the prompt's
  stdin; stubbed `docker`/`curl` dump their environment; neither name appears.
- B9 (C10): a live `phase-b` with, in turn, an exported function
  (`BASH_FUNC_printf%%`), `BASH_ENV` set, `SHELLOPTS=errtrace`,
  `GIT_DIR=elsewhere`: each refused with its message before any stub runs (these
  refusals come before the terminal check, so no terminal is needed).
- B10 (C4): a state file with `step4_token=requested` makes the next run ask
  the revocation first and record `step4_token=revoked`; a credential function
  that fails after `PROMPTED=1` prints the revoke reminder naming the token,
  never its value.
- B11 (C3): `release.sh` of a second throwaway clone, started from the first
  clone's top level, exits 1 before any stub runs; in a live run, a modified
  `sh/common.sh`, and `git update-index --assume-unchanged` / `--skip-worktree`
  on it, are each refused.

Where they run (C11): the static tests and B1-B11 run on Linux inside the
build container through `pnpm test` (step 2 / R2), since root `pnpm test` runs
`node --test "scripts/release/*.test.ts"` and the `node:24` image has bash 5 and
git; they skip on `win32`, where QA runs them by hand in Git Bash.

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
  The script's own checks (C3) catch mistakes, not malice; the maintainer
  checking out `M` themselves is the real control, and the docs say so.
- `BASH_ENV`/`ENV` are read by bash before the script starts; a hostile
  environment is outside the script's full reach (residual risk, documented).
  C10 refuses the cheap, common cases (exported functions, inherited traps,
  `BASH_ENV`/`ENV`, `functrace`/`errtrace`, `GIT_DIR`-style overrides,
  `.curlrc`).
- Errexit suppression (H1): covered by C1; a missed explicit guard is caught by
  the dispatcher test (B7) only for the stubbed cases, so code review checks
  the C1 list line by line.
- Git Bash: `[ -t 0 ]` is true for bash in mintty and in a console; QA checks it
  by hand. `read -rs` already works there (today's blocks).
- State drift (state says done, reality differs): reality wins; each step
  re-checks the tag, the registry, the release.
- Ctrl-C inside a credential function: the subshell's `trap ... EXIT` runs as
  today and prints the revoke reminder; the step is recorded `done` only after
  it finishes, but `<step>_token=requested` is already on disk, so the next run
  starts with the revocation confirmation (C4).
- Links/anchors into `RELEASING.md` from other docs: headings kept;
  `check-links.ts` fails otherwise.
- The reader folder moving to `$HOME`: a stale `$HOME/sync-release-reader-$RV`
  from an aborted run is offered for resume, never silently reused.
- ADR numbers 0036/0037 collided with ADRs merged on main; renumbered to 0041/0042 at the main merge.
- The step 7 release gains `--verify-tag` (safer; behaviour change noted).
- R4 gains the `ghp_` prefix check step 6 already had (safer; behaviour change).

## Security (plan review round 1)

[security.md](security.md) failed the first plan on H1 (high) with 3 medium
and 6 low findings. All twelve controls are **adopted**; the details below
are binding for the engineer and are what security checks in code mode. Where
this plan words a control differently, the difference is marked
**Deviation** with the reason.

**C1 (H1, high): errexit-safe calls and explicit guards. Adopted.**
1. Step, guard and credential functions (`phase_*`, `step_*`, `r[0-9]_*`,
   `reader_*`, `image_bump_build`, `build_container`, `push_image`,
   `check_release_builder`, `ensure_release_builder`, `*_guard`,
   `remove_release_dir`, `require_*`, `state_load`, `state_set`) are called
   only as plain statements: never after `if `, `while `, `until `, `! `,
   `&& `, `|| `, inside `$( ... )`, or before `&&`/`||`. The dispatcher runs
   `step_x` then `state_set step_x done` on the next line. Only three
   predicates may sit in a condition: `confirm`, `ask_info`, `state_done`;
   their bodies use explicit status checks and never rely on errexit.
2. Every guard and every command whose failure must stop the release ends in
   `|| die '<which check failed>'` (or `|| { echo '...' >&2; exit 1; }`):
   at least `git merge-base --is-ancestor` (step 1, phase-b preconditions,
   resume), `docker start -a sync-release-build`, `git bundle create`, every
   `docker cp`, the `.npmrc` hand-off, both `docker login`, every
   `docker buildx build`, `mkdir`/`chmod` of the release folder, `git clone`,
   the `test "$(git rev-parse HEAD)" = ...` / `test -z "$(git status ...)"`
   host checks. `die` always `exit`s (never `return`), so it works in a
   suppressed context. A step stays safe with errexit off.
3. `shopt -s inherit_errexit` right after `set -euo pipefail` (bash >= 4.4 is
   required for it; older bash is refused). No `local x="$(cmd)"` or
   `declare x="$(cmd)"`: declare first, assign on the next line.
4. Tests: S7 (static call-site rule) and B7 (failing stubs through the
   dispatcher), see the test plan.

**C2 (M1): token variables never exported. Adopted.** `NPM_TOKEN T SAME S OK`
join the `unset` list; inside `step_4_publish` and `push_image` they are
declared `local` before `read -rs`. S2 and B8 test it.

**C3 (M2): run only the reviewed code, and say what the check cannot do.
Adopted.** See "Preconditions of a live run". The script-dir/top-level tie
runs for every subcommand (cheap, and dry runs started from the wrong clone
are mistakes too); the tracked/unmodified/index-bit checks run for live
subcommands only, since a dry run on a working branch may hold local edits.
B11 tests it.

**C4 (M3): no token outlives an aborted run unnoticed. Adopted**, see "State
file contract" (keys `step4_token`, `step6_token`, `r4_token`).
**Deviation:** security proposed `push_token` for both pushes; this plan keeps
one key per step (`step6_token` server, `r4_token` reader) because server and
reader have separate state files and step names. **Deviation:** the resume
trigger is `*_token=requested` itself rather than "no `_revoked` partner",
which also catches a token from a re-run step 4 after an earlier
confirmation. The trap reminder names the token (`sync-system-release-vX.Y.Z`
on npm; "both registry tokens") and never a value. Step 5's, step 6's and
R4's confirmations say "every token created for this release". B10 tests it.

**C5 (L1, ADR 0041): a dry run can never reach a live path. Adopted**, and
written into ADR 0041's consequences (the decision and the option numbers do
not change). `require_live` checks the read-only mode variable **and**
`[ -t 0 ]`; every function that runs an S3 forbidden command or `read -rs`
calls it first. `confirm` dies with "confirm reached in a dry run" in a dry
run, never auto-answers; only `ask_info` auto-answers, printed with
`[dry run] auto-answered`. The live `$HOME/sync-release-*` folders are never
touched by a dry run (B6 pre-creates one and checks it is untouched and not
offered for resume). `image-bump-build` is not in the S3 allow-list.

**C6 (L2): argument formats. Adopted**, see "CLI contract"; B3 table extended.
Written into ADR 0042's consequences.

**C7 (L3): state file and folder hygiene. Adopted**, see "State file
contract". `remove_release_dir` also refuses a symlink or a non-directory and
removes the exact path (no trailing `/`, no glob).

**C8 (L4): one push function, both sets of guards. Adopted.** `push_image`
takes `server|reader` in a `case` with no default branch (`*) die`). Image
names, Dockerfile path, tag set, `REL` and `IMG` are fixed per branch, never
taken from the caller. Server `REL=$HOME/sync-release-$V`, reader
`REL=$HOME/sync-release-reader-$RV`, both not symlinks. Both require
`$IMG/checked` = the commit (`M` / `RM`; the server marker is new, written by
`step_6_check_image`) before the first token prompt. Both re-check the clone's
`HEAD` and clean `--ignored` status, keep the `ghp_` prefix, the scope check
over stdin, both builder checks, and exactly one `--push`, on
`--builder sync-release`.

**C9 (L5): Phase A commits only the release files. Adopted**, see the Phase A
mapping row. If `pnpm changeset version` touches anything else, Phase A stops
and "Manual recovery" says how to inspect and commit by hand.

**C10 (L6): refuse a hostile shell before reading a token. Adopted, live runs
only**, at the very start of `release.sh` before sourcing: refuse if
`declare -F` lists any function, `trap -p DEBUG ERR RETURN` prints anything,
`BASH_ENV` or `ENV` is set, or `functrace`/`errtrace` is on. **Addition:**
also refuse if `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`,
`GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES` or `GIT_COMMON_DIR`
is set, since they would make the C3 checks look at a different repo. Then
`IFS=$' \t\n'`, `LC_ALL=C`. Every `curl` starts with `-q` (first argument,
or `.curlrc` is still read). Dry runs only warn about these (the QA agent's
and the test runner's shells are not under our control, and a dry run holds
no credential). Documented next to the `BASH_ENV` residual-risk line. B9
tests it.

**C11: test migration must not weaken any guard. Adopted**, see "Test
migration". Confirmed: the behavioural tests run on Linux inside the build
container, because step 2 / R2 run the root `pnpm test`, which is
`pnpm -r test && node --test "scripts/release/*.test.ts"`, and the pinned
`node:24` image (Debian) has bash 5 and git. They need no Docker (stubs), so
they are not skipped there. On the maintainer's Windows machine they skip
(`win32`) and QA runs them by hand in Git Bash.

**C12: prompts. Adopted.** `confirm` and every `read -r` never echo the answer;
anything but `y`/`Y` (or the exact `yes` where asked) is No. `flush_input`
runs right before each `read -rs`. **Deviation (correction):** the suggested
`while read -r -t 0 -n 1000 _` would loop forever, because `read -t 0` only
tests for input and consumes nothing; `flush_input` uses a short positive
timeout instead: `while IFS= read -r -s -t 0.1 -n 1000 _; do :; done`
(fractional `-t` works in bash >= 4, which C1.3 already requires). The token
prompt says "paste the token now". "Running the script" keeps "Paste a token
only right after its token prompt is visible" and the history-cleanup prose.

Declined: none.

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
- Q2 (ADR 0041): dry run without a terminal, live only with one. Recommended
  option 2.
- Q3 (ADR 0042): `image-bump-build` subcommand and pins in `sh/pins.sh`.
  Recommended option 2.

The security plan review changed none of these three questions. ADR 0041's
consequences gained C5 (`require_live` also checks the tty, `confirm` fails
closed in a dry run, live folders untouched) and ADR 0042's gained C6 (`--ref`
format) and the `PIN()` sed-only rule; the options and recommendations are
unchanged. Security agreed with option 2 in both.

## Implementation chunks

1. `docs(adr): accept 0036 release dry run and 0037 image bump entry` (status
   `Accepted` or the user's option, `docs/conventions.md` rows and next free number)
2. `feat(release): add release.sh entry, pins and shared helpers` (`release.sh`:
   bash >= 4.4, `inherit_errexit`, `umask 077`, `IFS`/`LC_ALL`, xtrace and
   hostile-shell refusals (C10), unset list with the token names (C2),
   script-dir/top-level tie (C3), plain-statement dispatcher (C1); `sh/pins.sh`;
   `sh/common.sh`: terminal, `require_live` with the tty check, `confirm` vs
   `ask_info`, `flush_input`, `require_reviewed_code`, folder guards with the
   `HOME`/repo checks, state file with mktemp writes and the token keys,
   builder check, `build_container` and `push_image` with explicit guards and
   the C8 `case`/markers)
3. `test(release): cover the release.sh entry, guards and state file` (S1, S4,
   S5, S7, B1-B5, B9, B11)
4. `feat(release): add the phase-b subcommand and its dry run` (`sh/phase-b.sh`;
   explicit guards per C1.2, token keys and revoke-first resume per C4, step 6
   check marker per C8)
5. `feat(release): add the reader subcommand and its dry run` (`sh/reader.sh`;
   same controls, `--accept-unfixed` format per C6)
6. `feat(release): add the phase-a subcommand` (`sh/phase-a.sh`; path
   allow-list and by-name staging per C9)
7. `feat(release): add the image-bump-build subcommand` (ADR 0042; `--ref`/
   `--commit` formats per C6)
8. `test(release): cover credential handling and the dry runs` (S2, S3, S6, B6,
   B7, B8, B10, D1, stub commands and the sourcing harness)
9. `test(sync-server): read the release code from release.sh` (migration of
   code assertions per the C11 rules; `RELEASING.md` still has its blocks, both
   pass; the body lists each replaced `expect`)
10. `docs(release): describe release.sh in RELEASING.md` (blocks replaced, "Running
    the script" with the C3 "check out `M` yourself, the checks catch mistakes
    not malice" text and the C10 refusals, "Manual recovery", state-file resume
    and token keys, bump bullets and `PIN()`; the prose assertions of
    `release-files.test.ts` updated in the same commit)
11. `docs(release): update the release skill, conventions and readme`
