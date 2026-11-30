# State: #91 ci: ESLint needs >1.5 GB heap, release step 2 fails on a 2 GB Docker engine
- Path: fast
- Phase: validation
- Branch: fix/91-eslint-heap
- PR: #119
- Plan approved by user: yes
- Security-sensitive: no
- Review rounds: 2
- Last updated by: qa
## Model log
- pm groom: sonnet (default) → DONE
- architect plan: opus (NEXT_MODEL) → DONE
- engineer implement: sonnet (architect Implementer model) → cut off by usage limit after chunk 1
- engineer continue: opus (rule: continuations) → DONE
- qa review r1: opus (sonnet unavailable: weekly usage limit) → PASS
- security code r1: opus (rule) → PASS (low 1: no `--` separator before lint targets; `..` accepted in glob parent)
- engineer fix r1 (security low advisory, user request at Gate 3): opus (rule: fix rounds) → DONE
- qa review r2: opus (rule: round 2) → PASS
- security code r2: opus (rule) → PASS (round-1 low resolved)
## QA verdict
- Round 1: PASS. Lint, typecheck and all tests green; AC 3/3 met; RELEASING.md step 2 Docker dry run at 2 GB not run (Docker engine unavailable), left to the next release dry run.
- Round 2: PASS. Delta 1023f55..f1eb921 (lint argv `--` separator, `--ignore-pattern=` form, `.`/`..` glob guard); release tests 138/138, typecheck and lint green; planted lint errors in a package, an app, scripts and a root file all caught; no findings. 2d90d4e unsigned (no agent trailer; likely orchestrator).
## Decisions (Gate 2, 2026-11-29)
- D1: option A + C (per-directory lint via scripts/release/lint.ts, plus a 2 GB minimum stated in RELEASING.md step 2 with the measured peak). No ADR file; recorded on the Lint row of docs/conventions.md.
## Open questions
- none
## Deviations from plan
- Fix r1 (security low 1): besides the `--` separator, the root run's ignore patterns use the `--ignore-pattern=<dir>/**` form (ESLint 9 rejects a separate value starting with `-`). Glob parents with a `.` or `..` segment throw.
- `scripts/release/lint.ts` also exports `diskFs(root)` (the real-disk `FsLike`), reused by the real-repo guard test instead of a second copy.
