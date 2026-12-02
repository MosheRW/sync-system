# Architecture: #152 remaining default-timing Redis tests flaky at CPU saturation

Path: fast. Change type: test. Spec: [spec.md](spec.md). Follow-up to #110
([architecture](../110/architecture.md)) and #150
([architecture](../150/architecture.md), incl. "Revision 1").
Stacked on #150 (PR #158): this branch starts from #150's head (`7df88fc`,
which includes #149). Merge bottom-up.

## Repo layout

pnpm workspace monorepo, no submodules (`git submodule status` empty). Only
`apps/sync-server/test` is touched. Checks: root `pnpm lint`,
`pnpm typecheck`, `pnpm test` (with `SYNC_TEST_REDIS_URL`), `pnpm build`.

## Decisions

Decisions: none open (no ADR). Four Gate 2 questions (Q1-Q4, below), each
with a recommendation.

## Evidence on the base (AC1, AC2, AC3)

Base = branch head `edec629` (#150's head plus the spec). Redis 7 container
`redis-load-150`, `SYNC_TEST_REDIS_URL=redis://127.0.0.1:6390`. **Quiet gate
before every run** (CPU average below 35 % over 30 s, no other session's
vitest/pnpm test/lint/typecheck by command line and parent chain), marker file
while running, a watcher sampling other sessions' processes every 10 s.
**Discarded runs: none** (the watcher never fired). Vitest by absolute path.
Diagnostics were **uncommitted** and reverted after: a failure dump (a global
`afterEach` in `test/setup.ts` plus one line in `test/helpers/test-server.ts`
registering each server's `LogCapture`; on a failed test it writes every
server's info+ events with cause/reason and time, the error and its diff), and
a scratch injection file `test/zz152-inject.redis.test.ts` (deleted).

The six files: `door-budget`, `outage`, `multi-sweep`, `multi-cluster`,
`multi-approvals`, `multi-timers` (`*.redis.test.ts`).

### Quiet, unchanged files, N = 5 (CPU before 7/8/9/14/6 %)

`vitest run --no-file-parallelism <the six files>`: **52/52 passed in 5/5.**
Every listed test passes on a quiet machine.

### Baseline stress, unchanged files, N = 3 (CPU before 7/6/6 %)

Shape (heavier than #150's L2, whose foreground was one file): background
full `apps/sync-server` + full `apps/reader` `vitest run`; after 3 s, two
foreground `vitest run <the six files>` in parallel. Per listed test, failures
out of 9 executions (fg-a, fg-b, bg x 3):

| Test (line on base)                              | Fails | Error (iteration, slot)                                                        | Dump                                                                                                   |
| ------------------------------------------------ | ----- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| door-budget C8 (L533)                            | 2     | `Redis connection failed (REDIS_URL)` (it. 2 fg-a, fg-b)                       | start-up: `connectRedis`'s `INFO` checks on the 300 ms command timeout                                  |
| door-budget DB4 reply error (L571)               | 0     |                                                                                |                                                                                                        |
| outage Q-B5 (L68)                                | 1     | `Redis connection failed` (it. 2 fg-a)                                         | start-up (1 s connect, 300 ms command timeout)                                                          |
| outage AC26 (L98 / L146 / L176)                  | 0 / 1 / 1 | `StorageStartError` (L146 it. 3 bg; L176 it. 2 bg)                         | `instance_registered`, then `pubsub_link_lost:dropped` in start-up                                      |
| multi-sweep C13 (L144)                           | **3** | **`expect`**: `record.leaderOnline` `expected false to be true` (it. 2, all 3 slots) | A: `timer_poll_failed`, `pubsub_link_lost:stalled`, `pubsub_resync`, `group_frozen`, `group_paused:offline` |
| multi-cluster AC18 fence (L416)                  | 1     | `StorageStartError` (it. 2 fg-b)                                               | start-up                                                                                               |
| multi-cluster AC19 (L457), AC24 (L542)           | 0     |                                                                                |                                                                                                        |
| multi-approvals AC24 (L205, expect L221)         | 1     | `Redis connection failed` (it. 3 fg-a): not the `expect`                       | start-up                                                                                               |
| multi-timers door-code pause (L163)              | 2     | `timed out waiting for error` (it. 2 fg-a, fg-b)                               | `timer_poll_failed`, `storage_unavailable_closed:group.joinByCode` at +5.1 s / +7.1 s (already `STALL_TOLERANT`) |

So **no listed test is fixed on the base**; only DB4, AC19 and multi-cluster
AC24 did not reproduce in these 9 (they failed in #110's runs; AC19 and AC24
are already on `STALL_TOLERANT`'s command timeout). Neighbours in the same
files failed with the same causes (stall-episode markers, see Q1/Q3): outage
C4 x2 and C8; door-budget "closes with 1001 ... reservation fails";
multi-approvals C1 x2, deny/cancel x3, Q-B3, AC20 approve, AC20 timeout x2;
multi-sweep clean stop x3, AC21; multi-cluster create-if-absent and **AC25**
(it. 3 bg, `Redis connection failed`; observed only, not changed); also
join-budget x3 (other file) and multi-delivery in-order moves (it. 3 bg,
**`expected 1781 to be less than 1000`**, no close/fence/resync event in the
dump; see Q4). AC22 did not fail. Reader 1101/1101 every time.

### Root cause (AC2): load/timing, not a product bug

Every close and start-up failure is a designed reaction of a short window to
a stall, as in #110/#150:

- **Start-up** (`Redis connection failed`, `StorageStartError`): the
  start-up `INFO` checks in `connectRedis` and the storage start commands run
  on the command timeout: 300 ms in door-budget's failure describe and outage,
  500 ms in `startCluster`'s default. Outage also has a 1 s connect deadline.
- **1001** after start: `storage_unavailable_closed` (a commit over the
  command timeout), `pubsub_link_lost:stalled` (the subscriber probe: 150 ms
  tick, PING on the 500 ms command timeout), `instance_fenced:silence` (1 s
  self-fence).
- **multi-timers door-code pause** already runs on `STALL_TOLERANT`; its dump
  shows `storage_unavailable_closed` after a stall over its 2 s command
  timeout, beyond what `STALL_TOLERANT` is built for (same class as #150's
  C15).

### The three `expect` failures (AC3)

**1. multi-cluster AC18 fence, `group_lease_lost` missing (L449): a stall side
effect, not a bug.** Injection runs (the same flow; A's commit delayed 800 ms
by `beforeCommit`, as in the test), 3 runs each, identical every time:

| Timings                                        | Injection                                         | A's events (ms from the leader's move)                              | Leader close | `group_lease_lost` |
| ---------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------- | ------------ | ------------------ |
| as the test (FAST, lease 300/100/150/3000)     | none                                              | `group_lease_lost` +816, `storage_unavailable_closed` +819           | 1001         | logged             |
| as the test                                    | 700 ms busy-wait with the commit in flight        | `storage_unavailable_closed` +1516 (command timeout)                 | 1001         | **missing**        |
| as the test                                    | 1 200 ms busy-wait before the delay               | `instance_fenced:silence` +1202, `fence_closed` (both nodes)         | 1001         | **missing**        |
| `STALL_TOLERANT` + the test's lease windows    | none                                              | `group_lease_lost` +807                                              | 1001         | logged             |
| same                                           | 700 ms busy-wait with the commit in flight        | `group_lease_lost` +1506                                             | 1001         | logged             |
| same                                           | 1 200 ms busy-wait before the delay               | `group_lease_lost` +2010                                             | 1001         | logged             |

When the lapsed lease is what aborts the commit, the log is always written
(`failedCommit` in `src/groups/group-service.ts` logs `group_lease_lost` for
`LeaseLostError` only). Under a stall on the test's 500 ms command timeout or
1 s self-fence, the commit fails as `StorageUnavailableError` or the fence
closes the sessions first: both are designed 1001 paths (ADR 0014; security
C11/C13), and the position is still not stored. The test names only one of
three valid causes. With `STALL_TOLERANT`'s command timeout, heartbeat and
self-fence, and the test's own lease windows (300/100/150/3000, the thing
under test) unchanged, the lease abort wins in every case.

**2. multi-approvals AC24, a group key left after the end (L221): a stall side
effect (a transient lease of a late task), not a bug.** Injection (a
`lock:` key held by the inspector for 1.3 s across the leader's close, so A's
disconnect task waits for the lease), on `STALL_TOLERANT`, run 3: **the only
key left was `lock:app-a:<gid>` with PTTL 2995 ms at +50 ms after the end,
gone at +100 ms**; A logged nothing for the group. Mechanism: when A's
disconnect of the old leader fails (lease busy or a commit over the command
timeout under a stall), `disconnect()` queues a replay; the replay (every
heartbeat tick) takes the group lease after B's `group.end`, finds no
document (`reconcile` returns at once) and releases it. The key carries the
lease TTL and is deleted by the release; nothing of the group is written. No
injection without a stall left any key (FAST and `STALL_TOLERANT`, no
injection or a 700 ms busy-wait: 12/12 empty at +0 to +2 000 ms).

**3. multi-sweep C13, `leaderOnline` false (L162; new in these runs): a stall
side effect.** All three dumps: on A, `pubsub_link_lost:stalled` →
`pubsub_resync` → A's sessions, the leader's included, closed with 1001 →
`group_frozen`, `group_paused:offline`. A's own subscriber probe failed under
the stall (500 ms command timeout); B's blip (the injected cut) is unrelated.

No real bug found (AC4: no product code changes).

### Candidate under the same load (the plan below, uncommitted)

Quiet N = 2 (CPU before 5/6 %): 52/52 both. Stress N = 3, same shape (CPU
before 5/20/7 %): **every listed and folded-in test passed in all 9
executions** (fg 52/52, 51/52, 52/51 per slot). The fg failures left are
multi-sweep tests outside the candidate: "partitioned instance fences itself"
(x2: 1001 and `Redis connection failed`), "clean stop" (1001). Background
(not in the candidate or already `STALL_TOLERANT`): multi-timers keep-alive,
multi-delivery in-order (`StorageStartError`), redis-stored-values,
door-budget "correct code in flight" (`testLink`), multi-sweep AC21. In-scope
fg failures went from 23 (baseline) to 0.

Durations quiet: door-budget 2 → 4 s, outage 3 → 7 s (stall tests now wait
for the 2 s command timeout); others unchanged.

## Approach

Reuse the shared `STALL_TOLERANT` (`apps/sync-server/test/helpers/cluster.ts`)
everywhere, keeping each test's own windows that are under test. No new
timing constant, no expect changed, no skips.

1. **door-budget** "a door attempt while the door budget fails" (`start()`,
   L460) and **outage** (`start()`, L52): `REDIS_COMMAND_TIMEOUT_MS:
   String(STALL_TOLERANT.commandTimeoutMs)` (the production 2 s). Outage's
   connect deadline 1 s → 10 s, as `startCluster` since #110 (a deadline on a
   reachable Redis only). Outage Q-B5 keeps its `redisTimings`
   (900/100/600: what it asserts).
2. **multi-approvals**: every `startCluster({ apps: APPS ... })` becomes
   `startCluster({ ...STALL_TOLERANT, apps: APPS ... })` (7 calls; covers
   AC24 and the neighbours C1, deny/cancel, Q-B3, AC20). In the AC24 test,
   after `group.leader.terminate()`, wait (8 s bound) until the stored
   document shows `leaderOnline: false`, i.e. A has run the old leader's
   disconnect, before resuming on B. This removes the late-lease race from
   finding 2 entirely; it adds a precondition and changes no assertion (a
   real leader comes back after its old socket's close was handled; the
   resume path itself is unchanged).
3. **multi-cluster AC18 fence**: `{ ...STALL_TOLERANT, redisTimings: {
   ...STALL_TOLERANT.redisTimings, leaseMs: 300, renewMs: 100, maxHoldMs:
   150, waitMs: 3_000 }, perNode }`. The lease windows stay exactly as they
   are; only the command timeout, heartbeat, self-fence and liveness move.
4. **multi-sweep C13**: `{ ...STALL_TOLERANT, apps: APPS, redisTimings: {
   ...STALL_TOLERANT.redisTimings, livenessMs: 8_000, selfFenceMs: 6_000 } }`
   (its own liveness/self-fence stay).
5. **No change** to multi-cluster AC19 and AC24, multi-timers (already on
   `STALL_TOLERANT` or its command timeout; failures need a stall over 2 s;
   classified like #150's C15), door-budget DB4 (covered by 1 anyway).
6. `STALL_TOLERANT`'s doc comment lists the new users (AC8).
7. If Q3 = A: multi-sweep "clean stop", AC21 and C12 get `...STALL_TOLERANT`
   too (one spread each; not measured here; the engineer measures them).

Rejected: widening the asserted windows (lease, Q-B5 fence, C13 liveness) or
reply waits (not needed: 0 in-scope failures in 9 loaded executions); a
`waitUntil` around AC24's key check (would let a real leftover pass if it
expires in time; the precondition removes the race instead); filtering
`:lock:` keys in AC24 (weakens it); changing `startCluster`'s defaults or
`testLink` (out of scope); retrying on 1001 (hides designed closes).

## Files to modify

- `apps/sync-server/test/door-budget.redis.test.ts`: import `STALL_TOLERANT`;
  the failure describe's command timeout; one comment (#152, start-up `INFO`
  and commits on the command timeout).
- `apps/sync-server/test/outage.redis.test.ts`: import `STALL_TOLERANT`;
  command timeout and connect deadline; one comment.
- `apps/sync-server/test/multi-approvals.redis.test.ts`: import
  `STALL_TOLERANT`, `waitUntil` already imported; 7 spreads; the AC24
  precondition with a comment.
- `apps/sync-server/test/multi-cluster.redis.test.ts`: AC18 fence options; a
  comment (the lease windows are the test; the rest survives a stall).
- `apps/sync-server/test/multi-sweep.redis.test.ts`: import `STALL_TOLERANT`;
  C13 options (plus clean stop, AC21, C12 if Q3 = A).
- `apps/sync-server/test/helpers/cluster.ts`: `STALL_TOLERANT` doc comment
  lists multi-approvals, AC18 fence, C13 (and the Q3 tests), the command
  timeout users door-budget/outage, and #152.

Data model changes: none. Contracts: none. Docker impact: none.
Docs impact: none (test-only; no project docs describe these tests).

## Risks / edge cases

- A stall over about 2 s still closes sessions on `STALL_TOLERANT` (multi-timers
  above; #150's C15). Covered by the classification bar, not by wider windows.
- Outage Q-B5 keeps its 600 ms self-fence and 100 ms heartbeat on purpose: a
  stall over 600 ms in its start-up can still fence it. Not seen with the
  candidate; residual.
- door-budget's "a real timeout" and outage's stall tests now wait 2 s for the
  command timeout (+2 s and +4 s per file, measured).
- AC24's precondition waits for A's disconnect: if A's disconnect is replayed
  (stall over 2 s), the wait covers it (8 s); if it never comes, the test
  fails at the wait with `timed out waiting for condition`, which is a real
  signal (a disconnect never applied).

## Security

Security-sensitive: no. Test-only change to timing options and one test
precondition; no product code, endpoints, messages, dependencies, secrets or
user data.

Implementer model: opus
Reason: each edit is small and follows #110/#150's pattern
(`multi-delivery.redis.test.ts`, multi-cluster AC19), but six files change
and the stress verification and failure classification need judgment.

## Gate 2 questions (each with a recommendation)

**Q1. Add outage C4, multi-approvals AC20, redis-storage-contracts LiveGroups
and redis-stored-values to the scope?**
Recommendation: **A. outage C4 (both C4 tests) and multi-approvals AC20 (both)
are in, at no extra cost**: the file-level changes above already cover them,
and they failed in the baseline (C4 x3, AC20 x3) and passed with the
candidate. **redis-storage-contracts and redis-stored-values: record only.**
They connect through `testLink`, which already uses the production 2 s command
timeout, so a failure there is a stall over 2 s, and the only lever is the
shared helper (out of scope). redis-stored-values failed once with the
candidate (bg, `StorageUnavailableError`).
B: record all four only (then the C4/AC20 gains are still there, just not
claimed).

**Q2. Per-test overrides beyond `STALL_TOLERANT`, or wider windows for AC18
fence / outage?**
Recommendation: **A. none, as #150 Q1 = A.** The plan keeps AC18 fence's lease
windows, C13's liveness/self-fence and Q-B5's fence windows exactly as they
are; it only moves the windows these tests don't assert on to
`STALL_TOLERANT`. Nothing goes beyond it. If a stress bar fails for a test
on `STALL_TOLERANT` outside the classes below, the engineer/QA return
`BLOCKED` with the dump and the user decides per test.

**Q3. Do the other files that failed in #150's runs join the scope?**
Recommendation: **A. fold in only what shares a file and the cause, with a
one-line spread: multi-sweep "clean stop", AC21 and C12** (clean stop x3 and
AC21 x1 in this baseline, clean stop again with the candidate; C12 in #150's
runs). multi-approvals Q-B3 and deny/cancel are already in via Q1 = A;
outage AC26/Q-B5 and door-budget are already in scope; multi-cluster AC18
create-if-absent is already on `STALL_TOLERANT` (stall over 2 s, residual).
**Leave out, record only**: multi-sweep "partitioned instance fences itself
before its peer sweeps it", multi-liveness AC1-AC4, lease-lock "renews while
held" and redis-privacy AC25. They assert the short fence/liveness/renew
windows themselves (#110 "Alternatives rejected"), so `STALL_TOLERANT` doesn't
fit them; each needs its own design (wider ratios or a different stall
model). Open one follow-up issue for them only if the user wants it.
B: everything listed (needs per-test design, a larger PR). C: none of them.

**Q4. The 1 s latency checks in multi-delivery (in-order moves and 12.18 join
`worst < 1000`) under load.**
Evidence: overshoots only under the heavy L2-style shape (#150 revision 1:
1038, 1365, 1078, 1215 ms; this baseline: 1781 ms, bg, it. 3), never in the
count bar (QA round 2: 50/50) or quiet runs, and no close, fence, resync or
storage event in any dump: the process was not scheduled, the product did
nothing wrong. The requirement itself (#35 spec AC17) says "the test asserts
the bound on a local run"; the PRD target is user-perceived latency on a
healthy server.
- **A. Leave them unchanged (recommended).** The bound stays 1 s, measured in
  every run. Overshoots under deliberate saturation stay an allowed,
  documented class in the classification bar (class 3), as in #150. Cost: the
  saturated stress run can still show them.
- B. Subtract measured event-loop stall from each sample (a drift timer in the
  test) and assert `worst - stall < 1000`. Keeps 1 s for product time, removes
  machine time. Cost: new measuring code in a test, and stalls of the Redis
  process are not seen. Small but it changes what the assertion means.
- C. Allow one outlier (e.g. at most 1 of 20 samples over 1 s, all under
  2 s). Weakens the bound (AC6); not recommended.
- D. Raise the bound to 2 s. Weakens 12.7/12.18; not recommended (as #150).
- E. Run the two tests only in a quiet run (a separate invocation). Needs a
  config/script change (out of scope: no serial runs, no vitest config
  change); not recommended.

## Test plan (mapped to acceptance criteria)

**Quiet-machine rule (every Redis run, engineer and QA):** as #150: before
each run or stress iteration, CPU average below 35 % over about 30 s
(`powershell -NoProfile -Command "(Get-Counter '\Processor(_Total)\% Processor Time' -SampleInterval 5 -MaxSamples 6).CounterSamples | Measure-Object CookedValue -Average"`)
and no other session's vitest/pnpm test/lint/typecheck (by command line and
parent chain; run vitest by absolute path,
`<worktree>/apps/sync-server/node_modules/vitest/vitest.mjs`, so your own
processes are recognisable). If busy, wait and poll. Marker file
`C:\Users\Dell\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\side-session-notes\local_95f0d63a-c19b-4943-af66-d8e6d6a08fea\redis-load-RUNNING`
while running, deleted after. A watcher samples other sessions' processes
every 10 s during each run; an overlapped run is discarded and rerun (list
them in STATE.md). Redis: container `redis-load-150`,
`SYNC_TEST_REDIS_URL=redis://127.0.0.1:6390` exactly.

`FILES` = `test/door-budget.redis.test.ts test/outage.redis.test.ts
test/multi-sweep.redis.test.ts test/multi-cluster.redis.test.ts
test/multi-approvals.redis.test.ts test/multi-timers.redis.test.ts`.
**In-scope set S** = the ten listed tests, plus Q1/Q3 additions as decided
(with the recommendations: door-budget's failure describe, all of outage, all
of multi-approvals, multi-sweep C13, clean stop, AC21, C12). multi-cluster
AC22/AC25 and multi-sweep "partitioned": record only.

1. **AC1-AC3**: the evidence above, committed with this plan; the PR links it.
2. **Quiet, N = 10** (from `apps/sync-server`):
   `node <abs>/vitest.mjs run --no-file-parallelism $FILES`.
   Bar: all tests of the six files pass in 10/10.
3. **AC5 count bar, N = 5** (two suites in parallel, the spec's load):
   ```
   export SYNC_TEST_REDIS_URL=redis://127.0.0.1:6390
   (cd apps/sync-server && node <abs>/vitest.mjs run --reporter=json --outputFile=bg-server.json) > bg-server.txt 2>&1 &
   (cd apps/reader && node <abs-reader>/vitest.mjs run) > bg-reader.txt 2>&1 &
   wait
   ```
   Bar: every test in S passes 5/5.
4. **Classification bar, N = 5** (the shape above): the count-bar pair, and
   after `sleep 3` two more `(cd apps/sync-server && node <abs>/vitest.mjs run
   $FILES --reporter=json --outputFile=fg-a.json)` (and `fg-b`), `wait`, with
   the uncommitted failure dump (`test/setup.ts` global `afterEach` +
   `LogCapture` registry line in `test/helpers/test-server.ts`; reusable
   script, not in the repo:
   `node C:\Users\Dell\AppData\Local\Temp\claude\33e31bec027d5d78\3acb5c01-eed3-424c-a5a7-f0a9a41d3925\scratchpad\a152\diag.cjs apply|revert apps/sync-server`,
   with `DIAG_DIR` set to an output folder; revert after). An S failure is allowed only if the same iteration's background run
   also failed another file (stall-episode marker) **and** it is:
   1. a close or start-up error (`socket closed (1001 ...)`,
      `StorageStartError`, `StorageUnavailableError`, `Redis connection
      failed`, or `timed out waiting` with a `storage_unavailable_closed`,
      `timer_poll_failed`, `pubsub_link_lost:stalled` or `instance_fenced`
      event in the dump), or
   2. (multi-delivery, only with Q4 = A, if multi-delivery runs) a latency
      overshoot with no close, fence or resync event.

   Anything else is `BLOCKED` back to the architect with the dump: in
   particular any AC18 fence `group_lease_lost` miss, any AC24 leftover key,
   any C13 `leaderOnline` failure, and more than 2 allowed failures of one
   test in the 15 executions. (Amended by Revision 1 below.)
5. **AC6, AC7**: `git diff <base>... -- apps` shows only `startCluster`/
   `start()` options, the AC24 precondition, imports and comments: no
   `expect` line removed or changed, no `.skip`/`.todo`/`.only`.
6. **AC8**: `STALL_TOLERANT` doc comment lists the new users; `grep -rn
   "commandTimeoutMs: 2_000\|'2000'" apps/sync-server/test` finds no new local
   copy.
7. **AC9**: `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` (quiet
   gate first; main-redis AC4 may fail against a Redis without a password,
   #112: record it).
8. **AC10-AC12**: STATE.md records the Q4 decision and the evidence above;
   `git diff` of `multi-delivery.redis.test.ts` is empty unless Q4 = B.
9. Record any multi-cluster AC22/AC25 failure (observed only).

## Implementation chunks

1. `test(server): run door budget and outage redis tests on the production command timeout`
2. `test(server): run multi-approvals on stall-tolerant timings`
   (incl. the AC24 precondition)
3. `test(server): keep only the asserted windows short in ac18 fence and c13`
   (multi-cluster AC18 fence, multi-sweep C13, plus clean stop/AC21/C12 if
   Q3 = A)
4. `test(server): list the new stall-tolerant users` (`cluster.ts`)
5. (only if Q4 = B) `test(server): discount event-loop stalls in the 1 s latency checks`
6. `docs(state): record #152 verification` (STATE.md; the PR body carries the
   evidence and the bars' results)

No project docs chunk: `Docs impact: none`.

## Revision 1 (Gate decision 2026-12-02)

The engineer's classification bar stopped at iteration 1 (one heavy stall
episode, both instances fencing on silence); see STATE.md "Engineer
verification". The user decided (A for both):

- **Q5 = A, per-episode counting.** Failures of one test in the same stall
  episode (the same iteration, at the same moment across the background and
  foreground runs) count as **one** against the limit of 2 allowed failures
  per test in the 15 executions. AC19's 3 simultaneous start-up failures in
  iteration 1 count as one.
- **Q6 = A, a new allowed type for AC18 fence.** `expected group.left, got
  leader.offline` is allowed when the dump shows B's own lease lapsed
  (`group_lease_lost` or `storage_unavailable_closed` on B): B's leave
  overran the asserted lease windows in the stall, and A's `leader.offline`
  arrived first. A missing `group_lease_lost` on A is still `BLOCKED`.

With these, the classification bar is met. No test or window changes.
