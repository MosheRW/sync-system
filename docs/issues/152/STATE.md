# State: #152 test(sync-server): remaining default-timing redis tests flaky at CPU saturation (follow-up to #110)
- Path: fast
- Phase: implementation
- Branch: test/152-default-timing-load-flakes
- PR: #160 (draft, base test/150-multi-delivery-load-flakes)
- Plan approved by user: yes (2026-12-02, Gate 2): Q1-Q4 = A
- Security-sensitive: no
- Review rounds: 0
- Last updated by: engineer
- Stacked on #150 / PR #158 (branch test/150-multi-delivery-load-flakes); merge bottom-up
- Part of stack #161.
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
- architect plan: opus (default) → DONE (4 Gate 2 questions, recommendations in architecture.md)
- engineer implement: opus (architect Implementer model) → in progress
## Architect evidence (2026-12-02)
- Quiet gate, marker and foreign-process watcher on every run; no run discarded; diagnostics uncommitted and reverted, scratch test deleted. Details in architecture.md.
- Base quiet N=5 (CPU 7/8/9/14/6 %): six files 52/52 every run. Base stress N=3 (CPU 7/6/6 %): 23 fg failures in the six files; listed tests failed: C8 x2, Q-B5 x1, AC26 x2, C13 x3 (expect: leaderOnline, A stall probe + resync), AC18 fence x1, approvals AC24 x1 (start-up), door-code pause x2 (already STALL_TOLERANT, >2 s stall).
- Injections: AC18 fence lease-lost log missing only when a stall hits the 500 ms command timeout or the 1 s self-fence (3/3 each); on STALL_TOLERANT with the test lease windows logged 9/9. Approvals AC24 leftover = transient lock: key (PTTL 2995 ms, gone in 100 ms) of A late replayed disconnect. No product bug.
- Candidate N=3 under the same load (CPU 5/20/7 %): listed and folded-in tests 9/9 each; in-scope fg failures 23 -> 0.
## Gate 2 decisions (2026-12-02)
- Q1 = A: outage C4 and multi-approvals AC20 come in via the file-level changes; redis-storage-contracts LiveGroups and redis-stored-values record only.
- Q2 = A: no per-test overrides beyond STALL_TOLERANT, no wider asserted windows (AC18 fence, outage); a failure outside the classification bar is BLOCKED with diagnostics.
- Q3 = A: fold in multi-sweep clean stop, AC21 and C12; record only multi-sweep partitioned, multi-liveness AC1-AC4, lease-lock renews while held, redis-privacy AC25.
- Q4 = A: the 1 s latency checks in multi-delivery stay unchanged; an overshoot with no close/fence/resync is an allowed class of the classification bar. Chunk 5 not done.
## Open questions (resolved at Gate 2, see above)
- Q1 (issue): add outage C4, multi-approvals AC20, redis-storage-contracts LiveGroups, redis-stored-values to scope, or only record if they fail again? Architect recommendation: A, outage C4 and AC20 are in via the file-level changes; LiveGroups and stored-values record only.
- Q2 (issue): per-test override beyond `STALL_TOLERANT` (or wider windows for AC18 fence / outage) acceptable, or back to the user? Default: ask at Gate 2. Architect recommendation: A, none (asserted windows stay; only non-asserted windows move to STALL_TOLERANT).
- Q3: should the other files that failed in #150's runs (see spec.md "Observed in #150's runs") join #152's scope? For Gate 2. Architect recommendation: A, fold in multi-sweep clean stop, AC21, C12; record only partitioned, multi-liveness, lease-lock, redis-privacy AC25.
- Q4 (scope addition, #150 Q2 = B): should the two 1 s latency checks in multi-delivery (in-order moves, 12.18 join `worst < 1000`) be measured under concurrent load at all? User decision at Gate 2; no silent weakening. Architect recommendation: A, leave unchanged (class 3 of the classification bar); options A-E in architecture.md.
## Deviations from plan
- none
