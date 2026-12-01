# State: #152 test(sync-server): remaining default-timing redis tests flaky at CPU saturation (follow-up to #110)
- Path: fast
- Phase: grooming
- Branch: test/152-default-timing-load-flakes
- PR: none
- Plan approved by user: no
- Security-sensitive: no
- Review rounds: 0
- Last updated by: pm
- Stacked on #150 / PR #158 (branch test/150-multi-delivery-load-flakes); merge bottom-up
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
## Open questions
- Q1 (issue): add outage C4, multi-approvals AC20, redis-storage-contracts LiveGroups, redis-stored-values to scope, or only record if they fail again?
- Q2 (issue): per-test override beyond `STALL_TOLERANT` (or wider windows for AC18 fence / outage) acceptable, or back to the user? Default: ask at Gate 2.
- Q3: should the other files that failed in #150's runs (see spec.md "Observed in #150's runs") join #152's scope? For Gate 2.
- Q4 (scope addition, #150 Q2 = B): should the two 1 s latency checks in multi-delivery (in-order moves, 12.18 join `worst < 1000`) be measured under concurrent load at all? User decision at Gate 2; no silent weakening.
## Deviations from plan
- none
