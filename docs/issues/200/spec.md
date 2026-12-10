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
- [ ] Scripts are bash only, start with `set -euo pipefail`, never use `-x`, and run in Git Bash on Windows (`export MSYS_NO_PATHCONV=1`, `cygpath -m` for host paths passed to docker).
- [ ] Every step that changes state (git tag/push, docker build/push, npm publish, token use, release creation, deleting a folder) shows what it will do and asks y/N; default is No.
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
- [ ] May report the release PR state (CI status, unresolved reviews) read-only via `gh`; never runs `gh pr merge`, `gh pr review --approve`, or closes anything.

Phase B and reader
- [ ] Refuses to start until the release PR merge commit is on `origin/main` and the working tree is at that commit (the check RELEASING.md step 1 does); prints which check failed.
- [ ] Phase B covers steps 0-8 of `RELEASING.md` in order; the reader script covers R1-R6, using tag `reader-vX.Y.Z` and the reader's own version files.
- [ ] The npm token is requested only immediately before publish and the script walks through revoking it and verifying the registry afterwards.
- [ ] Each completed step is recorded in a state file outside the repo so a rerun in another terminal offers to resume at the next step (see open question 4); resume never re-runs a published step without asking.

Docs and tests
- [ ] New scripts live in the agreed location with tests in `scripts/release/*.test.ts` style; existing tests keep passing; the repo's lint, typecheck and test checks pass.
- [ ] `RELEASING.md` references the scripts and its copy-paste blocks stay accurate (kept as the manual fallback, or replaced; see open question 6); the `release` skill is updated if its rules change.
- [ ] No agent invokes the credential steps in CI or in the pipeline; QA validates through dry run only.

## Relation to the "PR review and merge automation" workstream
Separate workstream (planned branch `chore/copilot-review-autofix`, not yet merged or in a PR): Copilot review on each PR, Copilot comments fed to triage, Auto-fix PR monitoring; the human merges and nothing auto-merges.
- **Before merge:** the Phase A release PR goes through that review and automation like any PR (Copilot review, triage, Auto-fix for CI failures and conflicts). The Phase A script may read the PR state (CI green, reviews resolved) but never merges or approves.
- **After merge:** Phase B and the reader scripts start only after the human merge and verify the merge commit is on `origin/main` (RELEASING.md step 1).
- This feature has no code dependency on that workstream; whether Phase A should wait on Copilot is an open question.

## Out of scope
- CI / GitHub Actions automation of any release step.
- An agent (or the Release Manager idea) running Phase B or reader steps; agents never run credential steps.
- Auto-merge, auto-approve, or any script that merges the release PR.
- Changing the credential model, versioning scheme (ADR 0016, 0023), image names or registries.
- Node image bumps (ADR 0029) and first-release ownership setup beyond what steps 0 and R0 already say.
- PowerShell or cmd versions.
- Implementing the review/Auto-fix workstream.

## Open questions
1. One script with subcommands (`release.sh phase-a|phase-b|reader`) or one script per phase?
2. Location: `scripts/release/` (already holds TS checks and tests) or `scripts/deploy/`?
3. Must the bash scripts have tests in `scripts/release/*.test.ts` style (static checks plus dry-run execution), and is a dry-run test in CI acceptable given Docker may be missing there?
4. Resume across terminals: state file location and format (e.g. `$HOME/sync-release-$V/state`), and how it matches the existing "Resume in another terminal" section of RELEASING.md?
5. Should Phase A wait for or require Copilot's review and resolved threads before the script says "ready to merge", or only report state? Depends on the review/Auto-fix workstream landing first.
6. Keep the RELEASING.md bash blocks as manual fallback, or make the scripts the single source and have the docs only describe them?
7. Should the scripts be written in TypeScript with a bash wrapper, or pure bash (the constraint says bash only for operator blocks)?
8. Reader and server in one Phase B run, or strictly separate runs?
