# Architecture: #112 make multi-cluster redis tests stable under load

Path: fast (test-only timing changes, no product bug)
Branch: `test/112-multi-cluster-stall-tolerance`

## Repo layout
- Layout: `monorepo` (pnpm workspaces, no submodules).
- Affected package: `apps/sync-server`, tests only. The diff is limited to
  `apps/sync-server/test/multi-cluster.redis.test.ts`.
- Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` at the root.
  Redis files run only with `SYNC_TEST_REDIS_URL` set. A wrong variable name
  skips them silently.
- `test/helpers/cluster.ts`, `FAST_TIMINGS` and `test/helpers/test-client.ts`
  stay unchanged. Open PRs #97, #107, #109 and #111 were checked on
  2026-11-29, and none of them touches `cluster.ts` or
  `multi-cluster.redis.test.ts`. The engineer checks again at PR time.
- Out of scope, not touched: `redis-timers.redis.test.ts` and
  `src/storage/redis/timers.ts` (another session owns them), plus all
  production code.

## Decisions
Decisions: none open (no ADR). There is one scope question for Gate 2, under
"Gate 2 question" below.

## Root cause (shared)
The cluster runs on test timings: a 500 ms Redis command timeout, a 1 s
self-fence, a 1 s group lease and a 1 s lease wait. These windows are
real-time. A stall or slow Redis reply of about 0.5 s to 1 s does one of three
things. It times out a command (the link becomes `unreachable`, upgrades get
`503`, a commit gets `StorageUnavailableError`). It fences the instance (a
silence longer than `selfFenceMs`). Or it lapses a lease. Each of these closes
the sessions with `1001 temporarily unavailable` (ADR 0014, security C4/C11).
That is correct server behaviour. The tests treat it as fatal. This is the
#103 analysis applied to the rest of the file (see
`docs/issues/103/architecture.md`).

Load also exposes a second, separate cause. Once the windows are wider
(`STALL_TOLERANT`), the closes go away, but some waits in the test become
shorter than the server's own bounds. `TestClient.next()` defaults to 2 s,
while `STALL_TOLERANT.waitMs` is 3 s. AC18 last-slot also runs 20 rounds
inside the file's 30 s test timeout. Under load these show up as
`timed out waiting for ...` or `Test timed out in 30000ms`. Evidence is in
experiments H0, H1 and run 2 below.

## Evidence
All experiments ran in an uncommitted scratch copy of the test
(`test/zz112-scratch.redis.test.ts`, deleted afterwards), against a dedicated
Redis 7 container (`SYNC_TEST_REDIS_URL=redis://127.0.0.1:56391`, random key
prefixes per cluster). Background load came from other sessions, about 22
node processes on 8 cores. Stalls were injected as a synchronous busy-wait
(`while (performance.now() < end) {}`) at fixed points. "fix" means the
per-test changes planned below.

### Stall injection
| Test | Injection point | Current timings | Planned fix |
|---|---|---|---|
| AC6 | 1200 ms after the 3 instances start | **FAIL** `expected { state: 'unreachable' } to deeply equal { state: 'connected' }` | pass |
| AC6 | 700 ms there | pass | - |
| AC6 | 1200 ms while the 3 instances start | pass (not reproduced) | pass |
| AC16 | 700 ms and 1200 ms after the 40 creates are sent | **FAIL** `socket closed (1001 temporarily unavailable) while waiting for a message` | 1200 pass; 1900 fail (bound: 2 s command timeout, as in #103) |
| AC18 last-slot | 1200 ms before `group.create`, round 5 | **FAIL** `socket closed (1001 ...) while waiting for group.resumed` | with the timings only: `Test timed out in 30000ms` (see run 2) |
| AC18 last-slot | 700 ms after `groupAcross`, round 6 | **FAIL** `unexpected response 503` | 1900 pass |
| AC19 | 1200 ms after the first group is formed, before `advance(5 min)` (the L429 phase) | **FAIL** `socket closed (1001 ...) while waiting for group.ended` | pass |
| AC19 | 1200 ms right after the claimer is cut (claimer-stall phase) | **FAIL** same, survivors | 1200 and 1900 pass |
| AC24 | 700 ms before `join.approve` | **FAIL** `socket closed (1001 ...) while waiting for join.decided` | pass (command timeout only) |
| AC24 | 1200 ms there | **FAIL** same | **FAIL** (self-fence 1 s kept on purpose, see AC24) |
| C11 | 1200 ms after `startCluster`, before `groupAcross(b)` | **FAIL** `unexpected response 503` | pass |
| C11 | **no CPU stall**: `await sleep(1100)` at the same point | **FAIL** `unexpected response 503` | pass |
| C14 (not named) | 700 ms / 1200 ms before the resume | pass | pass |

AC19 timing: with the fix, the survivors get `group.ended` about 3.2 s after
the cut (0.35 s on the current timings). The test bound is 8 s.

AC18 last-slot round times without injection, on this loaded machine: 0.5 s
to 1.4 s, about 18 s for the 20 rounds, on both the current and the planned
timings. The 30 s test timeout leaves about 12 s of margin. Run 2 (fix, with
1.2 s stalls in the earlier tests of the same run) hit the 30 s timeout.

### Parallel load (whole file, no injection)
| Run | Load | Current timings | Timings fix only (no wait-bound changes) |
|---|---|---|---|
| M | 2 copies of the file + 2 CPU burners | 2/2 copies pass | 2/2 copies pass |
| H0/H1 | 1 full package `vitest run` + 2 copies of the file | copy 1: AC16 `timed out waiting for a message` (L183), AC18 last-slot `socket closed (1001) ... group.resumed`, create-if-absent 1001. copy 2: create-if-absent 1001. The full run's own copy: AC18 last-slot `Test timed out in 30000ms`, take-back `timed out waiting for condition` (L236), create-if-absent 1001 | copy 1: 12/12 pass. copy 2: AC16 `timed out waiting for a message` (L183), AC18 last-slot `timed out waiting for group.resumed` (L207). No 1001 closes |
| L0/L1 | 3 copies + 4 CPU burners (saturated) | 6-11 of 12 fail per copy: `Redis connection failed (REDIS_URL)` in `startCluster`, 2 s `next()` timeouts, 503 | same shape. Both configurations fail. This load is beyond any realistic bound, and it is **not** the pass bar |

Results of the final check, with the full planned change and the H load:
see "Verification results" at the end. The engineer repeats that check
(test plan).

### Mapping to the reported failures
- `Redis connection failed (REDIS_URL)` (AC6 under load): this comes from
  `startCluster` → `connectRedis`. The `INFO` checks run on the link's command
  timeout (500 ms), and the connect deadline is fixed at 2 s in `cluster.ts`.
  A busy-wait during start-up did not reproduce it. It reproduced only at
  saturation (L0/L1), in both configurations. The planned 2 s command timeout
  covers the `INFO` part. The 2 s connect deadline lives in the helper and
  stays (see Risks).
- `unexpected response 503`: the upgrade is refused while the link is
  `unreachable` (command timeout) or the instance is fenced
  (`src/ws/upgrade.ts`).
- `expected group.ended, got leader.offline` (AC19 L429): not reproduced in
  exactly this text. It is the same chain seen one step earlier: the leader's
  session on A closes with 1001 (unreachable or fenced), so the members on
  B/C first get `leader.offline` and `next('group.ended')` rejects it. The
  injected stall at that phase gave the 1001 close on the leader.

## Per-test decision

### AC6: `STALL_TOLERANT`
`startCluster({ size: 0, ...STALL_TOLERANT })`. Nothing in the test depends
on a short window. It asserts `connected`, `startup_sweep` and one position
fan-out. Bound: a stall up to about 2 s.

### AC16: `STALL_TOLERANT` and the 40-create wait at 8 s
`startCluster({ apps, codeRandom, ...STALL_TOLERANT })`. Then the replies to
the 40 concurrent creates wait `l.next(undefined, 8_000)` instead of the 2 s
default. The test checks that codes stay unique under collisions, not how
fast the replies come. Under H load the 2 s default timed out in both
configurations. 8 s is the bound the sibling create-if-absent test already
uses for its two-instance race (`r.next(undefined, 8_000)`, L325).

### AC18 last-slot: `STALL_TOLERANT`, resume wait at 8 s, test timeout 120 s
- `startCluster({ apps, ...STALL_TOLERANT })`.
- `r.next('group.resumed', 8_000)` for the two concurrent resumes. One of
  them can queue behind the other instance's group lease for up to
  `waitMs` (3 s on `STALL_TOLERANT`). A 2 s wait is shorter than the
  server's own bound, which was the H1 failure.
- Per-test timeout `120_000`, the value the file's other two 20-round AC18
  tests already use (take-back L298, create-if-absent L354). 20 rounds at
  about 0.9 s are about 18 s unloaded, and the 30 s default was hit (run 2,
  H0 full).
- `sleep(200)` before the `replaced` check stays. Cross-instance delivery is
  sub-second, and widening it would change the race the test observes.

### AC19: production command timeout and `STALL_TOLERANT` windows; claimer stall stays deterministic
The claimer stall does not depend on a short time window:
- The stall is a promise held in `beforeCommit` until the test releases it,
  so it is deterministic.
- The partition is `proxy.cut()`, also deterministic.
- "Fires again elsewhere" is driven by `timerLeaseMs: 10_000` on the
  **ManualScheduler** clock (`ctx.now()` in `src/storage/redis/timers.ts`,
  read only), followed by `scheduler.advance(10_000)`. This stays exactly as
  it is.

The only real-time windows are the group lease ones (the override
`leaseMs 300 / renewMs 100 / maxHoldMs 150 / waitMs 3000`). They set how soon
a survivor gets the group lease that the cut claimer held. They are a speed
knob, not what is being tested. They are also a stall hazard: a stall over
300 ms between acquire and commit lapses the lease. So:

```ts
cluster = await startCluster({
  size: 3,
  scheduler,
  apps: [...],
  commandTimeoutMs: STALL_TOLERANT.commandTimeoutMs,
  redisTimings: { ...STALL_TOLERANT.redisTimings, timerLeaseMs: 10_000, waitMs: 6_000 },
  perNode: ...unchanged,
});
```

- `waitMs: 6_000` is more than `leaseMs` (3 s). A survivor's acquire then
  outlasts the cut claimer's lapsing lease (lease 3 s since its last renewal).
  Without this, the wait would equal the lease and leave no margin. Measured
  with this: survivors end 3.2 s after the cut, and the bound stays at the
  test's 8 s (`next('group.ended', 8_000)`), unchanged.
- The `next('group.ended', 5_000)` wait for the first group stays.
- `release?.()` at the end stays. No assertion follows it, so the longer
  `maxHoldMs` (9 s) changes nothing that is checked.

### AC24: production command timeout only; keep `FAST_TIMINGS`
`startCluster({ apps, commandTimeoutMs: STALL_TOLERANT.commandTimeoutMs })`.
The test asserts TTL bounds tied to `FAST_TIMINGS`:
`:inst:` ≤ 1_500 (`livenessMs`) and `:lock:` ≤ 1_000 (`leaseMs`).
`STALL_TOLERANT` would raise them to 4_500 and 3_000. The assertions would
then have to be loosened, which the spec forbids. The reported failure (503)
and the 700 ms injection are command-timeout failures, and the fix covers
them. A stall over about 1 s still fences the instance (1.2 s injection
fails). That is a documented residual risk for a test that takes about 1 s.

### C11: `STALL_TOLERANT` for the healthy instance; the pause stays on A's manual clock
Root cause, specific to this test: `redisTimings: { ...FAST_TIMINGS,
heartbeatMs: 60_000 }` applies to **both** instances. A (index 0) needs it:
its self-fence runs on the manual `monotonic: () => clock`, and a renewal
after `clock += 10_000` would unfence it. B runs on the real clock, so with
no renewals for 60 s it self-fences 1 s after its registration, by design.
The test must therefore get through starting A and `groupAcross(b)` within
about 1 s of B's start. A plain `await sleep(1100)` with no CPU load at all
fails it (`unexpected response 503`: B refuses upgrades while fenced).

Fix: the heartbeat override goes to A only, and both use `STALL_TOLERANT`:

```ts
cluster = await startCluster({
  ...STALL_TOLERANT,
  perNode: (index) =>
    index === 0
      ? {
          monotonic: () => clock,
          redisTimings: { ...STALL_TOLERANT.redisTimings, heartbeatMs: 60_000 },
        }
      : {},
});
```

- The pause stays deterministic: `clock += 10_000` is still far past A's
  self-fence (3 s), so A is fenced at the join. The assertions (1001, the
  registry and record hold only the leader, `/health` 200) do not change.
- A side benefit: A's Redis liveness key now lives 4.5 s instead of 1.5 s.
  The "writes nothing as its old ID" check therefore rests on the self-fence
  alone, and not on A's key also having expired in a slow run.

### Not in the named list (observed, not changed here)
- **C14** failed twice in plain, unloaded whole-file runs on the current
  timings (`socket closed (1001 temporarily unavailable) while waiting for
  group.resumed`, L632). It did not reproduce with 700/1200 ms stalls before
  the resume, nor under the M/H load. Root cause not found. Its timings are
  already wide (heartbeat 60 s, self-fence 90 s), so it is not this
  mechanism. Follow-up question below.
- **AC18 create-if-absent** (1001 under H0) and **AC18 take-back**
  (`timed out waiting for condition` at L236 under H0, despite
  `STALL_TOLERANT`) also flake under heavy load. They are not in this spec.
  Follow-up question below.
- AC18 fence, AC22 and AC25 failed only at saturation (L0/L1). AC18 fence and
  AC25 rely on short windows on purpose (lease lapse, fence after a cut).

## Approach
Change only `multi-cluster.redis.test.ts`, reusing the file-local
`STALL_TOLERANT` constant (#103/PR #106) per test as decided above. Update the
`STALL_TOLERANT` doc comment so it no longer says it is used only by the
take-back race. No helper, no `FAST_TIMINGS` change, no assertion change, no
skip.

Alternatives rejected:
- **Widen `FAST_TIMINGS` / the `startCluster` default**: changes every
  Redis test in the package, and the AC18 fence, AC25 and liveness tests rely
  on the short windows. The spec puts this out of scope.
- **Switch AC24 to `STALL_TOLERANT`**: its TTL assertions would need looser
  bounds.
- **Keep AC19's 300 ms lease and only raise the command timeout**: this
  leaves a 300 ms lease-lapse hazard on every commit in the test, for no
  gain. The claimer stall does not need it.
- **Raise `connectRedis` deadline in `cluster.ts`**: helps only at
  saturation (where both configurations fail anyway), and touches a shared
  helper.
- **Retry on 1001**: would hide real closes.

## Gate 2 question (scope of "no assertion loosened")
The plan raises two **wait bounds** from the 2 s default to 8 s (AC16
40-create replies, AC18 last-slot concurrent resumes), and AC18 last-slot's
test timeout from 30 s to 120 s. These are not `expect` assertions, and the
values already exist in the same file for the same kind of two-instance race.
Without them, the H-load runs still fail as timeouts (H1). Recommendation:
accept them as "not loosening an assertion". If the user disagrees, AC16 and
AC18 last-slot get only the timings change, and their remaining load flake
is documented.

## Files to modify
- `apps/sync-server/test/multi-cluster.redis.test.ts`: per-test `startCluster`
  options as above (AC6, AC16, AC18 last-slot, AC19, AC24, C11); the 8 s waits
  in AC16 and AC18 last-slot; the `120_000` timeout on AC18 last-slot; the
  `STALL_TOLERANT` comment.

Data model changes: none. Contracts: none. Docker impact: none.
Docs impact: none (test-only, no setup, config, API or protocol change).

## Risks / edge cases
- The tolerance bound is the production command timeout (2 s): a 1.9 s
  stall still fails AC16. Accepted, as in #103.
- AC24 keeps a 1 s self-fence (the assertions require it).
- `startCluster`'s 2 s connect deadline is unchanged, so at saturation the
  start-up can still fail with `Redis connection failed (REDIS_URL)`.
- Run time: about +3 s for AC19 (lease 3 s) and about +1 s per
  `STALL_TOLERANT` cluster for the heartbeat. AC18 last-slot timing is
  unchanged.
- Other sessions share this machine. Background load varies, so the
  verification records the load used.

## Security-sensitive areas
Security-sensitive: no
Test-only changes in one test file. No product code, endpoints, schema,
secrets or dependencies.

## Implementer model
Implementer model: sonnet
One test file, exact values given per test, follows the existing
`STALL_TOLERANT` pattern in the same file (`multi-cluster.redis.test.ts:23`),
no open design decision (the Gate 2 question is the user's to answer).

## Test plan (mapped to acceptance criteria)
Run everything from `apps/sync-server` with
`SYNC_TEST_REDIS_URL=redis://127.0.0.1:56391`. Never commit an injection.

1. **AC "reproduced"**: this document (Evidence). The engineer re-checks
   each named test in an uncommitted scratch copy with a synchronous 1200 ms
   busy-wait at the points in the table: it fails on the old options and
   passes with the new ones. AC24 uses 700 ms. C11 additionally uses
   `await sleep(1100)`.
2. **AC "N consecutive runs, no load"**: N = 10,
   `for i in $(seq 10); do npx vitest run test/multi-cluster.redis.test.ts || break; done`.
   All 12 tests pass in 10/10 runs. Record the command and the result in the
   PR.
3. **AC "N runs under parallel load"**: N = 5 iterations. Each one runs in
   parallel one full `npx vitest run` and 2 copies of
   `npx vitest run test/multi-cluster.redis.test.ts` (the H load). Pass bar:
   AC6, AC16, AC18 last-slot, AC19, AC24 and C11 pass in all 15 executions
   (10 copies plus 5 in the full runs). Failures in other tests (C14,
   create-if-absent, take-back, other files under #110) are listed in the PR,
   not blocking.
4. **AC "no assertion weakened"**: the diff changes only `startCluster`
   options, the two `next()` wait arguments, one test timeout and a comment.
   No `expect`, no `.skip`/`.todo`/`.only`.
5. **AC "production untouched / helpers unchanged"**:
   `git diff --stat main...` shows only the test file (plus docs). Recheck
   `gh pr list` for `cluster.ts` (no change is planned there anyway).
6. **AC "full pnpm test"**: `pnpm lint`, `pnpm typecheck`, `pnpm test`
   (with Redis), `pnpm build` pass.

## Implementation chunks
1. `test(server): run multi-cluster AC6, AC16 and AC18 last-slot on stall-tolerant timings`
   (incl. the two 8 s waits, the 120 s timeout, the `STALL_TOLERANT` comment)
2. `test(server): give the AC19 timer test stall-tolerant windows`
3. `test(server): keep the C11 heartbeat override on the paused instance only`
4. `test(server): use the production command timeout in the AC24 key test`

(No docs chunk: `Docs impact: none`.)

## Verification results (planner's check, scratch copy, full planned change)
| Run | Load | Result |
|---|---|---|
| H2 | 1 full package `vitest run` + 2 copies of the file | 2/2 copies 12/12 pass. The full run failed only `main-redis` AC4 (known, #102/#105) |
| H3 | same | 2/2 copies 12/12 pass. The full run failed only `main-redis` AC4 |

Caveat: H2/H3 ran on 2026-11-30 after the Redis container restarted. The full
runs failed far less than in H0/H1, so background load was probably lower.
The current timings were not re-run at that exact load, so H2/H3 alone show
that the plan passes, not that it beats the old timings. The comparison
evidence is the stall table and H0/H1. The engineer's 5-iteration load run
(test plan 3) is the acceptance check.
