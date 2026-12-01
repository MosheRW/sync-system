# State: #110 test(sync-server): more redis tests flaky under concurrent load (follow-up to #87)
- Path: fast
- Phase: merged (PR #149 merged 2026-12-01 as a53eba8)
- Branch: test/110-redis-load-flakes
- PR: #149
- Plan approved by user: yes (Gate 2 round 2)
- Security-sensitive: no
- Review rounds: 1
- Last updated by: pm
## Model log
- pm groom: opus (rule: Sonnet quota exhausted until 2026-12-02) → DONE
- architect plan: opus (rule: default for open investigation) → DONE
- engineer implement: opus (rule: Sonnet quota exhausted; architect Implementer model sonnet) → BLOCKED (chunks 1-7 pushed; stress pass bar not met, see Verification)
- architect revise: opus (rule: engineer BLOCKED, plan revision) → DONE
- engineer continue (rev 1): opus (rule: continuation after BLOCKED) → DONE
- qa review r1: opus (rule: Sonnet quota exhausted; engineer NEXT_MODEL sonnet) → PASS
- security code r1: opus (rule: always opus) → PASS (0 findings; audit cross-spawn known, #142)
## Gate 2 decisions (user, 2026-12-01)
- The take-back waits 2 s / 5 s → 8 s, the restart-timers 30 s `testTimeout` and the cluster connect deadline 2 s → 10 s are justified timeout increases, not weakened assertions (same reading as #112).
- A follow-up issue for multi-delivery's other tests is opened separately by the pm; not in this PR.
- AC22 / AC25 stay observed only.
## Gate 2 round 2 decisions (user, 2026-12-01)
- Yes to (a) the revised bar + (b) wider reply waits in C15 and
  create-if-absent (2 s → 8 s, C15 reconnect 5 s → 12 s) + the take-back
  diagnostics; (c) (a bigger stall tolerance) rejected.
- Yes to the revised pass bar, architecture.md test plan step 4R.
- Yes to a follow-up issue for the timer that may fire up to 30 s late
  after a timed-out claim; opened separately by the pm, not in this PR.
## Verification (engineer, 2026-12-01)
Redis 7 at `SYNC_TEST_REDIS_URL` (no password); Redis files ran, not skipped
(sync-server full run: 2481 passed, 4 skipped = Windows-only `skipIf` in
secret-file / release-files). CPU checked before every run; no other
vitest/pnpm run going (only the user's reader `pnpm start`).

- **Injection, 1200 ms busy-wait** (uncommitted scratch copies, deleted):
  multi-timers keep-alive after `advance(COUNTDOWN)`: old `timed out waiting for condition`, new pass;
  multi-parking after the recreate `send`: old `1001 ... while waiting for group.resumed`, new pass;
  create-if-absent round 5 before the resumes: old `unexpected response 503`, new pass.
- **Quiet, N = 10** (CPU before 5-27 %): `Tests 31 passed (31)` in 10/10.
- **Baseline stress, unchanged files, 1 iteration** (CPU before 24 %, peak 100 %):
  fg 31/31 and 31/31; bg sync-server 1 fail (AC24, out of scope,
  `1001 ... while waiting for group.created`); reader 1101/1101.
  The 7 in-scope tests passed 3/3.
- **Stress after the fix, N = 5** (CPU before 4/24/21/24/7 %, peak 100 % in all):
  in-scope failures (15 executions each):
  - AC18 take-back: **6/15 failed** (iter 1: fg-a, fg-b, bg; iter 3: fg-a, fg-b, bg).
    `timed out waiting for condition` on the 8 s waits (L226 a member leads,
    L233 `takeback.offered`, L239 `leader.offline`), one `unexpected response 503`,
    one `StorageStartError` at start-up.
  - multi-delivery C15: **3/15** (iter 3 only): `timed out waiting for group.joined`
    (L383, `groupAcross` 2 s default reply wait), `timed out waiting for condition` (L390).
  - AC18 create-if-absent: **3/15** (iter 3 only): `1001 ... while waiting for a message`
    (L319, twice), `timed out waiting for group.created` (L301, 2 s default).
  - multi-timers keep-alive: **1/15** (iter 3 bg): `StorageUnavailableError` in `converged()`.
  - multi-parking, restart-timers door pause, multi-cluster C14: 15/15 pass.
  Iterations 2, 4, 5: all in-scope tests passed. Iteration 3 was the heaviest
  (bg sync-server 15 failures, including non-cluster files such as
  redis-stored-values and multi-process).
- **Extra stress, N = 4** (same shape; the fg multi-cluster replaced by an
  uncommitted copy that dumps warn+ logs on a take-back failure; CPU before
  10/5/27/13 %, peak 100 %): in-scope 12/12 pass, so no failure log captured.
- Out-of-scope failures seen in the stress runs (listed, not blocking):
  multi-delivery moves in order, burst, lagging link, 12.18 join, its C14,
  P2-4, Q-B10, lock/removal, roster/vice; multi-cluster AC22, AC25, AC18 fence,
  AC19; multi-timers door-code pause; multi-sweep C13; outage AC26, C4;
  multi-approvals AC20; redis-storage-contracts LiveGroups; redis-stored-values;
  multi-process.
- **Checks**: `pnpm lint` ok, `pnpm typecheck` ok, `pnpm build` ok,
  `pnpm test` with Redis ok (sync-server 2481 passed / 4 skipped, reader 70
  files, client 53, protocol 10, react 21, scripts 157 pass). main-redis AC4
  did not fail in this run (passwordless Redis; #112 saw it fail). `pnpm audit`
  fails on cross-spawn GHSA-ghv9-86vm-4v8m (critical, via eslint), tracked in #142.
- `git diff main...` (apps): no `expect` changed or removed, no `.skip/.todo/.only`.
## Verification, Revision 1 (engineer, 2026-12-01)
After chunks 9-10, Redis 7 at `SYNC_TEST_REDIS_URL` (no password); Redis
files ran, not skipped (sync-server 2481 passed / 4 skipped in every clean
full run). CPU checked before every load run; no other vitest/pnpm run
going (only the user's reader `pnpm start`); one load run at a time.

- **Diagnostics check** (uncommitted scratch copy, deleted): a 3.5 s
  busy-wait after the first `advance(GRACE)` in round 2 now fails at once
  with `socket closed (1001 temporarily unavailable) while waiting for a
  member leads [round 2; A: instance_fenced x1, fence_closed x1,
  timer_poll_failed x1; B: instance_fenced x1, fence_closed x1,
  timer_poll_failed x1]` instead of `timed out waiting for condition`.
- **Quiet, N = 10** (CPU before 2-32 %, one reading 60 % from ambient
  load; quiet runs are not load runs): `Tests 31 passed (31)` in 10/10.
- **4R count bar, spec's load, N = 5** (full sync-server + full reader in
  parallel; CPU before 12/20/12/6/5 %, peak 100 % in all): the 7 in-scope
  tests passed **5/5** (35/35). Reader 1101/1101 every time. Out of scope:
  iteration 4, multi-cluster AC18 fence `expected undefined to be defined`
  (L449, `group_lease_lost` log). **Bar met.**
- **4R classification bar, L2 shape, N = 5** (bg full sync-server + full
  reader, fg two copies of the five files; CPU before 13/27/12/1/6 %, peak
  100 % in all): **0 in-scope failures**, every one of the 7 tests 15/15
  (fg 10, bg 5), so nothing to classify: no `expect` failure, no
  open-socket timeout. **Bar met.** Out-of-scope failures per iteration
  (stall-episode marker; bg sync-server unless noted):
  1. multi-timers door-code pause: `StorageUnavailableError`.
  2. multi-delivery burst: `1001 ... while waiting for position.ack` (bg and fg-a).
  3. multi-approvals AC24 (L221): `expected [ Array(1) ] to deeply equal []`.
  4. multi-cluster AC18 fence: `1001 ... while waiting for group.left` (bg),
     `expected undefined to be defined` (L449, fg-b); outage C4: `1001 ...
     while waiting for group.created`.
  5. multi-delivery Q-B10: `1001 ... while waiting for group.joined` (bg);
     lagging link (L380, `pubsub_barrier_timeout` log):
     `expected undefined to be defined` (fg-b).
  All are on default/short timings and out of scope (AC18 fence and the
  other multi-delivery tests: #150 / "Not in scope"). Three are `expect`
  failures on a log event (AC18 fence, lagging link) or leftover keys
  (AC24) under saturation; listed, not investigated here.
- **Checks** (CPU before 6 %): `pnpm lint`, `pnpm typecheck`, `pnpm build`
  ok; `pnpm test` with Redis ok (protocol 215, sync-server 2481 passed / 4
  skipped, client 581, react 227, reader 1101, scripts 157). main-redis AC4
  did not fail. `pnpm audit` fails on cross-spawn GHSA-ghv9-86vm-4v8m
  (critical, via eslint), tracked in #142.
- `git diff main...` (apps): no `expect` changed or removed (the take-back
  ones are only re-indented into the round's `try`; C15's
  `position.updated` read gets a wait bound), no `.skip/.todo/.only`.
- Open PRs: only #130 (reader files), no overlap.
## QA verdict, round 1 (qa, 2026-12-01): PASS
Review comment on PR #149. Head `77a6983`. Redis 7 at `SYNC_TEST_REDIS_URL`
(Redis files ran: 27 files and 282 tests passed); CPU below 35 % before
every load run, one load run at a time.
- Checks: `pnpm lint`, `pnpm typecheck` and `pnpm build` pass. `pnpm test`
  with Redis passes (protocol 215, sync-server 2481 / 4 Windows skips,
  client 581, react 227, reader 1101, scripts 157). CI: no checks
  (ADR 0018).
- Quiet, N = 10: 31/31 in 10/10. 4R count bar, N = 3: in-scope tests 3/3.
  4R classification bar, N = 3: 0 in-scope failures (each test 9/9).
- Stall injection (scratch copy, deleted): a 3.5 s stall in take-back
  round 2 fails at 5.4 s with `socket closed (1001 ...)` and the
  fence/timer context, as the engineer recorded.
- Acceptance criteria met: 8/8. No `expect` was removed or changed (same
  count per file); there are no skips.
- Out-of-scope failures at saturation, none of them an `expect` failure:
  door-budget C8/DB4, multi-cluster AC19, AC18 fence, AC22 (observed
  only), outage Q-B5/AC26, multi-sweep C13, multi-delivery P2-4 (#150).
  Suggested follow-up, not created: the remaining default-timing Redis
  tests at saturation (door-budget, outage, multi-sweep, AC18 fence,
  AC19, AC24).
- Not blocking: subjects of `b13df2b` (87 chars) and `179f83e` (74 chars)
  are over the 72-character rule (both as planned).
## Open questions
- (resolved, orchestrator 2026-12-01) multi-cluster AC22 / AC25: observed only, not in scope, not blocking.
- (resolved, Gate 2) wait/timeout increases accepted; follow-up issue for multi-delivery's other tests (pm).
- (resolved, Gate 2 round 2: (a) + (b) + diagnostics, bar 4R, follow-up by the pm) Pick (a) + (b) + diagnostics, not (c)? Accept the revised bar 4R? Optional follow-up for the 30 s late timer after a timed-out claim (side finding, not a bug). See architecture.md "Revision 1" and "Revision 1 questions".
- (answered by Revision 1) **Stress pass bar not met** (take-back 6/15, C15 3/15, create-if-absent 3/15, keep-alive 1/15). The architect's L3 (4/4) did not hold over 15 executions here. The remaining failures are 8 s waits timing out, 2 s default reply waits (`groupAcross`, `group.created`) not covered by the plan, and 1001 / 503 / start-up errors beyond the ~2 s stall tolerance. The plan says not to widen anything not listed: needs the architect and the user (accept a lower bar, widen the 2 s default reply waits in these tests, or a bigger tolerance).
## Deviations from plan
- Revision 1 (architect, 2026-12-01): the 15/15 stress bar is replaced by
  architecture.md test plan step 4R (count bar at two full suites in
  parallel; classification bar at the L2 shape). Chunks 9-10 added
  (take-back close/storage diagnostics; C15 and create-if-absent reply
  waits 8 s, C15 reconnect wait 12 s). Evidence: architecture.md
  "Revision 1" (take-back stall injections: every stress signature is a
  designed close beyond the ~2-2.5 s tolerance; a 30 s wait fails the same
  way; only a non-production 5 s command timeout survives a 3.5 s stall).
- `STALL_TOLERANT` typed with `satisfies ClusterOptions` (keeps `STALL_TOLERANT.redisTimings` / `.commandTimeoutMs` non-optional for the existing spreads).
- Its doc comment's list of users was updated per chunk (chunks 1, 3, 4, 5) instead of in a separate step.
- Chunk 5's planned subject is 87 characters (over the 72-character rule); kept as planned, pushed, not amended.
- PR #149 left in draft (not `gh pr ready`) because the stress pass bar was not met. (Revision 1: bar 4R met, PR marked ready.)
- Chunk 9: `TestClient` got a read-only `closeReason` getter (the plan's
  "possibly"). `untilOpen` checks the condition first and only then a
  closed socket, so a step already done never fails on a later close. The
  failure context counts the events logged since the round started (not
  since the test started) and is appended to any error of the round,
  `expect` failures included. The existing descriptions (`the grace
  wake-up`, `the grace claim`, `take-back reply`, `a leader`) are kept;
  the other steps got names (`leader.offline on the members`, `a member
  leads`, `takeback.offered`, `leader.offline on back`).
