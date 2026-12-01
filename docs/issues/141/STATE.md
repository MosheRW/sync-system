# State: #141 test(server): apply the workflow policy to every workflow file, not just ci.yml
- Path: fast
- Phase: merged (PR #153 merged 2026-12-01 as a971ed2)
- Branch: test/141-workflow-policy-all-files
- PR: #153
- Plan approved by user: yes (Gate 2, 2026-12-01)
- Security-sensitive: yes
- Review rounds: 1
- QA verdict (round 1): PASS (lint, typecheck, server tests green; AC1-AC4 met; no blocking findings)
- Last updated by: orchestrator
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
- architect plan: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
- security plan: opus (rule: always opus) → PASS
- engineer implement: opus (rule: Sonnet quota exhausted; security-sensitive plan) → DONE
- qa validate: opus (rule: Sonnet quota exhausted; security-sensitive) → PASS
- security code: opus (rule: always opus) → PASS (low A-1 cross-spawn: resolved by #142 / PR #155, merged origin/main into this branch, `pnpm audit` clean; low A-2 no symlink fixture, accepted)
## Open questions
- none (architect chose enumerate-all, see architecture.md)
## Gate 2 decisions (user, 2026-12-01)
- Plan approved as written in architecture.md (3 chunks).
- security.md M-1 folded into this PR: a parsed-YAML check that every
  `uses` in every workflow file is pinned to a 40-hex commit SHA (catches
  flow style and quoted keys), next to the existing line check. Own chunk,
  before the docs chunk.
- L-1..L-4 accepted, no action.
## Deviations from plan
- M-1 folded in by user decision (extra chunk `test(server): check action
  SHA pins on parsed workflow yaml`). It adds `actionPinViolations` and
  `actionPinDirectoryViolations` to `workflow-policy.ts`, sharing the one
  directory listing (R1); `workflowPolicyViolations` is unchanged (R5).
- Extra commit `docs(state): record plan approval for #141` before chunk 1,
  to record the Gate 2 decisions.
- R8 mutation check (manual, not committed): pointed `workflowsDir` in
  `repo-hygiene.test.ts` at an empty temp dir; all three per-file "CI
  workflow" tests failed (`expected [] to include 'ci.yml'`), the other
  three still passed. Reverted; the empty-dir and missing-dir violations
  themselves are covered by the temp-dir fixtures.
