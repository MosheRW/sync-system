# State: #185 feat: finished button
- Path: full
- Phase: architecture
- Branch: feat/185-finished-button
- PR: none
- Plan approved by user: no
- Security-sensitive: yes
- Review rounds: 0
- Last updated by: architect
## Model log
- pm grooming: sonnet (default) → DONE
- designer: sonnet (NEXT_MODEL from pm; small UI) → DONE
- designer update: sonnet (default) → DONE
- architect: opus (NEXT_MODEL + rule: protocol/security) → DONE
## Open questions
- Gate 2: ADR 0039 (flags on the group record; in Redis mode they sit in Redis memory under the group TTL, see architecture.md section 2)
- Gate 2: "silently ignore" while off is a plain `finished.ack` with `finished: false` (no error), so requests never hang
## Deviations from plan
- none
