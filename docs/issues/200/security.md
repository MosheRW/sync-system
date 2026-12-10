# Security review (plan): interactive release scripts (#200)

Mode: plan, round 1. Reviewed: `spec.md`, `architecture.md`, ADR 0036, ADR 0037
(both Proposed), `RELEASING.md` (the rule, Phase B, reader R1-R6, dry runs),
`.claude/skills/release/SKILL.md`, `apps/sync-server/test/release-files.test.ts`.

**Verdict: FAIL**: 1 high (H1), 3 medium, 6 low. H1 has a small fix: the
architect adds the control below to the plan (dispatcher contract plus explicit
guards), and the plan then passes.

## Assets and trust boundaries

| Asset | Where it lives in the plan |
|---|---|
| npm granular token (publish, bypass 2FA) | `step_4_publish` subshell, then the publish container's `/root/.npmrc` |
| GHCR classic token, Docker Hub token | `push_image` subshell, then the temporary `DOCKER_CONFIG` |
| Host git login, `gh` login, host Docker config | host (Phase A, steps 1, 7, R1, R5; every `docker` call) |
| Integrity of what is tagged, published and pushed | build container checks, step 6/R3 checks, guards in the script |
| Release folders `$HOME/sync-release-$V`, `$HOME/sync-release-reader-$RV`, state file | host file system, `rm -rf` targets |

Trust boundaries: (1) the operator's shell environment → `release.sh`;
(2) `release.sh` (repo code, now executing on the token-holding host) → tokens;
(3) host → build container (no credential); (4) host → publish container (npm
token only); (5) state file on disk → script decisions on resume; (6) dry run
(no terminal, agent-startable) → live code paths.

The big shift is boundary (2). Today the maintainer reads each pasted block.
After #200 the host that holds the tokens runs repo code. The plan answers
this with "live runs execute only reviewed code at `HEAD` = `M` on a clean
tree". That is the right control, but see M2 for its limits.

## Threats (STRIDE, short)

- **Spoofing / tampering:** an unreviewed copy of the script (another clone,
  a PR branch, a modified tracked file) prompts for tokens. A tampered or
  damaged state file steers a resume.
- **Tampering with release integrity:** a failed check that does not stop the
  flow (H1) leads to tagging, pushing or publishing unchecked output.
- **Information disclosure:** a token reaches an env var, argv, file,
  history, xtrace, curl trace, or an echoed prompt answer. A token stays alive
  after an aborted run.
- **Elevation:** a dry run started without a terminal (by an agent) reaches a
  live path. `rm -rf` hits a wrong folder.
- **Repudiation / DoS:** not material here.

## Findings in the plan

| # | Sev | Location | Issue | Fix |
|---|---|---|---|---|
| H1 | **High** | architecture.md "Approach" (lift verbatim), "State file contract" (resume), all step functions | Bash ignores `set -e` inside a function, and inside everything that function calls, when the call sits in an `if`, `while`, `&&`, `\|\|` or `!` context. This holds even for a `name() ( … )` subshell, and even if the body runs `set -e` again. `$( … )` also drops errexit unless `inherit_errexit` is on. The lifted blocks depend on errexit for several bare guards. So a resume dispatcher written the natural way (`step_x && state_set step_x done`, `if run_step …`, `step \|\| die`) silently turns those guards off. | See control C1 |
| M1 | Medium | architecture.md "Approach" (unset list), "Credential handling" | The unset list (`V PR M REL IMG REF MODE SRC_URL RV RM ACCEPT_UNFIXED`) leaves out the token variables `NPM_TOKEN` and `T`. If the operator's shell exports `NPM_TOKEN` (common among npm users), `read -rs … NPM_TOKEN` writes the release token into an **exported** variable. Every host child process started before `unset` then gets it in its environment: `docker exec -i`, `docker exec … npm whoami`, and for `T` also `curl` and `docker login`. That breaks the spec AC "never … an environment variable of a command". | C2 |
| M2 | Medium | architecture.md "Preconditions of a live run", "Risks" (first bullet), "CLI contract" | `HEAD == M` and a clean tree are checked by the very code they are meant to vouch for. (a) `release.sh` sources `sh/*.sh` from **its own directory**, but the plan checks `HEAD` and status of the **current directory's** repo. Running `bash ../other-clone/scripts/release/release.sh phase-b` from a clean `main` checkout passes every check and runs unreviewed code that prompts for tokens. (b) `git status --porcelain` skips ignored files and files marked `assume-unchanged` / `skip-worktree`. (c) Unreviewed code would simply skip the check, so the check guards against mistakes, not malice. That must be said plainly. | C3 |
| M3 | Medium | architecture.md "State file contract", "Risks" (Ctrl-C) | The state records only finished steps. If step 4 or `push_image` dies after the token prompt (failed `npm whoami`, failed scope check, Ctrl-C, failed build), the subshell trap logs out, but nothing records that a token exists. A rerun resumes at the same step and asks for a **new** token, so the first one stays alive until it expires (up to a day). Step 5 / step 6's revoke confirmation names only the current token. | C4 |
| L1 | Low | ADR 0036, architecture.md "CLI contract" | ADR 0036's "auto-answers only the informational questions" does not say how auto-answering is kept away from the y/N gates. It also does not say that the dry run never reads, resumes or writes the live `$HOME/sync-release-*` folder of the same `V`. | C5 |
| L2 | Low | architecture.md "CLI contract" (`image-bump-build --ref`, `reader --accept-unfixed`) | `--ref` has no format rule. It reaches `git bundle create "$H/release.bundle" "$REF"`, so a value starting with `-` is read as a git option. `--accept-unfixed N[,N...]` has no stated regex either. These are typed by the operator, not by an attacker, so this is hygiene. | C6 |
| L3 | Low | architecture.md "State file contract" | The atomic write goes through a fixed `state.tmp` name. If that name is a symlink, the write follows it. `HOME` is used as a path root with no sanity check: empty `HOME` gives `/sync-release-…`, and the repo could also be checked out at `$HOME`. | C7 |
| L4 | Low | architecture.md mapping rows "6. Push" / "R4" (`push_image server\|reader`) | Merging the two push blocks into one parameterised function must not drop either side's guards. Server: `REL = $HOME/sync-release-$V`, no symlinks. Reader: the `$IMG/checked` marker. The server push today has no "check passed" marker at all. The image name, Dockerfile and tag set must come from a fixed `case`, not from a caller-supplied string. | C8 |
| L5 | Low | architecture.md mapping row "Phase A 1-3" | Phase A runs project dependencies on the host (`pnpm changeset version`, which is allowed). It then commits "the version commit" after showing `git diff --stat`. A compromised dependency could change other tracked files (including `scripts/release/**`) and they would be swept into the release commit. Review of the release PR is the main defence. | C9 |
| L6 | Low | architecture.md "Risks" (`BASH_ENV`), `release.sh` start | The plan accepts a hostile environment as residual risk. But several cheap refusals would close the common cases: exported shell functions (`BASH_FUNC_printf%%` would override `printf`, which carries the token), an inherited `DEBUG`/`ERR`/`RETURN` trap, `BASH_ENV`/`ENV` set, an odd `IFS`, and a `~/.curlrc` with `--trace`/`-v` (the scope check sends `Authorization: token …` through `curl`). | C10 |

Advisory notes that need no finding of their own are folded into the controls
(C11 test migration, C12 prompts).

### Evidence for H1 (reachable path)

- `RELEASING.md` step 1 (to be lifted into `step_1_tag`):
  `git merge-base --is-ancestor "$M" origin/main` stands bare, with no
  `|| exit`. With errexit suppressed, step 1 runs `git tag -a "v$V" "$M"` and
  `git push origin "v$V"` for a commit that is **not on `origin/main`**.
- `RELEASING.md` step 2 (to be lifted into `build_container`):
  `docker start -a sync-release-build` stands bare. With `MODE=check` (reader
  R2), a failed `pnpm audit` / `lint` / `test` / `smoke` makes it return
  non-zero. The next line is `echo '--- MODE=check: nothing to keep'`, so the
  function returns 0, `r2` is recorded `done`, and R3/R4 go on to **push an
  image whose checks failed**. In `MODE=release`, the bare `docker cp` and
  `cat` that follow make it exit non-zero only by chance.
- Other bare commands that matter in the same way: `git bundle create`,
  `docker cp "$H/out/." "$C:/release"`, the `printf … | docker exec -i … cat >
  /root/.npmrc` hand-off, both `docker login … --password-stdin`,
  `docker buildx build` in R3/step 6, and `mkdir -p`/`chmod 700` of the folder.
- The resume design ("Completed steps are written to a state file") makes a
  conditional call site very likely.

## Required controls (part of the plan)

**C1 (H1), errexit-safe step calls and explicit guards**
1. Never call a step or credential function from a context that suppresses
   errexit: not in `if`, `while`/`until` conditions, `&&`/`||` lists, after
   `!`, or inside `$( … )`. The dispatcher calls each step as a plain
   statement, then `state_set` on the next line. Add a static test for this
   over `script`, at least: a step or credential function name never appears
   after `if `, `! `, `&& `, `|| ` or `$(`, nor before `&&`/`||`.
2. In the lifted bodies, every guard and every command whose failure must stop
   the release gets an explicit `|| { echo '…'; exit 1; }`. At least:
   `git merge-base --is-ancestor` (step 1, phase-b preconditions, resume),
   `docker start -a sync-release-build`, `git bundle create`, every `docker cp`,
   the `.npmrc` hand-off, both `docker login`, every `docker buildx build`,
   `mkdir`/`chmod` of the release folder, and `git clone`. The step is safe
   even if errexit is off.
3. `release.sh` sets `shopt -s inherit_errexit` after `set -euo pipefail`. No
   `local x="$(cmd)"` (the exit status is lost): declare first, then assign.
4. Behavioural test (B-series, stubs): a stub that fails a guarded command
   (for example `docker start` exiting 1 in `MODE=check`, or a stubbed `git
   merge-base` failing in step 1), run **through the dispatcher**, stops the
   run with exit 1, records no `done` for that step, and never reaches
   `git tag -a` / `--push` in the argv log.

**C2 (M1), token variables never exported**
- Add `NPM_TOKEN T` and the helper names used next to them (`SAME S OK`) to
  the `unset` list at the top of `release.sh`. Inside `step_4_publish` and
  `push_image`, declare them `local` (or `declare +x`) before `read -rs`.
- S2 also asserts: the unset list contains `NPM_TOKEN` and `T`; no
  `export`/`declare -x` of either; no `NAME=… cmd` prefix assignment with them.
  The doc-wide bans of today (`export NPM_TOKEN`, `-e NPM_TOKEN`,
  `--env-file`, `\bNPM_TOKEN=`, `echo … $NPM_TOKEN`, `_authToken=` only with
  `%s`, `set -x`) apply to `script` as well as `RELEASING.md`.
- B-test: with `NPM_TOKEN=inherited` and `T=inherited` exported, a stubbed
  `docker`/`curl` that dumps its environment shows neither name during a
  (stub-driven) credential function.

**C3 (M2), run only the reviewed code, and say what the check cannot do**
- Before sourcing anything, `release.sh` resolves its own directory
  (symlinks refused) and requires
  `git -C "$SCRIPT_DIR" rev-parse --show-toplevel` = `git rev-parse --show-toplevel`
  of the working directory. It requires the working directory to be that top
  level, as the CLI contract already says ("run from the repo root").
- The live preconditions also require:
  - every file `release.sh` sources, and `release.sh` itself, is tracked
    (`git ls-files --error-unmatch`);
  - none of them differs from `HEAD` (`git diff --quiet HEAD -- scripts/release`);
  - no `assume-unchanged`/`skip-worktree` bit under `scripts/release`
    (`git ls-files -v scripts/release` lines starting with a lowercase letter
    or `S` are refused);
  - and the existing `git status --porcelain` clean check.
- `RELEASING.md` "Running the script" and "Residual risk" state plainly that
  these checks catch mistakes, not malicious code (unreviewed code would skip
  them). So before a live run the maintainer checks out the release commit
  themselves (`git switch --detach <M>` or the tag) in a clone that holds no
  local changes, and starts the script from that clone's root. Never run a
  live subcommand from a PR branch or another clone.

**C4 (M3), no token outlives an aborted run unnoticed**
- When a credential function's `trap … EXIT` runs after the token prompt was
  shown and the function did not finish successfully, it prints a fixed
  reminder: "a token was entered: revoke `sync-system-release-vX.Y.Z` (npm) /
  both registry tokens now". The reminder names the tokens, never their
  values.
- The state records `step4_token=requested` / `push_token=requested` (new
  allow-listed keys, value `requested`) **before** the prompt. On resume, a
  `requested` key without its `…_revoked=confirmed` partner starts with the
  revocation confirmation ("type yes") before anything else. Step 5's and
  step 6's confirmations say "every token created for this release".

**C5 (L1, ADR 0036), dry run can never reach a live path**
- `require_live` checks both the read-only mode variable **and** `[ -t 0 ]`
  (defence in depth). Every function that runs a forbidden command (S3 list)
  or `read -rs` calls it first.
- `confirm` (the y/N gate before any state change) fails closed in a dry run:
  it dies with "confirm reached in a dry run" and never auto-answers. Only a
  separate `ask_info` helper auto-answers in a dry run, printed with
  `[dry run] auto-answered`. S3 asserts that no forbidden command is preceded
  only by `ask_info`.
- A dry run never reads, resumes, writes or removes `$HOME/sync-release-*`.
  Its state, if any, and every `rm -rf` stay inside its own `mktemp -d`
  folder, and the cleanup trap calls `dry_dir_guard` before `rm -rf`. A B6
  assertion pre-creates `$HOME/sync-release-$V/state` and checks it is
  untouched and not offered for resume.
- `image-bump-build` has no token prompt and calls no forbidden command. S3
  checks that it is not in the allow-list.

**C6 (L2), argument formats**
- `--ref`: refuse a leading `-`. Require
  `git check-ref-format --allow-onelevel "$REF"` (or `--branch`) to pass, and
  `git rev-parse --verify --quiet "$REF^{commit}"` to equal `--commit`. Put
  `--` before revisions where git accepts it.
- `--accept-unfixed`: `^[1-9][0-9]*(,[1-9][0-9]*)*$`, and each number must be
  in `READER_BLOCKERS`.
- Add these to the B3 table.

**C7 (L3), state file and folder hygiene**
- Write through `mktemp "$DIR/state.XXXXXX"` (or refuse an existing
  `state.tmp` that is not a regular file), `chmod 600`, then `mv -f`.
  `release.sh` sets `umask 077` at the start.
- `HOME` must be absolute and not `/`. The release folder must not equal,
  contain or sit inside the repo top level. `remove_release_dir` also refuses
  a symlink or a non-directory, then removes the exact path (no trailing `/`,
  no glob).
- `state_load` treats a missing trailing newline and CRLF the same way the B4
  test expects, and never `eval`s, `source`s or `declare`s a value.

**C8 (L4), one push function, both sets of guards**
- `push_image` takes `server|reader` in a `case`. The image names, Dockerfile
  path, tags, `REL` and `IMG` are fixed per branch, with no other value and no
  default branch.
- Server: `REL = $HOME/sync-release-$V`. Reader:
  `REL = $HOME/sync-release-reader-$RV`. Both: not symlinks.
- Both sides require a "check passed for this commit" marker written by the
  check step (R3's `$IMG/checked` = `RM`, and a new one for step 6 = `M`)
  before the first token prompt.
- Both sides re-check the clone's `HEAD` and clean `--ignored` status, keep
  the `ghp_` prefix, the scope check over stdin and both builder checks, and
  have exactly one `--push`, on `--builder sync-release`.

**C9 (L5), Phase A commits only the release files**
- Before the y/N commit, `phase_a` lists `git status --porcelain` and refuses
  if anything other than the four `package.json`, the four `CHANGELOG.md` and
  deleted `.changeset/*.md` files changed. It stages those paths by name
  (never `git add -A` or `.`).

**C10 (L6), refuse a hostile shell before reading a token**
- At the very start of `release.sh`, before sourcing, a live run refuses if:
  - `declare -F` lists any function (only imported ones can exist at that
    point);
  - `trap -p DEBUG ERR RETURN` prints anything;
  - `BASH_ENV` or `ENV` is set;
  - `set -o functrace` or `set -o errtrace` was inherited.
- Then set `IFS=$' \t\n'` and `LC_ALL=C`.
- Every `curl` in the script starts with `-q`, so `.curlrc` is not read.
- These refusals are documented next to the existing `BASH_ENV` residual-risk
  line.

**C11, test migration must not weaken any guard**
- Every assertion of `release-files.test.ts` that scans the whole document
  (`doc`) or all `sh` blocks (`shell`) now scans `script` **and** `RELEASING.md`:
  bans, pin regexes, `_authToken=%s`, trap failure tolerance, `npm publish`
  flags. A ban becomes stricter, never looser.
- L12 ("no stdin attached before `read -rs`") holds in `fn('step_4_publish')`
  and `fn('push_image')`. It also asserts that no `docker exec -i`/`run -i`
  and no stdin-reading command other than the y/N `confirm` comes before the
  first `read -rs`.
- `fn(name)` fails closed. Missing, not a subshell function, or an unbalanced
  extraction is a test failure, never an empty string that passes `not.toContain`.
  Prefer cross-checking the extraction against `bash -c 'source …; declare -f name'`
  on non-Windows.
- S6 also bans `corepack`, `yarn`, `bun`, `tsx`, `node_modules/.bin` and
  `.ts` script invocations outside container lines in `phase-b.sh`, `reader.sh`
  and `common.sh`. It handles continuation lines (`\` and multi-line
  `sh -c '…'` arguments of a `docker exec`) as part of the docker line, so
  the engineer is not pushed to widen the allow-list.
- S4 also asserts `pins.sh` has only comment lines, `NAME='…'` pin lines and
  one `readonly` line (it is sourced, so it must hold no other code). ADR
  0037's `PIN()` reads `pins.sh` with `sed` only, never `source <(git show …)`.
- Behavioural tests skip on `win32` but run inside the build container (Linux)
  through `pnpm test` in step 2 / R2. Confirm that in the plan, since CI is
  paused (ADR 0018) and the maintainer's machine is Windows.

**C12, prompts**
- `confirm` and every `read -r` prompt never echo the received answer in a
  message (a mis-pasted token must not be printed back). Unexpected input
  means "No".
- Right before each `read -rs`, discard pending type-ahead
  (`while read -r -t 0 -n 1000 _; do :; done` or an equivalent), so text
  pasted earlier is not taken as the token.
- The token prompt text says "paste the token now". "Running the script"
  keeps today's "Paste a token only right after its token prompt is visible"
  and history-cleanup prose.

## Answers to the focus questions

- **Token read in `step_4_publish` / `push_image`:** the plan keeps the
  blocks' order: checks first, `trap … EXIT` before the prompt, `read -rs`,
  stdin hand-off, `unset`. That is sound with C1 (errexit), C2 (not exported),
  C10 (no function override of `printf`/`read`, `curl -q`) and C12.
- **State file:** parsed and never sourced, allow-listed keys and values, mode
  600, outside the repo, resume asks before re-running a published step. That
  is sound with C7 and the C4 keys.
- **Dry run without a terminal (ADR 0036):** it cannot reach a token prompt or
  a state change as long as C5 holds (`require_live` checks the mode and the
  tty; `confirm` fails closed; the live folder is never touched). I agree with
  option 2.
- **`image-bump-build` (ADR 0037):** credential-free and narrow. It needs C6
  for `--ref`, and the `PIN()` sed-only rule. I agree with option 2.
- **Reviewed code on `main`:** see M2 / C3. The check is necessary but not
  sufficient. The plan must tie the check to the script's own repo and state
  the limit in the docs.
- **Inherited-variable unsetting:** incomplete (M1). See C2, C10.
- **Folder guards before `rm -rf`:** kept from today and extended to the
  reader's new `$HOME` folder. Add C7.
- **Digest pinning in `pins.sh`:** sound. Add the `pins.sh`-content rule (C11).
- **No host-side node/pnpm:** S6 is right in intent. Tighten it as in C11.
- **Test migration:** the "no assertion dropped" principle is right. C11
  lists the places where a mechanical migration would weaken a guard.

## What I will check in code mode

1. C1: every step call site is a plain statement; explicit `|| exit` on the
   listed commands; `inherit_errexit`; the failing-guard dispatcher test.
2. C2/C10: the unset list, `local` token names, refusals at start, `curl -q`,
   the env-dump stub test.
3. C3: script-dir = repo top level, tracked and unmodified sourced files, the
   index-bit check, the `RELEASING.md` wording.
4. C4: the `requested` keys, the trap reminder, the revoke-first resume.
5. C5: `require_live` body, `confirm` vs `ask_info`, the live-folder
   untouched B6 assertion.
6. C6-C9: argument regexes, state write, `HOME`/repo checks, `push_image`
   `case` and markers, Phase A path allow-list.
7. C11: diff of `release-files.test.ts`. Every removed `expect` has a
   replacement of equal or greater strength; S2-S6 as specified.
8. gitleaks over the PR commits, semgrep on the changed scripts if installed,
   `npm audit --audit-level=high`; no token, `.npmrc` or `DOCKER_CONFIG`
   written under the repo or `$REL`.

## Unverified hunches (no finding)

- `[ -t 0 ]` in Git Bash under mintty versus Windows Terminal: the plan
  leaves it to QA by hand. If it reports false in mintty, live runs become
  impossible (fails closed, not a security issue).
- A user-installed `.git/hooks/pre-push` runs during step 1/R1's host
  `git push`. The repo sets no `core.hooksPath`, and no token exists at that
  point, so I can find no path to a token.
