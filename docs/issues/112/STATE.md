# State: #112 test: make multi-cluster redis tests stable under load
- Path: fast
- Phase: architecture
- Branch: test/112-multi-cluster-stall-tolerance
- PR: none
- Plan approved by user: no
- Security-sensitive: no
- Review rounds: 0
- Last updated by: architect
## Model log
- pm grooming: sonnet (default) → DONE
- architect plan: opus (default) → DONE
## Open questions
- Gate 2: are the two 8 s `next()` waits (AC16, AC18 last-slot) and the AC18 last-slot 120 s test timeout acceptable as "no assertion loosened"? (recommended: yes)
- Follow-up: C14, AC18 create-if-absent and AC18 take-back still flake under load (not in this spec).
## Deviations from plan
- none
