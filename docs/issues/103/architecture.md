# Architecture: #103 multi-cluster AC18 take-back race flakes under load

Path: fast (stays fast: test-only timing issue, no product bug)
Branch: `test/103-ac18-takeback-race`

## Repo layout
- Layout: `monorepo` (pnpm workspaces, no submodules).
- Affected package: `apps/sync-server` (tests only). Checks: `pnpm lint`,
  `pnpm typecheck`, `pnpm test`, `pnpm build` at the root; the Redis files
  run only with `SYNC_TEST_REDIS_URL` set (a wrong name skips them silently).

## Decisions
Decisions: none open

## Root cause

**The cluster in this test runs on test-only Redis timings that are 4 to 10
times tighter than production, so one real-time hiccup of about 0.5 s
(an event-loop stall, or a slow Redis reply through Docker Desktop on
Windows) makes the server do what it is designed to do: report Redis as
unavailable, or fence itself, and close the group's sessions with `1001`.
The test treats that close as fatal.** This is a test timing issue. There is
no product race.

The chain for the one observed failure (`socket closed while waiting for
group.created` at `groupAcross`, test line 211):

1. `startCluster()` (`test/helpers/cluster.ts`) uses
   `REDIS_COMMAND_TIMEOUT_MS=500` (production default is 2000,
   `src/config/redis.ts`) and `FAST_TIMINGS`: `selfFenceMs` 1000 (prod
   10 000), `leaseMs`/`waitMs` 1000 (prod 10 000 / 5000), heartbeat every
   150 ms, orphan sweep every 300 ms. So some Redis command (a renewal or a
   sweep) is in flight nearly all the time.
2. If that command's reply comes later than 500 ms real time, from a stalled
   event loop or a slow round trip, `RedisLink.command()`
   (`src/storage/redis/connect.ts`) times it out, replaces the connection and
   sets the link `unreachable` (security C4).
3. The next commit, here `group.create`, fails with
   `StorageUnavailableError`. `Connection` (`src/ws/connection.ts`) logs
   `storage_unavailable_closed` and closes the socket with
   `1001 temporarily unavailable` (ADR 0014). The client never gets
   `group.created`.
4. A stall of 1 s or more also fences both instances (`instance_fenced`
   cause `silence`, `src/storage/redis/instance.ts`, real
   `performance.now()` clock). During the race, a stall past `waitMs` gives
   `storage_busy_closed`. Both end the same way: the sessions close with 1001.

The AC18 take-back test is the most exposed test in the file. It runs 20
rounds, about 1 s each in a full suite, with around a dozen commits per round,
all in one process that also runs both servers, both TCP proxies and the
clients.

### Evidence (experiments in an uncommitted scratch copy of the test, Redis 7.2 at `:6403`, all reverted)
| Experiment | Result |
|---|---|
| Baseline, test alone, logs at trace, event-loop delay monitored | 20/20 rounds pass, about 300 ms per round, loop max delay 17-25 ms; log parsing in `graceClaims` under 2 ms per round (ruled out as a self-inflicted stall) |
| Busy-wait 600 ms before `group.create` in round 5 | **Fails with the exact original error** `socket closed while waiting for group.created`; server A logs `storage_unavailable_closed type=group.create`; no fence |
| Busy-wait 850 ms | Same failure, same log |
| Busy-wait 1200 ms | Same failure, plus `instance_fenced cause=silence` on A and B, `fence_closed` |
| Busy-wait 1200 ms right after the take-back is sent (the race) | `timed out waiting for take-back reply`: `storage_unavailable_closed type=leader.takeBack`, both instances fenced (the "times out" shape in the issue title) |
| Same 1200 ms stall at the race, with the planned timings | Pass |
| 1200 ms and 1900 ms stall before `group.create`, with the planned timings | Pass |
| 2600 ms stall, with the planned timings | Fails the same way (the bound is now the production command timeout, as expected) |
| Full `vitest run` + 3 copies with the planned timings + 3 with the current ones, in parallel | All 6 copies pass; full suite fails only on the known #104/#105 tests (release-files L11, main-redis AC4) |

### Hypotheses from the brief
- **(a) Manual clock mixed with real-time liveness**: partly confirmed, but not
  as a clock mix. The ManualScheduler only drives group timers and `ctx.now()`.
  Self-fence (`performance.now`), lease waits (`Date.now`) and the command
  timeout (`setTimeout`) are all real time. The two clocks are never compared
  with each other. The real cause is that the real-time bounds are very
  short (above).
- **(b) An overload or busy close path or a limiter**: the close is the
  storage-unavailable path (one of the "busy/unavailable" closes). It is not
  a rate or create limiter. No limiter event appears, and limiters answer with
  an `error` frame, not a close.
- **(c) A product race in take-back / grace handoff**: ruled out for this
  failure. It happens at round setup, before the race. In all runs the
  race assertions (one leader, matching record and reply) never failed. The
  close is the documented ADR 0014 / security C4 and C11 behaviour.

## Approach
Run this test's cluster on stall-tolerant timings (production command
timeout, real-time windows about 3 times wider), with the same ratios as
`FAST_TIMINGS` (liveness > self-fence > heartbeat; lease > renew). This follows
the existing pattern in `test/multi-delivery.redis.test.ts:380`
(`heartbeatMs: 1_500, selfFenceMs: 3_000, livenessMs: 4_500`) and the
per-test overrides at `multi-cluster.redis.test.ts:339-345`. The race itself is
driven only by the manual scheduler, so no assertion and no wait bound changes.

Planned values (verified above), a file-local constant in
`multi-cluster.redis.test.ts`, used only by the AC18 take-back test:

```ts
/**
 * Timings for the 20-round take-back race (#103): a load stall of up to ~2 s
 * must not close the sessions. Production command timeout (2 s); real-time
 * windows 3x FAST_TIMINGS, same ratios. The race runs on the manual clock.
 */
const STALL_TOLERANT = {
  commandTimeoutMs: 2_000,
  redisTimings: {
    ...FAST_TIMINGS,
    livenessMs: 4_500,
    heartbeatMs: 500,
    selfFenceMs: 3_000,
    leaseMs: 3_000,
    renewMs: 900,
    maxHoldMs: 9_000,
    waitMs: 3_000,
  },
};
// ...
cluster = await startCluster({ scheduler, ...STALL_TOLERANT });
```

Also add a diagnostic: `TestClient.next()` reports the close code and reason,
e.g. `socket closed (1001 temporarily unavailable) while waiting for
group.created`. That way the next flake in any suite shows which close path it
hit without a server log. The message still starts with `socket closed`, and
no test matches on its text (checked).

Alternatives rejected:
- **Widen `FAST_TIMINGS` or the `startCluster` default for every test**: the
  liveness, fence, sweep and lease tests rely on the short windows, so their
  run time and meaning would change. #76 (PR open) also edits `cluster.ts`.
- **Retry a round when the server closes with 1001**: this would hide real
  closes and weaken the test.
- **Raise the `waitUntil` bounds or the test timeout**: no bound was the cause
  (the failure was a close, not a timeout), so this would not fix it.
- **Product change (longer production timeouts, no close on a slow reply)**:
  the behaviour is correct and specified (ADR 0014, security C4/C11).
- #98's `CHILD_START_MS` approach is for child-process start-up and does not
  apply here. None of #98's files are touched.

## Files to modify
- `apps/sync-server/test/multi-cluster.redis.test.ts`: add the
  `STALL_TOLERANT` constant (with the comment) and pass it to `startCluster`
  in the AC18 take-back race test (L203-205). Nothing else in the file changes.
- `apps/sync-server/test/helpers/test-client.ts`: keep the close code and
  reason (from the existing `close` handler) and include them in the
  `socket closed ... while waiting for ...` error at L110.

Data model changes: none. Contracts: none. Docker impact: none.
Docs impact: none (test-only; no setup, config, API or protocol change).

## Risks / edge cases
- A stall longer than about 2 s still closes the sessions. That is the
  production bound, and a machine that slow is out of scope.
- Longer real-time windows make `cluster.converged()` take about 1-1.5 s
  once per run (heartbeat 500 ms). The test gets about 1 s slower in total.
- With the 2 s command timeout, a really dead Redis takes longer to surface in
  this test. This test never cuts Redis.
- Other 20-round or cluster tests in this file (e.g. AC18 create-if-absent,
  AC19 `leader.offline` vs `group.ended` under load) can flake the same way.
  They are out of scope here (spec). If they flake, they can reuse
  `STALL_TOLERANT` in a follow-up.

## Security-sensitive areas
Security-sensitive: no
Test-only changes. No product code, endpoints, schema, secrets or
dependencies.

## Implementer model
Implementer model: sonnet
Two test files, no product code, values and pattern given exactly
(`test/multi-delivery.redis.test.ts:380`), no open decisions.

## Test plan (mapped to acceptance criteria)
- **AC1 root cause recorded**: this document, the "Root cause" and
  "Evidence" sections. The engineer adds a short summary to the PR body.
- **AC2 passes reliably under load** (engineer, then QA, rerun):
  1. Stall check (scratch only, never committed): in a temporary copy of the
     test, busy-wait synchronously for 1200 ms
     (`const end = performance.now() + 1200; while (performance.now() < end) {}`)
     right before `leader.send({ type: 'group.create' ... })` in round 5.
     On `main` it fails with `socket closed (1001 temporarily unavailable)
     while waiting for group.created`. With the fix it passes. Delete the
     copy afterwards.
  2. Stress loop (Git Bash, from `apps/sync-server`, Redis at
     `SYNC_TEST_REDIS_URL`), 5 iterations, each running in parallel: one full
     `npx vitest run` plus 3 copies of
     `npx vitest run test/multi-cluster.redis.test.ts -t "take-back on A racing"`.
     Pass bar: the target passes in all 20 runs. Failures in other known flaky
     tests (#80, #87/#98, #101, #102, #104, #105) are listed, not blocking.
  3. Target alone: `npx vitest run test/multi-cluster.redis.test.ts` passes
     (all 12 tests).
- **AC3 no assertion weakened, no test skipped**: the diff touches only the
  `startCluster` options of one test and the error message text. No
  `expect`, `waitUntil` bound, `ROUNDS` or test timeout changes.
- **AC4**: `pnpm lint`, `pnpm typecheck`, `pnpm test` (with Redis), `pnpm build`
  pass. No new dependencies.

## Implementation chunks
1. `test(server): report the close code when a test socket closes`
   (`test/helpers/test-client.ts`)
2. `test(server): run the AC18 take-back race on stall-tolerant timings`
   (`test/multi-cluster.redis.test.ts`)

(No docs chunk: `Docs impact: none`.)
