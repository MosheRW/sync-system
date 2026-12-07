# State: #185 feat: finished button
- Path: full
- Phase: implementation
- Branch: feat/185-finished-button
- PR: #188
- Plan approved by user: yes (Gate 2, 2026-12-08)
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: engineer
## Model log
- pm grooming: sonnet (default) → DONE
- designer: sonnet (NEXT_MODEL from pm; small UI) → DONE
- designer update: sonnet (default) → DONE
- architect: opus (NEXT_MODEL + rule: protocol/security) → DONE
- security plan: opus (rule) → PASS
## Open questions
- none
## Gate 2 decisions (2026-12-08)
- ADR 0039 A1 accepted; "in memory" includes the ephemeral Redis store (security F3); documented in the operator guide
- Security F1: per-group press cap 20/s per group per instance, before the lock, `RATE_LIMITED` with only `retryAfterMs` (amends Gate 1 decision 3)
- Security F2: count always shown when total > 0 (no hiding below 2); small-group limit documented (C13)
- "Silently ignore" while off = plain `finished.ack` with `finished: false`
## Deviations from plan
- none
