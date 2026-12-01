# State: #122 fix(release): tighten step 6 REL/IMG guards (hand-set REL, symlinks)
- Path: fast
- Phase: merged (PR #143 merged 2026-12-01 as 81a6ed2, stack #144 after #140)
- Branch: fix/122-step6-rel-img-guards (stacked on #128 / PR #140, from `origin/fix/128-reader-r2-check-mode` at 3b7b30f; part of stack #144)
- PR: #143 (ready for review, base fix/128-reader-r2-check-mode; part of stack #144, merged by the user, #140 first, then #143)
- Plan approved by user: yes (2026-12-01, Gate 2): Q1 = A (guard the push block too, no MODE exception); Q2 = B (dry-run REL only with MODE=dry-run and a tmp.* folder directly under ${TMPDIR:-/tmp}); L-3 prose folded in (chunk 5); F-1 `[ -O "$REL" ]` declined; L-2 builder re-check (chunk 6) and R3/R4 --ignored (chunk 7) dropped, to follow-up issues
- Security-sensitive: yes
- Review rounds: 1 (QA r1: PASS)
- Last updated by: pm
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted; default sonnet) → DONE
- architect plan: opus (default) → DONE
- security plan: opus (rule: always opus) → PASS
- engineer implement: opus (plan; rule) → DONE
- qa review r1: opus (rule: Sonnet quota exhausted; default sonnet) → PASS
- security code r1: opus (rule: security always opus) → PASS (no findings; cross-spawn audit tracked in #142)
## Open questions
- none (Gate 2 decided 2026-12-01, see above)
## Deviations from plan
- Behavioural test (test plan item 4) uses `spawnSync` instead of `execFileSync`, to read the exit code and output of refused cases without a throw. It adds cases beyond the plan's list: `MODE=release`/`check` with the Phase B REL (pass), a trailing `/` on the dry-run REL (pass), `/..`, a folder outside TMPDIR, `MODE=check`/`DRY-RUN`/unset with a dry-run REL, and a dry-run REL whose IMG is a symlink (all refused).
- The behavioural test is skipped on Windows as planned. Locally it was also run once on Windows with a temporary, uncommitted `cygpath -u` conversion of REL (Git Bash rewrites HOME/TMPDIR to /c/... form), and it passed. Mutation checks (symlink line moved below `rm -rf`; `-L` tests removed; dry-run dirname/basename check removed) each made the new tests fail.
- Chunk 5 adds one `toContain` pin for the L-3 sentence (the plan's optional pin).
- Observation, not changed (AC5): the existing #90 test `refuses an empty REL in both step 6 blocks` picks its `push` block with `docker buildx build `, which also matches the check block's `--load` build, so its push-side asserts actually look at the check block. The new #122 push-block test selects the block by ` --push` and pins the push block's guard order itself.
