# State: #139 fix(release): Node image bump dry run can fail the #92 integrity check on a new image digest
- Path: fast
- Phase: implementation
- Branch: fix/139-node-bump-integrity (stacked on #156 `fix/145-builder-recheck`, which is stacked on #154; merge bottom-up)
- PR: #157 (draft, base fix/145-builder-recheck)
- Plan approved by user: yes (Gate 2, 2026-12-01)
- Security-sensitive: yes (release supply-chain integrity: #92 guard path selection, step 2 MODE allow-list, new same-content.ts; architecture.md)
- Review rounds: 0
- Last updated by: engineer
## Model log
- pm groom: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
- architect plan: opus (NEXT_MODEL opus) → DONE
- security plan r1: opus (rule: security always opus) → PASS
## Gate 2 decisions (2026-12-01)
- ADR 0029 D1: option 1, new `MODE=image-bump` (Accepted)
- ADR 0029 D2 (spec Q1): option C, content compare against an old-digest build, run in the old image (`scripts/release/same-content.ts`) (Accepted)
## Open questions
- none
## Deviations from plan
- none
