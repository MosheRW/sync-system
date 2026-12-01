# State: #122 fix(release): tighten step 6 REL/IMG guards (hand-set REL, symlinks)
- Path: fast
- Phase: architecture (security plan review PASS; awaiting Gate 2)
- Branch: fix/122-step6-rel-img-guards (stacked on #128 / PR #140, from `origin/fix/128-reader-r2-check-mode` at 3b7b30f; retarget or rebase after #140 merges)
- PR: #143 (draft, base fix/128-reader-r2-check-mode; retarget to main after #140 merges)
- Plan approved by user: no
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: security
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted; default sonnet) → DONE
- architect plan: opus (default) → DONE
- security plan: opus (rule: always opus) → PASS
## Open questions
- Gate 2: Q1 push block guard (recommend A: yes, strict), Q2 dry-run REL (recommend B: MODE=dry-run plus a mktemp -d folder), L-3 prose (recommend fold in), L-2 and R3/R4 --ignored (recommend follow-up issues). See architecture.md.
## Deviations from plan
- none
