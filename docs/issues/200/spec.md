# Spec: interactive release scripts (#200)

Issue: https://github.com/MosheRW/sync-system/issues/200

## Problem
`RELEASING.md` documents Phase A, Phase B (steps 0-8) and the reader image release (R1-R6) as long copy-paste bash blocks. Copy-paste is error-prone (skipped steps, wrong version, a token typed in the wrong place) and hard to resume after a terminal closes. The user decided against a Release Manager agent; instead the `release` skill holds the rules and interactive scripts guide the **maintainer** through the same steps, keeping every existing constraint (credential split, bash only, y/N before changes, dry run).

## User stories
- As the maintainer, I want a script that walks me through Phase A, so that the release PR (changesets, version bump, changelog, dry run) is prepared the same way every time.
- As the maintainer, I want a script that walks me through Phase B, so that tag, build, npm publish, token revoke, server image push and GitHub release happen in order, with the credential split enforced.
- As the maintainer, I want a script for the reader image release (R1-R6), so that the reader ships with its own version and tag without copy-paste.
- As the maintainer, I want to resume an interrupted release in another terminal, so that a closed shell does not force a restart.
- As QA, I want a dry-run mode for every script, so that I can validate the flow without credentials, publishing or pushing.
- As a reviewer, I want the scripts to stay in sync with `RELEASING.md`, so that docs and tooling do not drift.

## Acceptance criteria
General
- [ ] One entry script `scripts/release/release.sh` with subcommands `phase-a`, `phase-b`, `reader`, sharing checks and resume state. Pure bash for the operator flow; the existing TypeScript checks still run inside the build container. Scripts are bash only, start with `set -euo pipefail`, never use `-x`, and run in Git Bash on Windows (`export MSYS_NO_PATHCONV=1`, `cygpath -m` for host paths passed to docker).
- [ ] Every step that changes state outside the maintainer's machine (git tag/push, image push, npm publish, token use, GitHub release creation) and the removal of the release folder itself shows what it will do and asks y/N; default is No. Local, credential-free check builds (step 2 build container, step 6 check build, reader R2/R3) and clearing the script's own subfolders inside the guarded release folder run without a prompt, because they also run in the dry run, which cannot prompt (ADR 0036).
- [ ] Every script has a dry-run mode that performs no publish, push, tag push, registry login or release creation, and needs no credential; it exits 0 on a clean run and prints each skipped step.
- [ ] Working folders are outside the repo (`$HOME/sync-release-$V` or `mktemp -d`); before deleting, the script refuses symlinks and unexpected paths.
- [ ] All images are pinned by tag and digest, taken from one place (no new unpinned image); the BuildKit reference is identical wherever used (existing `release-files.test.ts` still passes).
- [ ] Non-interactive use (no TTY) fails with a clear message instead of proceeding.

Credentials
- [ ] Tokens are read only at a `read -rs` prompt inside a `( ... )` subshell with `trap ... EXIT` cleanup; never from arguments, env files, or shell history, and never echoed or logged.
- [ ] Credential split is preserved: host does git, docker build/push (git login and registry tokens); build container has no credential; publish container gets only the npm token and runs no project code, no clone, no install.
- [ ] A test (or static check) fails if a token variable is passed via argv, written to a file inside the repo, or if `-x` appears.

Phase A (release PR)
- [ ] Guides: changeset check, version bump, changelog, dry run; stops on a dirty tree or wrong branch.
- [ ] Only reports the release PR state (CI status, reviews) read-only via `gh`; it does not wait for or require Copilot's review and has no dependency on the review/Auto-fix workstream; never runs `gh pr merge`, `gh pr review --approve`, or closes anything.

Phase B and reader
- [ ] Refuses to start until the release PR merge commit is on `origin/main` and the working tree is at that commit (the check RELEASING.md step 1 does); prints which check failed.
- [ ] Reader and server are separate runs (separate versions and tags, ADR 0023). `phase-b` covers steps 0-8 of `RELEASING.md` in order; `reader` covers R1-R6, using tag `reader-vX.Y.Z` and the reader's own version files.
- [ ] The npm token is requested only immediately before publish and the script walks through revoking it and verifying the registry afterwards.
- [ ] Each completed step is recorded in a plain `key=value` state file in `$HOME/sync-release-$V/` (the reader uses its own folder), never holding secrets, so a rerun in another terminal offers to resume at the next step; it replaces the manual re-export steps of "Resume in another terminal"; resume never re-runs a published step without asking.

Docs and tests
- [ ] New scripts live in `scripts/release/` with tests in `scripts/release/*.test.ts` style. Static checks always run in CI; the dry-run execution test is skipped when Docker is not available. Existing tests keep passing; the repo's lint, typecheck and test checks pass.
- [ ] The scripts are the single source: `RELEASING.md` describes them plus a short manual-recovery section, with no duplicated copy-paste blocks; the `release` skill is updated if its rules change.
- [ ] No agent invokes the credential steps in CI or in the pipeline; QA validates through dry run only.

## Relation to the "PR review and merge automation" workstream
Separate workstream (planned branch `chore/copilot-review-autofix`, not yet merged or in a PR): Copilot review on each PR, Copilot comments fed to triage, Auto-fix PR monitoring; the human merges and nothing auto-merges.
- **Before merge:** the Phase A release PR goes through that review and automation like any PR (Copilot review, triage, Auto-fix for CI failures and conflicts). The Phase A script may read the PR state (CI green, reviews resolved) but never merges or approves.
- **After merge:** Phase B and the reader scripts start only after the human merge and verify the merge commit is on `origin/main` (RELEASING.md step 1).
- This feature has no code dependency on that workstream; Phase A only reports PR state and does not wait on Copilot (decision 5).

## Out of scope
- CI / GitHub Actions automation of any release step.
- An agent (or the Release Manager idea) running Phase B or reader steps; agents never run credential steps.
- Auto-merge, auto-approve, or any script that merges the release PR.
- Changing the credential model, versioning scheme (ADR 0016, 0023), image names or registries.
- Node image bumps (ADR 0029) and first-release ownership setup beyond what steps 0 and R0 already say.
- PowerShell or cmd versions.
- Implementing the review/Auto-fix workstream.

## Decisions (Gate 1)
1. One entry script `release.sh` with subcommands (`phase-a`, `phase-b`, `reader`), sharing checks and resume state.
2. Location: `scripts/release/`.
3. Tests: yes, in `scripts/release/*.test.ts` style. Static checks always run in CI; the dry-run execution test is skipped when Docker is not available.
4. Resume: plain `key=value` state file in `$HOME/sync-release-$V/` (the reader uses its own folder), never holding secrets; replaces the manual re-export steps of "Resume in another terminal".
5. Phase A only reports the release PR's state (CI, reviews); it does not wait for or require Copilot's review. No dependency on the review/Auto-fix workstream.
6. The scripts become the single source; RELEASING.md describes them, plus a short manual-recovery section (no duplicated copy-paste blocks).
7. Pure bash for the operator flow; the existing TypeScript checks still run inside the build container.
8. Reader and server are separate runs (separate versions and tags, ADR 0023).

## Decisions (review round 1)
1. The y/N criterion is narrowed (triage r1, Q4, option a): it covers changes outside the maintainer's machine and removing the release folder itself. Local credential-free check builds and clearing the script's own subfolders inside the guarded release folder run without a prompt, since the dry run runs them too and cannot prompt (ADR 0036).

## Open questions
None.
