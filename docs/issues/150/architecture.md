# Architecture: #150 remaining multi-delivery redis tests flaky under concurrent load

Path: fast. Change type: test. Spec: [spec.md](spec.md). Follow-up to #110
([architecture](../110/architecture.md)).

## Repo layout

`single`-style pnpm workspace monorepo (no submodules, `git submodule status`
empty). Only `apps/sync-server` (tests) is touched. Checks: root `pnpm lint`,
`pnpm typecheck`, `pnpm test` (with `SYNC_TEST_REDIS_URL`), `pnpm build`.
PRs are stacked: #152 will branch from this PR's branch; nothing changes for
#150 itself.

## Decisions

Decisions: none open (no ADR). One Gate 2 question (Q1, below).

## Evidence on main (AC1, AC2, AC3)

Branch head = main `73879d4` (after #149, `a53eba8`) plus docs only. Redis 7
container at `redis://127.0.0.1:6390`. **Quiet-machine gate before every
run**: CPU average over 30 s below 35 % and no other session's
`vitest`/`pnpm`/`eslint`/`tsc` process (the user's reader `pnpm start`
ignored); marker file present while running. Diagnostics ran in
**uncommitted scratch copies** (`test/zz150-*`, deleted before the commit).

**Discarded runs: none.** From 17:49 to 18:07 the machine was at 65-100 %
CPU with other sessions' lint/typecheck/vitest; no Redis run was started in
that window. Every run below started on a quiet gate (CPU before listed). The
gate was checked at the start of each run, not during it.

### Quiet, unchanged file, N = 5 (CPU before 21/24/31/21/28 %)

`npx vitest run test/multi-delivery.redis.test.ts`: `Tests 10 passed (10)`
in 5/5 (about 16 s each). Every listed test passes on a quiet machine.

### Baseline stress, unchanged file, N = 3 (CPU before 8/21/7 %)

The L2 shape from #110 (commands in "Stress commands" below): background full
sync-server + full reader, foreground two parallel copies of the file (a
scratch copy that only adds an `afterEach` dumping warn+/pubsub/fence/storage
events of both nodes on failure). Per test, failures out of 9 executions
(fg-a, fg-b, bg per iteration):

| Test                | Fails | Errors seen (iteration)                                                                  | Server events on failure                                         |
| ------------------- | ----- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| in-order moves      | 3     | `1001 ... while waiting for position.ack` (2 fg, 1 bg; it. 2)                            | `storage_unavailable_closed`, `pubsub_link_lost:stalled`         |
| burst               | 3     | `1001 ... position.ack` (fg-a, bg; it. 2), `StorageStartError` (fg-b; it. 2)             | `storage_unavailable_closed`, `timer_poll_failed`                |
| roster/vice         | 3     | `timed out waiting for condition` (it. 1), `1001 ... keepalive.prompt` (it. 2), `Redis connection failed` (bg it. 2) | `pubsub_link_lost:stalled`, `storage_unavailable_closed`, `timer_poll_failed` |
| 12.18 join          | 1     | `1001 ... while waiting for group.joined` (it. 1)                                        | `storage_unavailable_closed`, `pubsub_link_lost:stalled`         |
| C14                 | 1     | `1001 ... while waiting for group.created` (it. 3)                                       | `pubsub_link_lost:stalled`, `storage_unavailable_closed`         |
| P2-4                | 1     | `StorageStartError: storage start failed` (it. 3)                                        | (start-up)                                                       |
| Q-B10               | 1     | `Redis connection failed (REDIS_URL)` (it. 3)                                            | (start-up)                                                       |
| lagging link        | 2     | `Redis connection failed (REDIS_URL)` (fg-a, fg-b; it. 3)                                | (start-up)                                                       |
| lock/removal        | 0     | (not reproduced in these 9; failed in #110's runs)                                       |                                                                  |
| C15 (already fixed) | 0     |                                                                                          |                                                                  |

Same iterations, other files failed too (stall-episode marker; #152's scope):
door-budget, multi-sweep, instance, join-budget, multi-cluster AC24 and
**AC25** (`Redis connection failed (REDIS_URL)`, it. 2 bg; observed only per
the spec, not changed), restart AC13. AC22 did not fail. Reader 1101/1101.

So **no test is fixed on main by #149**: all 8 reproduced tests still fail,
lock/removal shares their setup (default `startCluster()`, two nodes, B
members) and is kept in scope.

### Root cause (AC2): load/timing, not a product bug

Every failure is one of the designed reactions of the default test cluster's
short windows (500 ms command timeout, `FAST_TIMINGS`) to a stall:

- `storage_unavailable_closed` → 1001: a group commit went over the 500 ms
  command timeout (production: 2 000 ms).
- `pubsub_link_lost:stalled` → `pubsub_resync` → 1001: the subscriber probe
  (every `heartbeatMs` = 150 ms, PING bounded by the 500 ms command timeout)
  failed.
- `timer_poll_failed` / `instance_fenced` → 1001: heartbeat silence over the
  1 s self-fence.
- `StorageStartError` and **`Redis connection failed (REDIS_URL)`**: why the
  latter still appears after #149 raised the connect deadline to 10 s:
  `connectRedis` (`apps/sync-server/src/storage/redis/connect.ts`, after the
  connect) runs `INFO server` and `INFO memory` on the **command timeout**
  (500 ms), and any failure there returns `STARTUP_MESSAGES.failed`. Only the
  2 s command timeout of `STALL_TOLERANT` covers it.

### Lagging link (AC3): a different, designed resync path under a stall

The test sets a high-water mark nothing will reach, so the leader's move
waits at the Q-B10 barrier (`PUBSUB_BARRIER_MS` = 1 000 ms,
`awaitReceived` in `apps/sync-server/src/storage/redis/pubsub.ts`), which then
logs `pubsub_barrier_timeout` and replaces the link (`lagging`). The expect
failure `b.ts.logs.find('pubsub_barrier_timeout')` undefined means the members
were closed with 1001 by another path first. Scratch injection test (the same
flow, the event trail of B relative to the move), 3 runs each, identical
every time:

| Case                                     | Close | B's events                                                                       |
| ---------------------------------------- | ----- | -------------------------------------------------------------------------------- |
| FAST, no stall                           | 1001  | `pubsub_barrier_timeout` +1008-1016 ms, `pubsub_link_lost:lagging`, `pubsub_resync:2` |
| FAST, B's subscriber connection stalled  | 1001  | `pubsub_link_lost:stalled` +626-633 ms, `pubsub_resync:2` (**no barrier log**)    |
| FAST, 1 200 ms event-loop busy-wait      | 1001  | `instance_fenced:silence` +1252-1263 ms, `fence_closed:2` (**no barrier log**)    |
| STALL_TOLERANT, subscriber stalled       | 1001  | `pubsub_barrier_timeout` +1003-1017 ms, `lagging`, `pubsub_resync:2`             |
| STALL_TOLERANT, 1 200 ms busy-wait       | 1001  | `pubsub_barrier_timeout` +1251-1259 ms, `lagging`, `pubsub_resync:2`             |

- The barrier timeout **is** always logged when the barrier is what ends the
  wait (row 1): no logging bug.
- Under a stall on FAST timings, the stall probe (150 ms tick + 500 ms
  timeout, about 650 ms) or the 1 s self-fence fires before the 1 s barrier.
  `replace('stalled')` / the fence release the waiting task without the
  barrier log and close the sessions with 1001. Both are designed paths
  (ADR 0012 at-most-once resync; security C11/C13 fence), so the product is
  correct; the test only names one of three valid causes.
- On `STALL_TOLERANT` the probe fails only after 2 s and the self-fence after
  3 s, so the barrier wins for stalls up to about 2 s: the assertion stays as
  it is (AC6).

No real bug found (AC4: nothing to fix in product code).

### Candidate fix under the same load, N = 3 (CPU before 9/7/5 %)

A scratch copy with all ten tests on `STALL_TOLERANT` (and no other change)
in both foreground slots: **60/60 executions passed** (each test 6/6). The
background full run (unchanged file) still failed roster/vice once (`1001 ...
group.joined`), and other files failed (outage AC26, door-budget), so the load
was the same. The two latency assertions (`worst < 1000`) held in every
execution; see Risks.

## Approach

Move every multi-delivery test that still uses the default cluster to the
shared `STALL_TOLERANT` from `apps/sync-server/test/helpers/cluster.ts`
(spread first, so each test's own `env`, `apps` and `perNode` stay as they
are). No new timings, no local copy (AC8), no reply-wait changes (the
evidence does not need them), no expect changed (AC6), no skips (AC7).

Rejected: widening reply waits or the latency bounds (not needed by the
evidence; would weaken 12.7/12.18); a test-only `barrierMs` option for Q-B10
(product plumbing for no observed failure); running Redis files serially
(out of scope).

## Files to modify

- `apps/sync-server/test/multi-delivery.redis.test.ts`: in-order moves,
  burst, lock/removal, roster/vice, 12.18 join, C14, P2-4, Q-B10, lagging
  link use `startCluster(STALL_TOLERANT)` / `{ ...STALL_TOLERANT, ... }`; one
  comment at the top of the suite (why, #150); one comment on the lagging-link
  test (the barrier must win the race against the stall probe and the
  self-fence, see this document).
- `apps/sync-server/test/helpers/cluster.ts`: `STALL_TOLERANT` doc comment
  lists the new users (all of multi-delivery) and #150; the comment on
  `REDIS_CONNECT_TIMEOUT_SECONDS` in `add()` notes that the start-up `INFO`
  checks run on the command timeout (neighbouring few-line finding, comment
  only).

Data model changes: none. Contracts: none. Docker impact: none.
Docs impact: none (test-only; no project docs describe these tests).

## Risks / edge cases

- **Latency assertions** (in-order moves `worst < 1000`, 12.18 `worst <
  1000`): `STALL_TOLERANT` removes the closes, not the latency. A stall of
  over 1 s during one move fails them as an `expect`. Not seen in 60
  executions; if it shows up, it is a Gate question, not a change the engineer
  makes (AC6).
- **Lagging link**: a stall over about 2 s that starts before the barrier can
  still let the probe win. Accepted as residual; same reading as above.
- **Q-B10**: the late message, published 200 ms after the move, must
  arrive within the 1 s product barrier. Passed in all runs; the barrier is a product constant and
  stays.
- **roster/vice** with `ManualScheduler` clocks: `converged()` reads
  `livenessMs` from the passed timings (4.5 s), so the convergence base is
  right.
- The C14 note from the spec (`stallConnection(1)` by accept order) only
  matters for C15, which already guards `proxy.connections === 2`.

## Security

Security-sensitive: no. Test-only change to timing options; no product code,
endpoints, messages, dependencies, secrets or user data.

Implementer model: opus
Reason: the change itself is small and follows #110's pattern
(`multi-cluster.redis.test.ts`, multi-delivery C15), but the stress
verification needs judgment, and Sonnet is unavailable until
2026-12-02 17:00 Asia/Jerusalem.

## Gate 2 question

**Q1.** If a test only passes with windows beyond `STALL_TOLERANT`, is a
per-test override acceptable? **Recommendation: no per-test override in this
PR.** The evidence shows none is needed (60/60). If the engineer's or QA's
stress bar fails for a test on `STALL_TOLERANT`, they return `BLOCKED` with
the diagnostics and the user decides then, per test, with the evidence in
front of them. Any override, if later approved, is a named, commented spread
over `STALL_TOLERANT` in the test, never a new shared constant.

## Test plan (mapped to acceptance criteria)

**Quiet-machine rule (every Redis run, engineer and QA):** before each run or
stress iteration, CPU average below 35 % over about 30 s
(`powershell -NoProfile -Command "(Get-Counter '\Processor(_Total)\% Processor Time' -SampleInterval 5 -MaxSamples 6).CounterSamples | Measure-Object CookedValue -Average"`)
and no other session's `vitest`/`pnpm -r test`/lint/typecheck running
(`powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select ProcessId,CommandLine"`).
If busy, wait and poll, never run alongside. Create the marker file
`C:\Users\Dell\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\side-session-notes\local_95f0d63a-c19b-4943-af66-d8e6d6a08fea\redis-load-RUNNING`
while running and delete it after. Any run that overlapped another session's
checks is discarded and rerun; list discarded runs in STATE.md. Redis: the
`redis-load-150` container, `SYNC_TEST_REDIS_URL=redis://127.0.0.1:6390`
exactly (not the local Redis 3.0).

1. **AC1, AC2, AC3**: the evidence above (committed with this plan, before
   any test change). The PR body links to it.
2. **Quiet, N = 10** (from `apps/sync-server`):
   `SYNC_TEST_REDIS_URL=redis://127.0.0.1:6390 npx vitest run test/multi-delivery.redis.test.ts`
   Bar: `Tests 10 passed (10)` in 10/10.
3. **AC5, stress, N = 5** (the L2 shape). Each iteration, all four at once,
   from the repo root, after the quiet gate:
   ```
   export SYNC_TEST_REDIS_URL=redis://127.0.0.1:6390
   (cd apps/sync-server && npx vitest run) > bg-server.txt 2>&1 &
   (cd apps/reader && npx vitest run) > bg-reader.txt 2>&1 &
   sleep 3
   (cd apps/sync-server && npx vitest run test/multi-delivery.redis.test.ts) > fg-a.txt 2>&1 &
   (cd apps/sync-server && npx vitest run test/multi-delivery.redis.test.ts) > fg-b.txt 2>&1 &
   wait
   ```
   Bar: each of the ten multi-delivery tests passes in all 15 executions
   (fg-a, fg-b, bg x 5). A failure is `BLOCKED` back to the architect with
   the error and the server events (an uncommitted copy with an `afterEach`
   that dumps `ts.logs.records()` warn+/`pubsub_*`/`instance_*`/`fence*`/
   `storage_*` events of every node when `ctx.task.result.state === 'fail'`,
   as used here; delete it after). Record CPU before each iteration, and
   failures in other files as the stall-episode marker (not blocking; #152).
   Record multi-cluster AC22/AC25 results if they fail (observed only).
4. **AC6, AC7**: `git diff main... -- apps` shows only `startCluster` options
   and comments: no `expect` removed or changed, no `.skip`/`.todo`/`.only`.
5. **AC8**: `grep -n "multi-delivery" apps/sync-server/test/helpers/cluster.ts`
   shows the updated doc comment; no other file defines stall-tolerant
   timings.
6. **AC9**: `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` (with
   the Redis URL above, quiet gate first). Known: main-redis AC4 may fail
   against a Redis without a password (environment, #112); record it.

## Implementation chunks

1. `test(server): run multi-delivery tests on stall-tolerant timings`
   (in-order moves, burst, lock/removal, roster/vice, 12.18 join, C14, P2-4).
2. `test(server): run multi-delivery lagging link and q-b10 on stall-tolerant timings`
   (the scope addition, with the lagging-link comment).
3. `test(server): list multi-delivery as a stall-tolerant user`
   (`cluster.ts` doc comments).
4. `docs(state): record #150 verification` (STATE.md; the PR body carries the
   evidence and the stress results).

No project docs chunk: `Docs impact: none`.
