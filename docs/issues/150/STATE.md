# State: #150 test(sync-server): remaining multi-delivery redis tests flaky under concurrent load (follow-up to #110)
- Path: fast
- Phase: grooming
- Branch: test/150-multi-delivery-load-flakes
- PR: none
- Plan approved by user: no
- Security-sensitive: no
- Review rounds: 0
- Last updated by: pm
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
## Open questions
- Q1. If a test only passes with windows beyond `STALL_TOLERANT`, is a per-test override acceptable, or should it go back to the user? (Default: ask at Gate 2.)
## Deviations from plan
- none
