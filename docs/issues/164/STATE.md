# State: #164 chore: small pre-existing findings from #150/#152/#151 reviews
- Path: fast
- Phase: validation
- Branch: chore/164-review-findings
- PR: #165
- Plan approved by user: yes (Gate 2, 2026-12-03)
- Security-sensitive: no
- Review rounds: 2 (round 1 both PASS; fix round 1 applied security L1/L2 and QA advisory 1; round 2 QA PASS)
- Last updated by: qa
- Stack: Stacked on #166, merge bottom-up: #166 -> #165 -> #167
## Model log
- pm groom: sonnet (default) → DONE
- architect plan: opus (default) → DONE
- engineer implement: sonnet (architect Implementer model) → DONE
- qa validation round 1: sonnet (NEXT_MODEL) → PASS
- engineer fix round 1: opus (rule: fix rounds opus) → DONE
- qa validation round 2: opus (rule: round 2 opus) → PASS
## Open questions
- none
## Deviations from plan
- AC1 (minimatch >= 11.0.7) folded into #163's lockfile refresh
  (orchestrator decision); verified here only, no lockfile change on this
  branch.
- Fix round 1: security L1 resolved by tightening RELEASE_CLAIM's Lua
  bound to `at < 2^53` (matches parseTimer) instead of only correcting the
  comment; a `{"at":2^53}` case was added to the invalid-timer tests.
