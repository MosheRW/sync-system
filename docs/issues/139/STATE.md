# State: #139 fix(release): Node image bump dry run can fail the #92 integrity check on a new image digest
- Path: fast
- Phase: architecture
- Branch: fix/139-node-bump-integrity (stacked on #156 `fix/145-builder-recheck`, which is stacked on #154; merge bottom-up)
- PR: #157 (draft, base fix/145-builder-recheck)
- Plan approved by user: no
- Security-sensitive: yes (release supply-chain integrity: #92 guard path selection, step 2 MODE allow-list, new same-content.ts; architecture.md)
- Review rounds: 0
- Last updated by: security
## Model log
- pm groom: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
- architect plan: opus (NEXT_MODEL opus) → DONE
- security plan r1: opus (rule: security always opus) → PASS
## Open questions
- Q1 → ADR 0029 D2 (Proposed): A run-to-run diff only | B compare with published npm tarballs | C (recommended) content compare vs an old-digest build, checked in the old image
- ADR 0029 D1 (Proposed): 1 (recommended) new MODE=image-bump | 2 reuse MODE=release | 3 skip flag in release:dry-run (rejected, AC5)
## Deviations from plan
- none
