# State: #185 feat: finished button
- Path: full
- Phase: architecture
- Branch: feat/185-finished-button
- PR: #188
- Plan approved by user: no
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: security
## Model log
- pm grooming: sonnet (default) → DONE
- designer: sonnet (NEXT_MODEL from pm; small UI) → DONE
- designer update: sonnet (default) → DONE
- architect: opus (NEXT_MODEL + rule: protocol/security) → DONE
- security plan: opus (rule) → PASS
## Open questions
- Gate 2: ADR 0039 (flags on the group record; in Redis mode they sit in Redis memory under the group TTL, see architecture.md section 2)
- Gate 2: "silently ignore" while off is a plain `finished.ack` with `finished: false` (no error), so requests never hang
- Gate 2 (security F1): add a per-group press cap (20/s per group per instance) beyond Gate 1's per-connection limit? See security.md
- Gate 2 (security F2): hide the leader count while total < 2? (documenting the de-anonymization limit is required either way)
## Deviations from plan
- none
