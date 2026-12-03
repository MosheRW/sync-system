# State: #150 test(sync-server): remaining multi-delivery redis tests flaky under concurrent load (follow-up to #110)
- Path: fast
- Phase: ready-to-merge (Gate 3 reached 2026-12-01; issue #152's PR will stack on this branch)
- Branch: test/150-multi-delivery-load-flakes
- PR: #158
- Plan approved by user: yes (2026-12-01, Gate 2): Q1 = A; Revision 1 (2026-12-01): Q2 = B
- Security-sensitive: no
- Review rounds: 2 (QA round 1: FAIL, strict stress bar; QA round 2: PASS on the Revision 1 bars)
- Last updated by: orchestrator
## Model log
- pm grooming: opus (rule: Sonnet quota exhausted until 2026-12-02 17:00) → DONE
- architect plan: opus (default) → DONE
- engineer implement: opus (architect Implementer model; Sonnet unavailable) → DONE
- qa review r1: opus (rule: Sonnet unavailable) → FAIL
- security code r1: opus (rule) → PASS (0 critical/high/medium, 1 low: pre-existing eslint>minimatch GHSA-cf2h-pxjq-68xw on main, follow-up suggested; gitleaks/semgrep not installed, pnpm audit run)
- architect revision 1: opus (rule: after failed round) → BLOCKED (user decision: options A-D, architecture.md Revision 1)
- qa review r2: opus (rule: round 2) → PASS
- security code r2: not re-run (round-1 PASS stands; only docs changed since)
## Open questions
- Q1. If a test only passes with windows beyond `STALL_TOLERANT`, is a per-test override acceptable, or should it go back to the user? (Default: ask at Gate 2.) Architect recommendation: no per-test override in this PR (none needed, 60/60 under load); a later stress failure on STALL_TOLERANT goes back to the user as BLOCKED. Answered at Gate 2 (2026-12-01): A, no per-test override.
- Q2 (Revision 1, user decision). C15 failed 2/15 in QA round 1 from a stall over 2 s on A (designed close, not a product bug), and the latency asserts (`worst < 1000`) failed 4/30 in the architect's diagnostic stress. Options A-D in architecture.md "Revision 1". Recommendation: A, a classification bar (no code change); QA round 2 reruns with a failure dump.
  Answered 2026-12-01 ("Approve"): **B**. No code change; the strict 15/15 stress bar is replaced by Revision 1's count bar and classification bar (with failure dump); whether the 1 s latency checks (in-order moves and 12.18 join `worst < 1000`) should be measured under concurrent load at all moves to #152 (not changed in this PR). Q1 = A still holds.
## Architect evidence (2026-12-01)
- Quiet gate before every run; no run discarded (17:49-18:07 busy, no run started). Details in architecture.md.
- Quiet N=5: 10/10 every run. Baseline stress N=3 (unchanged file): 8 of the listed tests failed, 15 failures in total (9 executions per test); lock/removal 0/9.
- Lagging link: injections show the stall probe (~630 ms) or the self-fence (~1250 ms) closing with 1001 before the 1 s barrier on FAST timings; on STALL_TOLERANT the barrier always wins. No product bug.
- Candidate (all tests on STALL_TOLERANT) N=3: 60/60 fg executions pass.
## Engineer verification (2026-12-01)
- Quiet gate (CPU < 35 % over 30 s, no other session's vitest/pnpm test/lint/typecheck by process command line and parent chain) before every run; marker file present while running; Redis `redis-load-150` at `SYNC_TEST_REDIS_URL=redis://127.0.0.1:6390`. A watcher sampled other sessions' processes every 10 s during each run.
- Quiet, N = 10 (CPU before 12/14/9/7/11/5/13/15/34/13 %): `Tests 10 passed (10)` in 10/10.
- Stress (L2 shape), N = 5 (CPU before 15/16/7/21/22 %): every multi-delivery test passed in 15/15 executions (fg-a, fg-b, bg x 5); reader 1101/1101 every time. Other files failed in bg (stall-episode markers, #152's scope): it. 1 and 4 redis-privacy AC25 (1001 while waiting for group.joined); it. 2 lease-lock "renews while held" and multi-sweep C12 (1001); it. 3 none; it. 5 multi-liveness AC4 (`Redis connection failed (REDIS_URL)`). multi-cluster AC22/AC25 did not fail. The fg/bg runs carried an uncommitted `afterEach` failure dump (reverted after); it never fired.
- Discarded runs: before the watcher excluded this session's own `npx`/relative-path `vitest` processes, 5 completed quiet runs (all 10/10) were discarded as unverifiable and 2 were aborted; one of them overlapped a leftover runner of this session. Quiet run 7 overlapped another session's `pnpm lint` (eslint) and was discarded (10/10) and rerun. No stress iteration or full test run was discarded.
- AC6/AC7: `git diff main... -- apps` changes only `startCluster` options and comments (0 changed lines with `expect`, `.skip`, `.todo`, `.only`). AC8: `STALL_TOLERANT` doc comment lists all of multi-delivery; no other file defines stall-tolerant timings.
- AC9: `pnpm lint`, `pnpm typecheck`, `pnpm build` pass; `pnpm test` (quiet gate, CPU 7 %) passes: protocol 215, sync-server 2481 (+4 skipped), client 581, react 227, reader 1101.
## Architect revision 1 (2026-12-01)
- Gate, marker, foreign-process watcher on every run; no run discarded; scratch files deleted.
- Diagnostic L2 stress N=5 (CPU before 11/8/7/7/6 %), C15 repeated 5x per file: C15 50/50 pass; latency asserts failed 4 times (in-order 1038, 1365; 12.18 1078, 1215), no close/fence/resync in the dumps.
- Injection, Redis silent for A during the leader's move: exact QA signature 4/4 (A `storage_unavailable_closed` at the 2 s command timeout, `group_frozen`, member gets `leader.offline`). A process-wide busy-wait (1.5/2.5 s) after the commit: 6/6 pass.
- `stallConnection(1)` ruled out (C15 got past its `cause: stalled` check; 0 command-link replacements before the stall in 50 runs).
## Deviations from plan
- Verification only: the failure dump `afterEach` was applied uncommitted to the real multi-delivery file (all four slots) instead of a separate scratch copy in the foreground slots, so the background run also carried it; reverted after the stress bar. Runs used each package's own `node_modules/vitest/vitest.mjs` (what `npx vitest` resolves to) by absolute path, so the quiet watcher could tell this session's processes from others'.
## QA verification, round 1 (2026-12-01)
- Verdict: FAIL. Head `83651f8`. Quiet gate, marker and foreign-process watcher (10 s) on every run; no run discarded.
- `pnpm lint`, `pnpm typecheck`, `pnpm build` pass; `pnpm test` (CPU 11 %) passes: protocol 215, sync-server 2530 (+4 skipped), client 581, react 227, reader 1101, release scripts 175.
- Quiet N = 10 (CPU before 21/9/10/10/11/9/8/12/11/10 %): `Tests 10 passed (10)` in 10/10.
- Stress N = 5 (CPU before 9/20/12/16/23 %): the nine listed tests 15/15 each; **C15 13/15** (it. 4, fg-a and fg-b: `expected position.updated, got leader.offline (cause disconnected)` at `multi-delivery.redis.test.ts:420`, after the resume on B). Bg stall markers: it. 3 multi-cluster AC18 create-if-absent, multi-liveness AC3/S4, multi-sweep partition, restart-timers AC29, restart C1; it. 4 door-budget x2, outage Q-B5, outage AC26; it. 5 multi-liveness AC1/AC2. AC22/AC25 did not fail. Reader 1101/1101 every time.
- Per Gate 2 Q1 = A: stop with diagnostics, no timing change. No failure dump ran in the QA runs; the next step is the plan's dump rerun and a user decision (residual #110 flake to #152 / follow-up, or root-cause fix).
- Attribution: all 9 non-merge commits carry no Co-Authored-By trailers (orchestrator directive); listed in the review comment.
## QA verification, round 2 (2026-12-01)
- Verdict: PASS. Head `3caf097`; since round 1 (`83651f8`) only `architecture.md` and this file changed, so lint/typecheck/build/test were not re-run (round 1: all pass).
- Quiet gate (CPU < 35 % over 30 s, no other session's vitest/pnpm test/lint/typecheck), marker file and foreign-process watcher (10 s) on every run; vitest by absolute path. **Discarded runs: none.** Uncommitted failure dump `afterEach` (every node's info+ events with cause/reason/time, written per failure) on the real file for all runs, sanity-checked once with a forced failure in a scratch copy (deleted), reverted after.
- Quiet N = 10 (CPU before 15/9/15/13/14/14/13/10/13/16 %): `Tests 10 passed (10)` in 10/10.
- Count bar, full sync-server + full reader in parallel, N = 5 (CPU before 10/14/15/11/8 %): multi-delivery 10/10 in 5/5 (50/50). Other files failed in 3 runs: outage AC26 (`StorageStartError`), multi-approvals Q-B3 (1001), **multi-cluster AC22** (1001 while waiting for `error`; observed only per spec). Reader 1101/1101.
- Classification bar, L2 shape, N = 5 (CPU before 13/7/7/8/7 %): multi-delivery 10/10 in all 15 executions (150/150); no in-scope failure to classify; the dump never fired. Bg stall markers: it. 4 multi-liveness AC1/AC2 (`Redis connection failed`), it. 5 multi-approvals deny/cancel (1001). AC25 did not fail. Reader 1101/1101.

