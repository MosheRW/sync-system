# State: #108 fix(release): check that sync-release runs the pinned buildkit before the ghcr push
- Path: fast
- Phase: architecture
- Branch: fix/108-pinned-buildkit-check
- PR: #133
- Plan approved by user: no
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: security
## Model log
- pm groom: opus (rule: sonnet out of quota until Dec 2) → DONE
- architect plan: opus (rule: security-sensitive; NEXT_MODEL) → DONE
- security plan: opus (rule: always opus) → PASS
## Open questions
- #122 (L1/L2 refuse hand-set/symlinked REL/IMG in step 6) and #100 also edit RELEASING.md step 6 nearby; out of scope unless the user folds #122 in at Gate 2.
- Fold #122 into this PR? Default: keep separate (see architecture.md, Overlap).
## Deviations from plan
- none
