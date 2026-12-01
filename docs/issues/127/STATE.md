# State: #127 test(sync-server): heartbeat 'keeps a client that answers pings' flaky under load
- Path: fast
- Phase: architecture
- Branch: test/127-heartbeat-pong-flake
- PR: #147
- Plan approved by user: no
- Security-sensitive: no
- Review rounds: 0
- Last updated by: architect
## Model log
- pm groom: opus (rule: Sonnet quota exhausted until 2026-12-02) → DONE
- architect plan: opus (rule: Sonnet quota exhausted; pm NEXT_MODEL sonnet) → DONE
## Open questions
- Resolved in architecture.md: AC2 = 10 quiet runs + 5 load iterations (target test 15/15), as in #112.
## Deviations from plan
- none
