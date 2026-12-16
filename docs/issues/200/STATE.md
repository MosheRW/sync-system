# State: #200 feat: interactive release scripts for the maintainer
- Path: full
- Phase: validation
- Branch: feat/200-interactive-release-scripts
- PR: #201 (ready for review, base chore/devops-agent)
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 3
- Last updated by: qa
## Model log
- pm grooming: sonnet (default) → DONE
- pm gate1-update: sonnet (default) → DONE
- architect plan: opus (default/NEXT_MODEL) → DONE
- security plan: opus (rule) → FAIL
- architect revise-1: opus (rule) → DONE (all 12 security controls adopted, none declined; see architecture.md "Security")
- security plan round 2: opus (rule) → PASS
- engineer implement: opus (Implementer model) → DONE (resumed twice after API rate-limit stops; chunks 1-11 pushed)
- qa review r1: opus (NEXT_MODEL) → FAIL (4 blocking: phase-a host pnpm and reader dry-run smoke fail in Git Bash under MSYS_NO_PATHCONV; D1 cannot pass; y/N missing before local builds and subfolder deletes vs spec AC)
- triage r1: opus (rule) → FAIL (FIX-NOW Q1, Q2, Q3a, Q3b, S1, S2; ASK-USER Q4; 1 follow-up later)
- engineer fix r1: opus (rule) → DONE (Q1, Q2, Q3a, Q3b, S1, S2 fixed; merged origin/chore/devops-agent first; real reader dry run exit 0 at b3855c5; D1 pass at 9aa552d; resumed once after a weekly-limit stop)
- pm spec-update (Q4): sonnet (default) → DONE
- qa review r2: opus (rule) → PASS (6 FIX-NOW items verified; AC1, AC2 (narrowed), AC3, AC10, AC16 met; real phase-a --dry-run exit 0; Docker down, so reader/phase-b dry runs and D1 not re-run: judged on the engineer's results (b3855c5, 9aa552d); 1 advisory: RELEASING.md:191 y/N wording)
- triage r2: opus (rule) → PASS (3 findings: 2 REAL, 1 NOISE; FOLLOW-UP-LATER Q7 (RELEASING.md y/N wording), ACCEPT Q8, DISMISS S3; no FIX-NOW, no ASK-USER)
- engineer fix (merge main): opus (rule) → DONE (merged origin/chore/devops-agent, which now carries main, at e023287; one conflict in docs/conventions.md (next free ADR number); ADRs renumbered at dad7a76; install, lint, typecheck, test incl. RELEASE_SH_BASH_TESTS=1 green; Docker down, D1 and Docker-backed checks not run)
- qa review r3 (main merge): opus (rule) → PASS (#199 e1bb233 and #201 e023287/dad7a76/b80eacb verified; lint incl. link check, typecheck, test incl. RELEASE_SH_BASH_TESTS=1 green; Docker down, Docker checks not run; #199 and #201 were merged at 2026-12-16 17:44 UTC (main 2936efc, tree identical to b80eacb) during this review, so this STATE commit is on the branch only, not on main)
## Open questions
- None.
## Gate 2 decisions (user)
- ADR 0041 (numbered 0036 at Gate 2): option 2, Accepted.
- ADR 0042 (numbered 0037 at Gate 2): option 2, Accepted.
- Q1: the Docker-backed dry-run test (D1) runs only when RELEASE_DRY_RUN_DOCKER=1 is set and Docker is available; otherwise skipped.
- Security round-2 advisories M4, L7, L8, L9, L10, L11 are in scope, with the round-2 conditions on the accepted C4 deviations.
## Deviations from plan
- Stacked on chore/devops-agent (PR #199); the architect opens the draft PR with base chore/devops-agent and retargets to main after #199 merges.
- tag_and_push: one shared helper for step 1 and R1 (a single `git tag -a` line); a re-run accepts an existing identical tag and never moves it.
- publish_checks is split out of step_4_publish so the dry run's step_4_dry_run runs the same pre-token checks.
- release.sh order: the C3 script-dir/top-level tie runs after argument parsing and the C10 refuse-or-warn decision, so the B9 refusals come first (L8 order kept: detection first).
- Phase A helper named fixed_group_version (not phase_a_versions), so `$(...)` callers don't match the C1 step-name pattern.
- The reader dry run uses REL=mktemp -d with IMG=REL/image (dry_dir_guard), like the Phase B dry run.
- Behavioural bash tests skip on Windows unless RELEASE_SH_BASH_TESTS=1 (Git Bash); on Linux they always run. B3 cases with a trailing line break run on Linux only (Windows drops it from argv).
- Test stubs live in scripts/release/test-fixtures/stub-bin (docker, gh, curl, git); they log argv, stdin and env, never reach a network.
- Chunk 9/10 sequencing: chunk 9 added the script-side replacement of every RELEASING.md block test while the blocks still existed; chunk 10 removed the blocks and the block tests together and rewrote the prose tests.
- RELEASING.md holds no image digest anymore (also not in prose); the BuildKit pin is referred to as BUILDKIT_IMAGE in pins.sh.
- D1 (Docker-backed dry run) was not run by the engineer (gated on RELEASE_DRY_RUN_DOCKER=1); the stubbed dry runs (B6) and manual stubbed runs of all three dry runs passed.
- Fix r1 (Q3a/Q3b): the real D1 run needed three more test-only changes beyond triage's text: the nested clone in the build container gets the branch `release-sh-test-nested` (its default branch is `release-sh-test`, where Phase A refuses); D1 passes `ProgramFiles`/`ProgramData` so Docker Desktop finds the buildx plugin; and D1 sets `SMOKE_TMP` to this checkout's git-ignored `apps/reader/tools/smoke/.work` because its clone sits under the system temp folder (bind-mount hang). A host `DOCKER_CONFIG` attempt (d499c80) did not help and was reverted in 27a2dc5.
- Fix r1 (Q2): the C2 unset test treats `IMAGE` as a child-environment name (it is only set in the smoke's environment); the test's unset-list regex now anchors on `unset V ...`, since S2 adds a separate `unset CDPATH` line.
- Fix r1 (S2): RELEASING.md lists the new refused names and the `CDPATH` reset.
- Merge main (via #199): main merged ADRs 0036-0040 for the reader schema v3 work, so this PR's ADRs 0036 (release dry run) and 0037 (Node image bump entry) were renumbered to 0041 and 0042 (dad7a76), with every reference updated; the next free ADR number is 0043. Commit subjects already pushed (e.g. `docs(adr): accept 0036 ...`) keep the old numbers.
