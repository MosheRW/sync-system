# State: #91 ci: ESLint needs >1.5 GB heap, release step 2 fails on a 2 GB Docker engine
- Path: fast
- Phase: implementation
- Branch: fix/91-eslint-heap
- PR: #119
- Plan approved by user: yes
- Security-sensitive: no
- Review rounds: 0
- Last updated by: engineer
## Model log
- pm groom: sonnet (default) → DONE
- architect plan: opus (NEXT_MODEL) → DONE
- engineer implement: sonnet (architect Implementer model) → cut off by usage limit after chunk 1
- engineer continue: opus (rule: continuations) → DONE
## Decisions (Gate 2, 2026-11-29)
- D1: option A + C (per-directory lint via scripts/release/lint.ts, plus a 2 GB minimum stated in RELEASING.md step 2 with the measured peak). No ADR file; recorded on the Lint row of docs/conventions.md.
## Open questions
- none
## Deviations from plan
- `scripts/release/lint.ts` also exports `diskFs(root)` (the real-disk `FsLike`), reused by the real-repo guard test instead of a second copy.
