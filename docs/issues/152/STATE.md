# State: #152 test(sync-server): remaining default-timing redis tests flaky at CPU saturation (follow-up to #110)
- Path: fast
- Phase: ready-to-merge (QA r1 PASS, security r1 PASS; part of stack #161, Gate 3 with the whole stack)
- Branch: test/152-default-timing-load-flakes
- PR: #160 (ready for review, base test/150-multi-delivery-load-flakes)
- Plan approved by user: yes (2026-12-02, Gate 2): Q1-Q4 = A
- Security-sensitive: no
- Review rounds: 1
- Last updated by: orchestrator
- Stacked on #150 / PR #158 (branch test/150-multi-delivery-load-flakes); merge bottom-up
- Part of stack #161.
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
- architect plan: opus (default) → DONE (4 Gate 2 questions, recommendations in architecture.md)
- engineer implement: opus (architect Implementer model) → BLOCKED (classification bar: AC18 fence failure outside the classes; AC19 3 allowed-class failures > 2)
- engineer implement (resumed after Q5/Q6): opus (architect Implementer model) → DONE
- qa review r1: opus (NEXT_MODEL) → PASS
- security code r1: opus (rule) → PASS (0 critical/high/medium; 3 low: local paths in architecture.md, fixed by the orchestrator; ws GHSA-37g9-w4hg-h9qr and eslint>minimatch GHSA-cf2h-pxjq-68xw already on base)
## Architect evidence (2026-12-02)
- Quiet gate, marker and foreign-process watcher on every run; no run discarded; diagnostics uncommitted and reverted, scratch test deleted. Details in architecture.md.
- Base quiet N=5 (CPU 7/8/9/14/6 %): six files 52/52 every run. Base stress N=3 (CPU 7/6/6 %): 23 fg failures in the six files; listed tests failed: C8 x2, Q-B5 x1, AC26 x2, C13 x3 (expect: leaderOnline, A stall probe + resync), AC18 fence x1, approvals AC24 x1 (start-up), door-code pause x2 (already STALL_TOLERANT, >2 s stall).
- Injections: AC18 fence lease-lost log missing only when a stall hits the 500 ms command timeout or the 1 s self-fence (3/3 each); on STALL_TOLERANT with the test lease windows logged 9/9. Approvals AC24 leftover = transient lock: key (PTTL 2995 ms, gone in 100 ms) of A late replayed disconnect. No product bug.
- Candidate N=3 under the same load (CPU 5/20/7 %): listed and folded-in tests 9/9 each; in-scope fg failures 23 -> 0.
## Engineer verification (2026-12-02)
- Chunks 1-4 committed and pushed; chunk 5 not done (Q4 = A); chunk 6 (this verification) done after the Q5/Q6 decision.
- Redis container `redis-load-150` had exited (Docker engine restart); restarted with `docker start`, not recreated.
- Quiet gate, marker and foreign-process watcher on every run; discarded runs: none.
- Quiet bar, N = 10 (CPU before 8/8/11/8/9/10/10/14/14/13 %): six files 52/52 in 10/10. PASS.
- Count bar (two suites in parallel), N = 5 (CPU 16/11/14/11/10 %): every S test 5/5. PASS. Out of S, it. 3: ended-invalid-codes x2, instance "fences by silence", multi-liveness AC4 (record only).
- Classification bar, N = 5 (CPU 13/11/13/10/11 %), failure dump applied and reverted. Iterations 2, 4, 5: no S failure; 3: none in S (fg door-budget AC3/DB9 `expected -2 to be greater than 0`, outside the failure describe; bg multi-cluster AC18 last slot 1001). Iteration 1 (a heavy stall episode, both instances `instance_fenced:silence` in several tests):
  - multi-cluster AC19 failed 3/3 (bg, fg-a, fg-b) at the same moment: third node's start-up `Redis connection failed` / `StorageStartError` (start-up checks on the 2 s command timeout; node 2 registered at +1.9 s). Class 1 each, but 3 > 2 allowed per test in 15 executions.
  - multi-cluster AC18 fence failed 1 (bg): `expected group.left, got leader.offline`. Dump: A `group_lease_hold_cap` +1401, `group_lease_lost` +2015 (logged: the lease abort won), `storage_unavailable_closed:position.update` +2024, `group_paused:offline` +2041; B `group_left` +2359, `group_lease_hold_cap` +2416, `group_lease_lost` +3184, `storage_unavailable_closed:group.leave` +3186. B's own leave overran the test's 300/150 ms lease windows in the stall, so A's leader.offline reached B's member before the leave reply. Not one of the bar's classes.
  - Out of S / record only: multi-cluster AC18 take-back x3 and create-if-absent x3 (1001, fences), AC22 x3 (`Redis connection failed`), multi-sweep partitioned (1001), main-redis AC4, restart AC11, redis-stored-values.
- `pnpm lint`, `pnpm typecheck`, `pnpm build`: pass.
- After Q5/Q6 = A: classification bar met (iteration 1: AC19 counts as one episode; AC18 fence's failure shows B's `group_lease_lost` and `storage_unavailable_closed:group.leave`, the allowed type).
- Full `pnpm test` (quiet gate, CPU 10 %, `SYNC_TEST_REDIS_URL` set): protocol 215/215, sync-server 2530 passed + 4 skipped (pre-existing), client 581/581, react 227/227, reader 1101/1101, release scripts pass; exit 0. The watcher flagged only this run's own `pnpm test` / `pnpm -r test` processes (their command lines carry no worktree path); no other session's checks, so the run was kept.
## QA verdict (round 1, 2026-12-02): PASS
- Checks: lint, typecheck and build pass. Full `pnpm test` (CPU 9 % before) exits 0.
- Quiet gate, marker and watcher on every run. Discarded runs: none. Failure dump applied for the count and classification bars only, then reverted.
- Quiet bar N = 10: 52/52 in 10/10. Count bar N = 5: every S test 5/5. Classification bar N = 5: no failure in any slot, in all 5 iterations.
- Out of S, record only (count it. 4, bg): lease-lock "renews while held" and multi-cluster AC25 (1001, stall episode).
- Acceptance criteria 12/12 met. No findings. All 10 commits carry no co-author trailers, per the session instruction; the review comment has the attribution table.
## Gate 2 decisions (2026-12-02)
- Q1 = A: outage C4 and multi-approvals AC20 come in via the file-level changes; redis-storage-contracts LiveGroups and redis-stored-values record only.
- Q2 = A: no per-test overrides beyond STALL_TOLERANT, no wider asserted windows (AC18 fence, outage); a failure outside the classification bar is BLOCKED with diagnostics.
- Q3 = A: fold in multi-sweep clean stop, AC21 and C12; record only multi-sweep partitioned, multi-liveness AC1-AC4, lease-lock renews while held, redis-privacy AC25.
- Q5 = A (user, 2026-12-02, after the engineer's BLOCKED): failures of one test in one stall episode count as one against the 2-per-test limit; AC19's 3 simultaneous start-up failures in iteration 1 are allowed. Recorded as architecture.md "Revision 1".
- Q6 = A (user, 2026-12-02): AC18 fence `leader.offline` before `group.left`, with B's lease lapsed (`group_lease_lost` / `storage_unavailable_closed` on B) in the dump, is an allowed failure type. With Q5/Q6 the classification bar is met.
- Q4 = A: the 1 s latency checks in multi-delivery stay unchanged; an overshoot with no close/fence/resync is an allowed class of the classification bar. Chunk 5 not done.
## Open questions (resolved at Gate 2, see above)
- Q1 (issue): add outage C4, multi-approvals AC20, redis-storage-contracts LiveGroups, redis-stored-values to scope, or only record if they fail again? Architect recommendation: A, outage C4 and AC20 are in via the file-level changes; LiveGroups and stored-values record only.
- Q2 (issue): per-test override beyond `STALL_TOLERANT` (or wider windows for AC18 fence / outage) acceptable, or back to the user? Default: ask at Gate 2. Architect recommendation: A, none (asserted windows stay; only non-asserted windows move to STALL_TOLERANT).
- Q3: should the other files that failed in #150's runs (see spec.md "Observed in #150's runs") join #152's scope? For Gate 2. Architect recommendation: A, fold in multi-sweep clean stop, AC21, C12; record only partitioned, multi-liveness, lease-lock, redis-privacy AC25.
- Q4 (scope addition, #150 Q2 = B): should the two 1 s latency checks in multi-delivery (in-order moves, 12.18 join `worst < 1000`) be measured under concurrent load at all? User decision at Gate 2; no silent weakening. Architect recommendation: A, leave unchanged (class 3 of the classification bar); options A-E in architecture.md.
## Deviations from plan
- Gate 2 approval recorded in its own `docs(state)` commit before chunk 1.
- `FAST_TIMINGS` import removed from multi-cluster and multi-sweep (unused after chunk 3).
