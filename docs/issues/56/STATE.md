# State: #56 test(server): harden repo-hygiene ci.yml trigger and permissions checks
- Path: fast
- Phase: ready-to-merge
- Branch: test/56-harden-ci-yml-checks
- PR: #107
- Plan approved by user: yes
- Security-sensitive: yes
- Review rounds: 1
- Last updated by: orchestrator (merged origin/main 2026-11-30, full local checks green)
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (rule: when in doubt go higher; possible dependency decision) → DONE
- security plan: opus (rule) → PASS
- engineer implement: opus (Implementer model: opus; security-sensitive) → DONE
- qa review r1: sonnet (NEXT_MODEL) → PASS
- security code r1: opus (rule) → PASS (low L-1 secrets[...]/toJSON(secrets) text check, L-2 no CODEOWNERS; open for Gate 3)
## Gate 2 decisions (user, 2026-11-29)
- ADR 0026 (proposed as 0025): option 2, `yaml` 2.9.1, exact pin `"yaml": "2.9.1"` in `apps/sync-server` devDependencies.
- Security advisory A1: fix in this PR; the policy also rejects job-level `uses:` and `secrets:` keys (reusable-workflow jobs, e.g. `secrets: inherit`), with fixtures.
- Required controls C1-C9 and C11 of `security.md` and advisory A3 (`\r?\n` line splits) are part of the plan; C10 does not apply (option 1 only).
## Open questions
- none
## Deviations from plan
- ADR renumbered 0025 → 0026: #41 merged `0025-join-budget-while-redis-is-unreachable.md` to `main` first. File moved to `docs/decisions/0026-workflow-yaml-parser.md`; references in `architecture.md`, `security.md`, this file and `docs/conventions.md` updated (`spec.md` had none). Commit 1 is `docs(adr): accept 0026 workflow-yaml-parser`.
- ADR Context: the two "escaped key" examples had lost their backslash (security M2); they now hold real escapes.
- Small additions beyond the fixture table: passing fixtures for the list form of `on`, flow-style `permissions` and CRLF line endings (A3); negative fixtures for a top level that is not a mapping, a non-string trigger, empty/missing `on` and `jobs`, a tag on a key. Directives are rejected twice (a column-0 `%` line, and the parsed `%YAML`/`%TAG` state).
