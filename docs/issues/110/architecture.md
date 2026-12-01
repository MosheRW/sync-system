# Architecture: #110 more redis tests flaky under concurrent load (follow-up to #87)

Path: fast (test-only timing changes, no product bug found)
Branch: `test/110-redis-load-flakes`. Spec: [spec.md](spec.md).
Approach reused from #80 / #87 (measure, root-cause, change only the bound
the evidence shows is wrong, with an explicit number) and from #103 / #112
(`STALL_TOLERANT` cluster timings, wider wait bounds in two-instance races).

## Repo layout
- Layout: `monorepo` (pnpm workspaces `apps/*`, `packages/*`, no submodules).
- Affected package: `apps/sync-server`, **tests only**:
  `test/helpers/cluster.ts`, `test/multi-cluster.redis.test.ts`,
  `test/multi-delivery.redis.test.ts`, `test/multi-timers.redis.test.ts`,
  `test/multi-parking.redis.test.ts`, `test/restart-timers.redis.test.ts`.
  No product code, no vitest config, no dependency.
- Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` at the root.
  Redis files run only with `SYNC_TEST_REDIS_URL` set; a wrong name skips them
  silently (check that the counts below are reached, not "skipped").
- Open PRs checked on 2026-12-01: only #130 is open, and it touches none of
  these files. The engineer checks again before marking the PR ready.

## Decisions
Decisions: none open (no ADR). The user decides two scope points at Gate 2
(see "Gate 2 questions").

## Revision 1 (2026-12-01): after the engineer's BLOCKED on the stress bar
Chunks 1-8 are implemented and pushed. The stress bar (7 in-scope tests
15/15 over 5 iterations of the L2 shape) was not met: take-back 6/15, C15
3/15, create-if-absent 3/15, multi-timers keep-alive 1/15; multi-parking,
restart-timers, C14 15/15 (details: [STATE.md](STATE.md), Verification).
This section re-reads that evidence, adds two targeted injection sets, and
revises the pass bar and the chunks. Sections further down are the original
plan; where they differ, this section wins.

### What the stress logs show
- **The failures are clustered, not spread.** Iterations 2, 4, 5 and the
  engineer's 4 extra iterations: 0 in-scope failures (7 iterations, 21
  executions of each test, all 100 % CPU). Iterations 1 and 3: all 13
  in-scope failures. In iteration 1 the take-back failed in **all three**
  processes in the same ~20 s window; iteration 3 failed 15 tests in the
  background run, including non-cluster files (`redis-stored-values`: 5 s
  test timeout; `multi-process`: `server did not start` in 120 s).
  That is a machine-wide stall episode, not a per-test race.
- **No wrong outcome anywhere.** No `expect` failed in any in-scope test
  (never two leaders, never a wrong take-back reply, never a second
  `pubsub_link_lost`, never a double timer). Every in-scope failure is a
  close (1001 / 503), a start-up or `converged()` storage error, or a wait
  bound.
- **Two of the failures are slow replies on an open socket, below the
  server's own bound:** C15 `timed out waiting for group.joined` (L383,
  `groupAcross`, 2 s default) and create-if-absent `timed out waiting for
  group.created` (L301, 2 s default). `TestClient.next` throws `socket
  closed ...` when the socket is closed, so these sockets were open. On
  `STALL_TOLERANT` one step may take the lease wait (3 s) plus a commit (up
  to the 2 s command timeout), so a 2 s reply bound is below what the server
  is allowed to take: the same reasoning as chunk 6. C15's reconnect wait
  (L390-393, 5 s) is likewise below the replacement link's connect deadline
  (10 s since chunk 2; `connect.ts:412`).
- **"Redis connection failed (REDIS_URL)" fails in ~0.6 s**, i.e. not the
  connect deadline: it is the `INFO` start-up check on the default 500 ms
  command timeout (`connect.ts:262-283`). Redis rejected no connection
  (`rejected_connections:0`). Only out-of-scope tests on default timings
  hit it.

### Injection: is the take-back failure a timing issue or a lease/ordering bug?
Uncommitted scratch copy of the take-back round (deleted afterwards), 6
rounds, a synchronous busy-wait in round 3 at one point, dumping each
client's close code and frames and the servers' storage/fence/timer logs.
CPU 3-28 % before each run, one run at a time.

| Stall | Point | Timings | Wait | Result |
|---|---|---|---|---|
| none | - | `STALL_TOLERANT` | 8 s | pass |
| 2.5 s | after the first `advance(GRACE)` | `STALL_TOLERANT` | 8 s | **fail** L226: both `instance_fenced cause=silence`, members closed 1001 |
| 3.5 s | same | `STALL_TOLERANT` | 8 s | **fail** L226, same |
| 3.5 s | same | `STALL_TOLERANT` | **30 s** | **fail** L226, same |
| 2.5 s | after the resume `send` | `STALL_TOLERANT` | 8 s | pass |
| 3.5 s | after the resume `send` | `STALL_TOLERANT` | 8 s | **fail** L233: fenced, `storage_unavailable_closed type=group.resume`, back closed 1001 |
| 3.5 s | after B's leader drops | `STALL_TOLERANT` | 8 s | **fail** L239: fenced, back closed 1001 |
| 3.5 s | in the race | `STALL_TOLERANT` | 8 s | **fail** reply: `storage_unavailable_closed type=leader.takeBack` |
| none | - | production windows, 2 s cmd | 12 s | pass (test 10.9 s instead of 1.8 s) |
| 3.5 s | after the first `advance(GRACE)` | production windows, 2 s cmd | 12 s | **fail** L226, nobody closed: `timer_poll_failed` (the claim timed out) |
| 3.5 s | after B's leader drops | production windows, 2 s cmd | 12 s | **fail** in `converged()` (10 s bound < 2 x 5 s heartbeat), before the stall |
| 3.5 s | in the race | production windows, 2 s cmd | 12 s | pass |
| 3.5 s | after the first `advance(GRACE)` / in the race | production windows, **5 s cmd** | 12 s | pass / pass |

Reading:
- **Timing, not a lease/ordering bug.** Every stress signature of the
  take-back (L226, L233, L239, the reply wait, 503) is reproduced by one
  stall beyond the tolerance, and each of them is the server closing
  sessions as designed (fence after 3 s of silence, 1001 on an unavailable
  store). The test's `waitUntil(() => client.received...)` does not notice
  a closed socket, so a close shows up as `timed out waiting for condition`
  after the full wait. That is why the take-back reported "8 s waits
  timing out": **a wider wait cannot help** (30 s fails the same way).
- **The frozen manual clock makes one more case unrecoverable inside a
  round.** If the timer claim (`CLAIM_DUE`) runs in Redis but its reply
  misses the command timeout, the timer stays leased for `TIMER_LEASE_MS`
  (30 s) **on the test's `ManualScheduler`**, which does not move until the
  next `advance` (`timers.ts:claimDue`, `group-service.ts:runTimer`). In
  production the real clock moves and the timer fires 30 s late (ADR 0013:
  a failed handler runs again after the lease). Not a bug; noted below.
- **The tolerance is about 2-2.5 s of one stall.** That is what
  `STALL_TOLERANT` was designed for (#103/#112). Iterations 1 and 3 had
  longer stalls.

### Can a bigger tolerance (option c) make 15/15 reachable?
Only by leaving production behaviour:
- Production windows (self-fence 10 s, lease 10 s, lock wait 5 s) with the
  production 2 s command timeout still fail a 3.5 s stall (the lost timer
  claim above), make `converged()` need a longer bound, and add ~9 s per
  test (2 heartbeats of 5 s). RACE_WAIT_MS would have to grow to
  lock wait 5 s + commit 2 s + margin.
- Only a **5 s command timeout** passed every 3.5 s stall. No deployment
  runs that (production: 2 s). A test that passes only on a configuration
  nobody runs stops testing the product: a real 3.5 s stall makes a
  production server close sessions too, by design.
- And there is no upper bound: iteration 3 failed non-cluster tests with a
  5 s budget and a child process that could not start in 120 s.
Rejected.

### Is the 15/15-at-100 %-CPU bar meaningful here?
No, not as a count. The L2 shape (4 vitest processes, two of them the full
suites, on 8 threads) holds the CPU at 100 % for ~3 minutes, and in about 2
iterations out of 9 it produces stalls longer than any timing the product
uses. In those windows the correct server behaviour is to close sessions,
so a "pass" would need either a weaker test or a non-production timing.
The bar the spec asks for ("pass reliably under concurrent load, two suites
in parallel") is still testable, split in two:
1. a **count** bar at the spec's literal load (two full suites in parallel),
   and
2. a **classification** bar at the heavier L2 shape: failures are allowed
   only when they are a beyond-tolerance close, never a wrong outcome or a
   slow reply on an open socket inside the server's bound.

### Decision recommended for Gate 2: (a) + (b), plus diagnostics; not (c)
- **(b) Widen the remaining 2 s / 5 s waits that sit below the server's own
  bound** in the in-scope tests on `STALL_TOLERANT` (C15, create-if-absent).
  Justified by the same arithmetic the user accepted for chunk 6 (lease wait
  3 s + commit 2 s; connect deadline 10 s). Removes the open-socket timeouts
  (2 of the 6 C15/create-if-absent failures). Cheap, no behaviour change.
- **Diagnostics:** the take-back round's waits fail fast with the close code
  (`socket closed (1001 ...) while waiting for <step>`), and a failing round
  adds the servers' fence/storage/timer warnings to the error. No assertion
  changes; it only turns "timed out waiting for condition" into the real
  reason, so the classification bar can be checked from the log.
- **(a) A revised bar** (below), recorded honestly in the PR: the residual
  failures are stalls beyond the product's own tolerance.
- **Not (c):** see above.
Trade-off: the PR will not claim "never fails at 100 % CPU". It claims
"passes at the spec's load; at saturation it fails only by closing sessions
as designed, and every such failure says so". The alternative that does
claim more (c with a 5 s command timeout) tests a configuration nobody runs.

### Side finding (not a bug, no change in this PR)
A timer claim whose reply misses the 2 s command timeout is retried only
after the 30 s timer lease (ADR 0013 trade-off), so a grace handoff after a
slow Redis reply can start up to 30 s late in production. Members wait
longer without a leader; nothing is lost or duplicated. Not security
relevant. The orchestrator may offer a follow-up issue ("release a timer
claim whose reply timed out sooner"); not needed for #110.

## How the evidence was gathered
2026-12-01, this worktree at `9e1b8d7` (main + spec), Windows 11, 8 threads,
Vitest 4.1.12, Redis 7 in Docker at `redis://127.0.0.1:56391` (no password;
key prefixes are random per test, so no `FLUSHALL` was needed). All
experiments ran in **uncommitted scratch copies** (`test/zz110-*`, deleted
afterwards) that dump the servers' warn+/storage/fence/pubsub logs on failure.
CPU was 10-28 % before each run.

- **Injection**: a synchronous busy-wait (700 / 1200 / 1900 ms) at a named
  point, as in #103/#112; and a constant per-direction latency added in
  every `TcpProxy` (150 / 250 / 300 ms).
- **Load L1**: full `apps/sync-server` `vitest run` + full `apps/reader`
  `vitest run` in the background, the five files once in the foreground,
  3 times in a row. CPU 100 %.
- **Load L2** (original timings) and **L3** (planned fix): same background,
  but the foreground runs **two copies of the five files in parallel**, twice
  (4 foreground executions per test, plus the background full run).
  CPU 100 % in both.

### Results per in-scope test
| Test | Quiet | L1 (orig) | L2 orig, 4 fg + full | Injection, orig | Injection, fix | L3 fix, 4 fg |
|---|---|---|---|---|---|---|
| multi-delivery C15 | pass | 4/4 pass | **3 fail** (fg1-a, fg1-b, full) | stall 1200/1900 at the replace: pass | stall 1200/1900: pass | 4/4 pass |
| multi-timers keep-alive | pass | 4/4 | **1 fail** (+ frozen, door pause, method B in the same file) | stall 1200/1900: **fail** (fence) | pass | 4/4 |
| restart-timers door pause | pass (248 ms) | 4/4 | pass, **1.2-2.5 s** (file's slowest test; 5 s budget) | n/a | n/a | 4/4 (30 s budget) |
| multi-parking | pass | 4/4 | **1 fail** | stall 1200/1900: **fail** (fence) | pass | 4/4 |
| multi-cluster C14 | pass | 4/4 | 5/5 pass | stall 1200/1900: pass | pass | 4/4 |
| AC18 create-if-absent | pass | 4/4 | **2 fail** | stall 1200/1900: **fail** (503) | pass | 4/4 |
| AC18 take-back | pass | 4/4 | **2 fail** | stall 1200/2100: pass | pass | 4/4 |

L3 summary: all 4 foreground copies `31 passed (31)`. The L3 background full
run (original files, not fixed) still failed in out-of-scope tests (see "Not
in scope"). Constant latency of 150 ms or more each way fails almost every
cluster test on `group.created` (2 s `next()`), with or without the fix: that
is a uniformly slow Redis, beyond any realistic bound, and not the pass bar.

## Root causes

### Shared: test-only cluster timings tighter than one load hiccup (load/timing, not a bug)
Same mechanism as #103/#112 (`docs/issues/103/architecture.md`): the default
`startCluster()` uses a 500 ms Redis command timeout (production 2 000 ms),
`FAST_TIMINGS` (self-fence 1 s, lease and lease wait 1 s, heartbeat 150 ms)
and a 2 s Redis connect deadline (production 10 s, `src/config/redis.ts:15`).
A real-time stall or slow reply of 0.5-1 s makes the server do what it is
designed to do: the link goes `unreachable` (`storage_unavailable_closed`,
upgrades get 503), the instance self-fences (`instance_fenced cause=silence`,
`fence_closed`), or a lease wait times out (`storage_busy_closed`). Each
closes the sessions with `1001 temporarily unavailable`. During start-up the
same thing surfaces as `StorageStartError: storage start failed`,
`Redis connection failed (REDIS_URL)` or a `StorageUnavailableError` from
`converged()` (its `TIME`/`ZRANGE` run on the 500 ms link).

Logs from the failing injections show exactly this, e.g. multi-timers
keep-alive with a 1200 ms stall after `advance(PROMPT_AFTER)`: all three
instances log `instance_fenced cause=silence` + `fence_closed sessions=1`,
then `timed out waiting for condition`. multi-parking 1200 ms after the
recreate is sent: both fenced, `storage_unavailable_closed type=group.resume`,
`1001 ... while waiting for group.resumed`; 1200 ms before the parked resume:
`upgrade_refused limit=STORAGE` → `unexpected response 503`.

No duplicate timer firing, double `pubsub_link_lost`, wrong winner or other
wrong outcome was seen in any run: every failure was a close (1001/503), a
start-up error, or a wait bound. **No product bug found**, so
`Security-sensitive: no`.

### 1. multi-delivery C15: still flakes on current main, but not the #80/#86 race
Re-checked first, as the spec requires. #86 (PR #94, `5e1351c`) is in this
branch. Quiet, L1 (4/4) and every injection passed, but L2 failed it in 3 of
5 executions, **all three before the stall is even applied**:
- fg1-a: `StorageStartError: storage start failed` in `startCluster`
  (`StorageUnavailableError` at `Timeout`, i.e. the 500 ms command timeout);
- fg1-b: `StorageUnavailableError` at `cluster.ts:134`, `converged()`;
- full run: `Redis connection failed (REDIS_URL)` in `startCluster`
  (`cluster.ts` connect deadline 2 s).
No run logged more than one `pubsub_link_lost`, so #86's fix holds. The flake
is the shared start-up cause above. The spec's "leave C15 unchanged" applies
only if it no longer flakes; it does, so C15 changes (start-up bounds only;
its assertions, including exactly one `pubsub_link_lost`, stay).

### 2. multi-timers keep-alive: fence under a stall (reproduced)
L2 fg2-a: `timed out waiting for condition` (L119, the `leader.offline`
wait). Injection: 1200 / 1900 ms after any of the three `advance()` calls →
all instances fence, sessions close, wait times out. With the fix: pass.
The file's three other tests share `threeInstances()` and failed the same
way under L2 (frozen: `converged()` `StorageUnavailableError`; door pause:
`StorageStartError`; method B: `StorageStartError`).

### 3. restart-timers door-code pause: per-test budget (not reproduced; mechanism measured)
Single server, production timings (2 s command timeout, `testLink`), no
cluster, so the shared cause does not apply. The file sets **no
`testTimeout`**, so Vitest's default 5 s applies, while its sibling Redis
files set 30 s. The door-code test is the file's longest (15 sequential
wrong-code round trips, 3 code rotations, 2 server starts, a resume and a
join): 248 ms quiet, **1.2-2.5 s under L2**, about 2x the other tests of the
file (0.5-1.7 s), i.e. half of the 5 s budget at L2. The #87 round-2 load
also spawned two tsx children (47 s starts), clearly heavier. Same class as
#80's heartbeat finding (per-test budget below the sum of the test's own
bounded waits). Not reproduced here; the fix is the explicit budget.

### 4. multi-parking: fence / 503 under a stall (reproduced)
L2 fg2-a: `unexpected response 503`. Injection: see Shared. With the fix: pass.

### 5. multi-cluster C14: not reproduced; residual 1001 sources are the 500 ms command timeout and 1 s lease wait
Passed every run here (quiet, L1, L2, all injections). #112 saw it fail with
`socket closed (1001 temporarily unavailable) while waiting for group.resumed`
(L632) in runs with heavy ambient load. Its timings already rule out the
fence (90 s) and the stall probe (60 s heartbeat); the resume on A waits on
no pub/sub barrier (B publishes nothing to A in this test, so A's high-water
mark is 0). The only 1001 sources left on A are `storage_unavailable_closed`
(500 ms command timeout) and `storage_busy_closed` (1 s lease wait), the
shared cause. The fix keeps C14's long heartbeat/fence overrides and takes
the production command timeout and `STALL_TOLERANT` lease windows. Evidence
level: inferred, not reproduced; recorded as such in the PR.

Side finding (not changed): `proxy.stallConnection(1)` picks B's subscriber
by accept order. If B's command connection was ever replaced before that
(a command timeout replaces it, `src/storage/redis/connect.ts:457-469`),
index 1 is B's new command connection. The 2 s command timeout makes that
much rarer. See Risks.

### 6. AC18 create-if-absent: default cluster, fence / unreachable (reproduced)
L2: `1001 ... while waiting for a message` (L334) and `1001 ... while waiting
for group.created` (L315). Injection at round 5: 1200 / 1900 ms → `503`
(both fenced). The test runs on the default `startCluster()`; it was never
moved to `STALL_TOLERANT`. With the fix: pass.

### 7. AC18 take-back: wait bounds shorter than the server's own bounds (reproduced)
Already on `STALL_TOLERANT` (#103). L2: `timed out waiting for take-back
reply` (L275, 5 s) and `timed out waiting for group.joined` (L237,
`groupAcross`, 2 s default). #112 H0: `timed out waiting for condition`
(L236, the `leader.offline` `waitUntil`, 2 s default). Injected CPU stalls up
to 2.1 s pass, so it is not a close: the steps are slow, not broken. One step
of this race can legitimately take the lease wait (3 s) plus a commit (up to
the 2 s command timeout), more than 5 s, and the 2 s defaults are below the
lease wait. Fix: one named 8 s bound (the value #112 used for the same kind
of two-instance race in AC16 / last slot) for every wait in the round.

## Approach
No assertion removed or loosened, no retries, no skips, no product code, no
vitest config. Only `startCluster` options, the helper's connect deadline,
wait bounds and one file's test timeout change, each with a one-line comment
naming #110.

1. **Share `STALL_TOLERANT`.** Move the constant from
   `multi-cluster.redis.test.ts:18-36` to `test/helpers/cluster.ts`
   (exported, next to `FAST_TIMINGS`, same values, typed
   `ClusterOptions`-compatible), with its doc comment updated (#103, #112,
   #110; "survives a stall of up to ~2 s"). `multi-cluster` imports it.
   Pure move, no behaviour change.
2. **Connect deadline in `startCluster`.** `cluster.ts:89`
   `REDIS_CONNECT_TIMEOUT_SECONDS: '2'` → `'10'` (the production default,
   `DEFAULT_REDIS_CONNECT_TIMEOUT_SECONDS`), comment: harness bound, a
   healthy Redis under load can take over 2 s to connect (#110 L2, C15). It
   only lengthens a deadline on a reachable Redis; no test expects
   `startCluster`/`add()` to fail (checked: every caller in
   `multi-*.redis.test.ts`). This changes all cluster tests, which is the
   point: #112 rejected it as "only at saturation", L2 shows it at a
   2-copies + full-suites load.
3. **multi-delivery C15** (`multi-delivery.redis.test.ts:374-381`):
   `startCluster({ ...STALL_TOLERANT })` instead of the inline
   `{ ...FAST_TIMINGS, heartbeatMs: 1_500, selfFenceMs: 3_000, livenessMs: 4_500 }`;
   keep `await cluster.converged()`. Update the comment: since #86, a tick
   while a probe is in flight is skipped and a stale result is ignored, so a
   probe interval (500 ms) below the command timeout (2 s) is safe; the
   exactly-one-`pubsub_link_lost` assertion keeps checking that. Every
   assertion stays (`connections === 2`, 1001, `cause: 'stalled'`,
   `waitUntil(connected, 5_000)`, resume, move, exactly one lost). Run time
   goes from ~1-5 s to ~4-4.5 s under load (L3), inside the file's 30 s.
   `FAST_TIMINGS` is then unused in that file (only L380 uses it): drop it
   from the import (lint).
4. **multi-timers** (`multi-timers.redis.test.ts:48-53`, L50): `threeInstances()`
   starts `startCluster({ size: 3, scheduler, ...STALL_TOLERANT, ...apps })`.
   This covers keep-alive and the file's other three tests, which share the
   helper and showed the same failures. Timers stay on the `ManualScheduler`
   (`TIMER_LEASE_MS` on the manual clock), so "fires once" and every
   `claims(...) === 1` check is unchanged; `SETTLE_MS` (1.5 s, the 1 s safety
   poll) and the 5 s waits stay.
5. **restart-timers** (`restart-timers.redis.test.ts`): add
   `vi.setConfig({ testTimeout: 30_000 })` at the top of the `describeRedis`
   block (import `vi`), as `multi-timers`/`multi-cluster`/`multi-delivery`
   do, with a comment: the door-code test makes ~20 sequential round trips
   and 2 server starts, 1.2-2.5 s under load (#110), with the 5 s default
   as the only budget. No wait or assertion changes. All four tests get the
   budget (one `describe`).
6. **multi-parking** (`multi-parking.redis.test.ts:27`):
   `startCluster(STALL_TOLERANT)`. The `sleep(1_100)` stays (it is a lower
   bound for the epoch, a minimum, not a race), and the KEEP list stays.
7. **multi-cluster C14** (`:622-630`):
   `startCluster({ ...STALL_TOLERANT, redisTimings: { ...STALL_TOLERANT.redisTimings, heartbeatMs: 60_000, livenessMs: 120_000, selfFenceMs: 90_000 } })`.
   The long heartbeat/fence overrides (the reason the test works: B never
   probes its stalled subscriber) stay as they are.
8. **multi-cluster AC18 create-if-absent** (`:304-305`):
   `startCluster(STALL_TOLERANT)`. Its 8 s reply wait and 5 s `waitUntil`
   stay; `sleep(1_100)` stays (epoch).
9. **multi-cluster AC18 take-back** (`:226-302`): a file-local
   `const RACE_WAIT_MS = 8_000;` (comment: lease wait 3 s + a commit up to
   the 2 s command timeout, with margin; #110), used for:
   - the `leader.offline` `waitUntil` (L236, now 2 s default),
   - every other wait in the round (L240, L247, L250, L254, L267, L273,
     L281, now 5 s),
   - `groupAcross(a!.ts, [b!.ts, b!.ts], {}, RACE_WAIT_MS)` (L234), through a new
     optional last parameter `waitMs = 2_000` of the file's `groupAcross`
     (default unchanged for every other caller).
   `sleep(200)` before the leader count stays, as do all `expect`s and the
   120 s test timeout (rounds took 10.8-17.1 s under L2/L3).
10. Update the `STALL_TOLERANT` doc comment's list of users.

Added by Revision 1 (only if the user picks (b) and the diagnostics at
Gate 2):

11. **Take-back diagnostics** (`multi-cluster.redis.test.ts`, take-back test
    only). A file-local helper, e.g.
    `untilOpen(clients: TestClient[], condition, step: string)`, that wraps
    `waitUntil(condition, RACE_WAIT_MS, step)` and, on each poll, throws
    `socket closed<closeInfo> while waiting for <step>` as soon as one of
    `clients` is closed (use `isClosed` and a public accessor for the close
    text if needed; `TestClient.next` already does the same). Use it for
    every wait of the round, with the clients whose close would make the
    step impossible (members for L222/L226; `back` for L233/L239/reply;
    `back` and `other` for "a leader"). Wrap the round body in a
    `try/catch` that rethrows the error with, appended, the round number
    and the events `instance_fenced`, `fence_closed`,
    `storage_unavailable_closed`, `storage_busy_closed`, `timer_poll_failed`,
    `timer_error` from `a.ts.logs` and `b.ts.logs` (event names and
    counts only, no payloads). Bounds, order of steps, every `expect` and
    the 120 s test timeout stay the same; `back.terminate()` /
    `other.terminate()` stay where they are. A test that passed still
    passes; one that failed now fails earlier, with its reason.
12. **Reply waits below the server's bound** (option (b)):
    - `multi-delivery.redis.test.ts`: the file's `groupAcross` gets an
      optional last parameter `waitMs = 2_000` (default unchanged for the
      other callers), C15 calls it with `REPLY_WAIT_MS`; C15's
      `again.next('group.joined')` and `again.next('position.updated')` take
      `REPLY_WAIT_MS`; the reconnect `waitUntil` (L390-393) goes 5 s →
      `12_000` with a comment (the replacement link's connect deadline is
      10 s since chunk 2). `const REPLY_WAIT_MS = 8_000` file-local, comment:
      on `STALL_TOLERANT` a step may take the lease wait (3 s) plus a commit
      (2 s), with margin (#110).
    - `multi-cluster.redis.test.ts` create-if-absent L301:
      `leader.next('group.created', RACE_WAIT_MS)`; rename nothing, but
      update the `RACE_WAIT_MS` comment to say it also bounds that reply.
    - Nothing else: the other 2 s / 5 s waits of these files belong to
      tests on the default timings (out of scope, #150).

Measured with exactly these changes (scratch copies, L3): all 31 tests of the
five files passed in 4/4 loaded executions, and every injection that failed
on the original timings passed.

### Alternatives rejected
- **Change `startCluster`'s default command timeout or `FAST_TIMINGS`.**
  Fixes every file at once, but AC18 fence, AC24, AC25, the outage and
  liveness tests rely on the short windows on purpose (#112). Per-test opt-in
  stays the rule.
- **Keep C15 unchanged** (spec's default). It still flakes (3/5 in L2), so the
  spec's own condition for leaving it is not met.
- **Only raise the 2 s `next()` waits.** The failures are closes (1001, 503,
  start-up errors), not slow replies; waiting longer changes nothing there.
- **Retry on 1001 / on start-up errors.** Would hide real closes.
- **`CHILD_START_MS`.** None of the in-scope tests spawns a child process;
  the #87 bound is not applicable. (The out-of-scope `multi-process` failure
  in L3's background run is the #87 test; see Not in scope.)
- **Run Redis files serially.** Shared vitest config, slows every run.

## Not in scope (observed, not changed)
- **multi-cluster AC22, AC25** (user decision: observed only, non-blocking).
  Not seen failing in any run here (L1, L2, L3, 9 executions each). #112 saw
  AC22 fail with `Redis connection failed (REDIS_URL)` in `startCluster`:
  that is the connect deadline this plan raises for every cluster test, so it
  may disappear as a side effect. AC25 relies on short windows on purpose.
- **multi-delivery's other tests** (P2-4, burst, lock/removal, roster/vice,
  its own C14, 12.18 join, in-order moves): failed in L2/L3 with the same
  shared cause (1001, `StorageStartError`, `Redis connection failed`). Not in
  the issue. Suggest a follow-up issue (Gate 2 question 2).
- **multi-process** (`server did not start`, L3 background): #87's test.
- **AC18 fence** (L2 fg2-b, `StorageStartError` in `startCluster`): not
  named; uses short windows on purpose.

## Gate 2 questions
1. The take-back waits go from 2 s / 5 s to 8 s, restart-timers gets a 30 s
   budget, and the cluster connect deadline goes from 2 s to 10 s. These are
   wait bounds and timeouts, not `expect` assertions (same reading the user
   accepted in #112). Recommendation: accept.
2. Open a follow-up issue for the other multi-delivery tests (same cause,
   reproduced in L2/L3)? Recommendation: yes; not done in this PR.

Both answered at the first Gate 2 (accepted; follow-up #150).

### Revision 1 questions (second Gate 2)
3. **Remaining stress failures: (a) + (b) + diagnostics, not (c)?**
   Recommendation: yes (see "Revision 1"). (b) widens C15's
   `group.created` / `group.joined` / `position.updated` waits 2 s → 8 s and
   its reconnect wait 5 s → 12 s, and create-if-absent's `group.created`
   wait 2 s → 8 s. (c) is rejected because only a non-production 5 s
   command timeout survives the observed stalls.
4. **Revised pass bar** (Test plan step 4 below): a 15/15 count at the
   spec's load (two full suites in parallel), and a classification bar at
   the heavier L2 shape (beyond-tolerance closes allowed and listed; no
   wrong outcome, no open-socket timeout inside the server's bound).
   Recommendation: accept.
5. Optional: a follow-up issue for the 30 s late timer after a timed-out
   claim (side finding, not a bug). Recommendation: the user's call; low
   priority.

## Files to modify
- `apps/sync-server/test/helpers/cluster.ts`: export `STALL_TOLERANT`; connect deadline `'10'`.
- `apps/sync-server/test/multi-cluster.redis.test.ts`: import `STALL_TOLERANT` (local copy removed); C14 and create-if-absent on it; take-back `RACE_WAIT_MS` and `groupAcross` `waitMs` param; comment.
- `apps/sync-server/test/multi-delivery.redis.test.ts`: C15 on `STALL_TOLERANT`, comment.
- `apps/sync-server/test/multi-timers.redis.test.ts`: `threeInstances()` on `STALL_TOLERANT`.
- `apps/sync-server/test/multi-parking.redis.test.ts`: `startCluster(STALL_TOLERANT)`.
- `apps/sync-server/test/restart-timers.redis.test.ts`: `testTimeout: 30_000`.
- Revision 1: `multi-cluster.redis.test.ts` (take-back `untilOpen` and failure context; create-if-absent `group.created` wait) and `multi-delivery.redis.test.ts` (C15 reply waits 8 s, reconnect wait 12 s, `groupAcross` `waitMs`). Possibly `test/helpers/test-client.ts`: a read-only `closeReason` getter if `closeInfo` is needed outside the class.

Data model changes: none. Contracts: none. Docker impact: none.
Docs impact: none (test-only; no setup, config, API or protocol change).

## Risks / edge cases
- The tolerance bound is a stall of about 2 s (command timeout) and a 3 s
  self-fence; saturation beyond that still fails (as in #112).
- C14: `stallConnection(1)` assumes B's command connection was never
  replaced. Not seen to fail here; with the 2 s command timeout a replacement
  needs a >2 s reply. If the engineer sees a C14 failure with a 1001 on B's
  side and no `pubsub` effect, report it (do not fix in this PR).
- The connect-deadline change touches every cluster test file
  (`multi-approvals`, `multi-liveness`, `multi-sweep` too). It only lengthens
  a deadline, so a test that passes today still passes; a broken Redis now
  fails after 10 s instead of 2 s.
- Run time: C15 +2-3 s, multi-timers +~1 s per test (heartbeat 500 ms for
  `converged()`), create-if-absent and C14 about the same.
- Background load from other sessions varies: verification records the CPU
  before and during each run.

## Security-sensitive areas
Security-sensitive: no
Test-only changes in six test files (helpers included). No product code,
endpoints, message handlers, schema, secrets, crypto or dependencies. No
product bug was found that would need a fix.
Revision 1: still `no`. The stress failures and the new injections show only
designed closes; the side finding (a timer up to 30 s late after a
timed-out claim) is latency within ADR 0013, with nothing lost, duplicated
or exposed. Chunks 9-10 are test-only.

## Implementer model
Implementer model: opus
Revision 1: the engineer continues after `BLOCKED`, and continuations are
Opus by rule; the verification needs judgment (classifying each stress
failure from its log). The code part (chunks 9-10) is small and fully
specified.

Original (chunks 1-8): `sonnet`
Six test files but each change is an option swap, a constant move or a wait
bound with exact values given here; it follows `STALL_TOLERANT` in
`multi-cluster.redis.test.ts:18-36` and #112's 8 s waits; no open design
decision. The verification protocol (load runs, CPU gating) is the longer
part; if the ambient load makes the bar unreachable, return `ESCALATE` /
`BLOCKED` as in #112 rather than widen anything not listed here.

## Test plan (mapped to acceptance criteria)
Run from `apps/sync-server` with `SYNC_TEST_REDIS_URL` (exact name) pointing
at a Redis 7 (the orchestrator gives the URL). Before every load run: CPU
below 35 % (`powershell -NoProfile -Command "(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average"`),
no other vitest/pnpm test run going; never two load runs at once. Record the
CPU before and the peak during. Never commit a scratch or injection file.

1. **AC "root-caused, with evidence"**: this document. The engineer re-checks
   in an uncommitted scratch copy, at the points above, with a synchronous
   1200 ms busy-wait: multi-timers keep-alive (after `advance(COUNTDOWN)`),
   multi-parking (after the recreate `send`), create-if-absent (round 5,
   before the resumes) fail on the old options and pass on the new ones.
   Record the result lines in the PR.
2. **AC "C15 re-checked before any change"**: the PR records the L2 result
   above (3/5 failures on current main, all at start-up, never more than one
   `pubsub_link_lost`), and the engineer's own baseline from step 4 run on
   the unchanged files.
3. **Quiet, N = 10**: the five files together, 10 runs in a row
   (`npx vitest run test/multi-delivery.redis.test.ts test/multi-timers.redis.test.ts test/restart-timers.redis.test.ts test/multi-parking.redis.test.ts test/multi-cluster.redis.test.ts`).
   Pass bar: the 7 in-scope tests, plus every other test of
   `multi-timers`, `restart-timers` and `multi-parking`, pass 10/10. Counts:
   `Tests 31 passed` per run once the files are clean (multi-delivery's other
   tests are expected to pass quietly; if one doesn't, list it, not blocking).
4. **Stress, two suites in parallel, N = 5 iterations** (the L2 shape). Each
   iteration, at the same time:
   - background: full `apps/sync-server` `npx vitest run` and full
     `apps/reader` `npx vitest run`;
   - foreground: **two copies in parallel** of the five-file command from
     step 3.
   Pass bar: the 7 in-scope tests pass in all 10 foreground executions and in
   all 5 background full runs (15 executions each). Also run **one baseline
   iteration on the unchanged files first** (before the first commit, or on
   `main`) and record its failures, so the PR shows before/after at the same
   load. Failures in other tests are listed, not blocking.
   **Revision 1: this 15/15 bar is replaced** by step 4R (the evidence is in
   "Revision 1"; the first run's numbers stay in STATE.md as recorded).
4R. **Revised stress bar** (after chunks 9-10; CPU gating as above, one
   load run at a time):
   - **Count bar, the spec's load, N = 5:** each iteration runs the full
     `apps/sync-server` `npx vitest run` and the full `apps/reader`
     `npx vitest run` in parallel (nothing else). Pass: the 7 in-scope tests
     pass in 5/5 iterations. Record CPU before and peak.
   - **Classification bar, the L2 shape, N = 5** (same command shape as
     step 4): every in-scope failure must be one of: a close
     (`socket closed (1001 ...)`, `unexpected response 503`), a start-up
     or `converged()` storage error (`StorageStartError`,
     `StorageUnavailableError`, `Redis connection failed`), or, for the
     take-back, an error whose appended context shows `instance_fenced`,
     `storage_*_closed` or `timer_poll_failed`. **Not allowed** (any one is
     `BLOCKED` and goes back to the architect): an `expect` failure, or a
     `timed out waiting for ...` with every relevant socket open and no
     such server event. Record the per-test counts and, per iteration,
     whether non-cluster tests also failed (stall episode marker).
   - Iterations 2/4/5-style clean runs are expected; the rate is recorded,
     not gated.
5. **AC "no assertion weakened, no skips"**: `git diff main...` shows no
   removed or changed `expect`, no `.skip/.todo/.only`; only `startCluster`
   options, waits, one `testTimeout`, the connect deadline, the constant
   move and comments.
6. **AC "checks"**: `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`
   (with Redis). Known: main-redis AC4 fails against a Redis without a
   password (environment, see #112 STATE.md); run it against a
   password-protected Redis or record it. `pnpm audit` failure is #142.

## Implementation chunks
1. `refactor(server): move STALL_TOLERANT to the cluster test helper`
2. `test(server): give cluster tests the production redis connect deadline`
3. `test(server): run multi-timers and multi-parking on stall-tolerant timings`
4. `test(server): run C15 on stall-tolerant timings`
5. `test(server): run multi-cluster C14 and AC18 create-if-absent on stall-tolerant timings`
6. `test(server): widen the AC18 take-back round waits to 8 s`
7. `test(server): give restart-timers tests a 30 s budget`
8. `docs(state): record #110 verification` (STATE.md only, the PR body
   carries the evidence)

(No docs chunk for project docs: `Docs impact: none`.)

Revision 1 (chunks 1-8 are done and pushed; add only after the second
Gate 2):
9. `test(server): report closes and storage events in AC18 take-back waits`
10. `test(server): widen C15 and create-if-absent reply waits to 8 s`
11. `docs(state): record #110 revised verification` (STATE.md; then update
    the PR body's Verification and mark the PR ready if the 4R bar holds)
