# State: #122 fix(release): tighten step 6 REL/IMG guards (hand-set REL, symlinks)
- Path: fast
- Phase: grooming
- Branch: fix/122-step6-rel-img-guards (stacked on #128 / PR #140, from `origin/fix/128-reader-r2-check-mode` at 3b7b30f; retarget or rebase after #140 merges)
- PR: none
- Plan approved by user: no
- Security-sensitive: tbd (architect decides)
- Review rounds: 0
- Last updated by: pm
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted; default sonnet) → DONE
## Open questions
- Apply the tightened guard to step 6's push block too? (PM recommends yes, per #108 security review.)
- Is `MODE=dry-run` alone enough to accept a non-release `REL`, or should dry-run also require a temp-dir `REL`?
- Gate 2 optional items from #108 security review: L-2 builder re-check before build, L-3 context vs endpoint, R3/R4 clean-tree `--ignored`.
## Deviations from plan
- none
