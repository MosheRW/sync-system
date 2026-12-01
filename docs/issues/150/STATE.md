# State: #150 test(sync-server): remaining multi-delivery redis tests flaky under concurrent load (follow-up to #110)
- Path: fast
- Phase: implementation
- Branch: test/150-multi-delivery-load-flakes
- PR: #158
- Plan approved by user: yes (2026-12-01, Gate 2): Q1 = A
- Security-sensitive: no
- Review rounds: 0
- Last updated by: engineer
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
- architect plan: opus (default) → DONE
- engineer implement: opus (architect Implementer model; Sonnet unavailable) → in progress
## Open questions
- Q1. If a test only passes with windows beyond `STALL_TOLERANT`, is a per-test override acceptable, or should it go back to the user? (Default: ask at Gate 2.) Architect recommendation: no per-test override in this PR (none needed, 60/60 under load); a later stress failure on STALL_TOLERANT goes back to the user as BLOCKED. Answered at Gate 2 (2026-12-01): A, no per-test override.
## Architect evidence (2026-12-01)
- Quiet gate before every run; no run discarded (17:49-18:07 busy, no run started). Details in architecture.md.
- Quiet N=5: 10/10 every run. Baseline stress N=3 (unchanged file): 8 of the listed tests failed, 15 failures in total (9 executions per test); lock/removal 0/9.
- Lagging link: injections show the stall probe (~630 ms) or the self-fence (~1250 ms) closing with 1001 before the 1 s barrier on FAST timings; on STALL_TOLERANT the barrier always wins. No product bug.
- Candidate (all tests on STALL_TOLERANT) N=3: 60/60 fg executions pass.
## Deviations from plan
- none
