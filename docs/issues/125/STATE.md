# State: #125 feat(reader): authoring aid for verse texts
- Path: full
- Phase: architecture
- Branch: feat/125-verse-authoring-aid
- PR: #168 (draft, base feat/124-repeat-counter)
- Plan approved by user: no
- Security-sensitive: no
- Review rounds: 0
- Last updated by: security
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (pm NEXT_MODEL) → DONE
- security plan: opus (rule: orchestrator judgment) → PASS
## Gate 1
- Approved by the user 2026-12-03: all pm recommendations in spec.md accepted.
  Q1 CLI only, converter a pure reusable module; Q2 `--out` file or stdout, no
  clipboard; Q3 line-based syntax, exact spelling by the architect; Q4 validate
  with the reader's `parseContentText`, no schema copy; Q5 include the repeat
  marker, contract with #124: optional verse attribute `repeat`, integer
  2-1000, in schema v2; Q6 dir/lang from the header, never inferred, warn on
  he + ltr; Q7 v1 scope per spec; Q8 `apps/reader/tools/`.
- No design step: CLI only, no app UI (orchestrator decision).
## Open questions
- none (the plan depends on #124 adding `repeat` to schema v2; see architecture.md section 2)
## Deviations from plan
- Stacked on #124 (branch feat/124-repeat-counter) which is stacked on #123 (PR #130); merge bottom-up. `origin/feat/124-repeat-counter` did not exist at grooming time, so the branch was cut from `origin/feat/123-verse-display`; the orchestrator merges #124's branch in later.
- Architect merged origin/feat/124-repeat-counter (spec only at the time) and the newer origin/feat/123-verse-display into this branch before planning.
