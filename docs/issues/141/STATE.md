# State: #141 test(server): apply the workflow policy to every workflow file, not just ci.yml
- Path: fast
- Phase: implementation
- Branch: test/141-workflow-policy-all-files
- PR: #153
- Plan approved by user: yes (Gate 2, 2026-12-01)
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: engineer
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
- architect plan: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
- security plan: opus (rule: always opus) → PASS
- engineer implement: opus (rule: Sonnet quota exhausted; security-sensitive plan) → in progress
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
  SHA pins on parsed workflow yaml`).
