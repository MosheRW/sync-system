# State: #110 test(sync-server): more redis tests flaky under concurrent load (follow-up to #87)
- Path: fast
- Phase: architecture
- Branch: test/110-redis-load-flakes
- PR: #149
- Plan approved by user: no
- Security-sensitive: no
- Review rounds: 0
- Last updated by: architect
## Model log
- pm groom: opus (rule: Sonnet quota exhausted until 2026-12-02) → DONE
- architect plan: opus (rule: default for open investigation) → DONE
## Open questions
- (resolved, orchestrator 2026-12-01) multi-cluster AC22 / AC25: observed only, not in scope, not blocking. Not seen failing in L1/L2/L3 here; AC22's #112 failure (`Redis connection failed` in `startCluster`) shares the connect deadline this plan raises (architecture.md, Not in scope).
- Gate 2: accept the wait/timeout increases (take-back 8 s, restart-timers 30 s budget, cluster connect deadline 10 s) as "not weakening an assertion"? (recommended: yes)
- Gate 2: open a follow-up issue for multi-delivery's other tests (same cause, failed in L2/L3)? (recommended: yes)
## Deviations from plan
- none
