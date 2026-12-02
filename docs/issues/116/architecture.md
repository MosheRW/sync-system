# Architecture: #116 test: stabilize redis-timers backlog tests under concurrent load

Path: fast. Spec: [spec.md](spec.md). Refs #110.

## Repo layout
Monorepo (pnpm workspaces), no submodules. Only `apps/sync-server` is touched,
and only one test file: `apps/sync-server/test/redis-timers.redis.test.ts`.
Checks: root `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`; the
Redis suites need `SYNC_TEST_REDIS_URL` (exactly this name; without it
`describeRedis` skips them silently).

Not touched: `src/` (no product bug, see below), `multi-cluster.redis.test.ts`
(another session), `test/helpers/*` (not needed).

## Decisions: none open

## Root cause (evidence)
Confirmed: **test-side**, not a product bug. Three findings.

### 1. Seeding is O(n) round trips and takes all the time
I ran an instrumented probe (a copy of the backlog tests, with a local prefix,
timing, a capturing logger at `debug`, and the CLAIM_DUE replies; removed
afterwards, not committed) against Redis 7.2.17:

| Run | seed 129 (258 sequential ZADD) | seed 64 (128 ZADD) | `runDue` | CLAIM_DUE calls / freed |
|---|---|---|---|---|
| probe alone, sequential seed (5 rounds) | 3.5 - 11.9 s | 2.0 - 7.1 s | 16 - 147 ms | always 3 `[64,64,1]` / 2 `[64,0]` |
| probe alone, one `MULTI` with two multi-member ZADDs | 21 - 50 ms | 8 - 32 ms | 15 - 99 ms | same |
| probe next to 2 full suites, sequential seed (6 rounds) | 10.0 - 32.5 s | 4.4 - 11.2 s | 23 - 452 ms | same, in all 12 runs |

(The machine also ran other sessions, so even "alone" was loaded.) Under
load, seeding alone is 2 to 6 times the 5 s vitest default `testTimeout`
(`vitest.config.ts` sets none), while `runDue` stays under 0.5 s. Batching
the seed makes it about 300 times faster.

In the same loaded run, the two parallel full suites both failed this file:
run 1 with `129` and `64` timing out (5009 / 5024 ms); run 2 also with the
"bounded batches" test (5012 ms). That test seeds only 5 members, but it
makes about 30 round trips, so at this load every round trip counts.
The file's other 8 tests, with about 10 to 15 round trips each, passed in
both runs. That is the budget the fixed tests must fit.

### 2. Product path (`pollLoop` / `CLAIM_DUE`) does not under-claim
Checked in `src/storage/redis/timers.ts` and `scripts.ts`, and in the probe:
- `freed >= CLAIM_BATCH` loop: CLAIM_DUE frees at most `limit` (64) members
  of `live` with a score before `now` and returns their count first. A full
  batch (64) loops again, so 129 gives 64, 64, 1 (3 calls) and 64 gives 64, 0
  (2 calls). The extra empty call for an exact multiple is by design and is
  what the test asserts. Every probe run under load matched exactly.
- `link.state !== 'connected'` early return: gives **0** calls, not 1. The
  probe saw `connected` before and after every `runDue`.
- A command that times out (2 s `bounded`) is swallowed as
  `timer_poll_failed` after the spy has recorded the call, so it *could*
  give 1. That is the designed degraded mode (ADR 0014: the link goes
  `unreachable` and the next poll retries; the lease covers claimed timers),
  not an under-claim bug. The probe captured no `warn`/`error` record in any
  of 22 runs, under load included. The plan adds an assertion so that, if it
  ever happens, the failure names it instead of showing a wrong call count.

### 3. The 64 failure is a cascade through the shared `prefix`
vitest does not abort a timed-out test body; it keeps running while the
next test starts. `prefix` is one `let` for the whole file, reassigned by
`setup()` and by the bounded-batches test, and read **late** by the old body:
- `seedExpired` reads `prefix` on every iteration, so a 129 body that timed
  out while seeding writes its remaining members into the 64 test's keys.
- The 129 body ends with `await inspect.flush(prefix)`. If it times out
  after its assertions, that flush deletes the 64 test's `live` / `lg` keys
  while the 64 test is still seeding. Its first CLAIM_DUE then frees fewer
  than 64 members, so `runDue` makes exactly **1** call. That is the
  reported failure.
- `vi.spyOn(link, 'script')` returns the *existing* spy when the method is
  already mocked (`@vitest/spy` 4.1.12, `isMockFunction` check), and
  `mockRestore()` clears its calls (`mockReset` then restore). So both bodies
  share one spy, and the old body's `finally` restores it and wipes the
  calls the new test recorded. This gives 0 calls or extra calls.

So: slow O(n) seeding makes 129 time out, and the shared mutable prefix lets
that timed-out body break the 64 test. No product change is needed.

### Reproduction on main (before the fix)
This plan's branch has the same `redis-timers.redis.test.ts`, `timers.ts` and
`scripts.ts` as origin/main 9ba4bbf (`git diff 9ba4bbf HEAD` is empty for
them). The loaded run above reproduces the failure on this code: 2 of 2
parallel full suites failed this file. The orchestrator's earlier run (2
parallel suites, 3 rounds) failed 1 of 6, with the exact 64 message.

## Approach
Only in `apps/sync-server/test/redis-timers.redis.test.ts`:

1. **Per-test prefix.** `setup()` creates a local `const prefix` and
   returns it with the rest. Every test destructures it
   (`const { prefix, ... } = await setup()`) and uses only that. The
   bounded-batches test uses `const prefix = randomPrefix()`. The file-level
   `let prefix` goes away. The contract harness gets its own
   `let contractPrefix`, set in `make()` and flushed in `cleanup`. The
   contract runs make/cleanup in sequence from its own `afterEach`, and no
   other test touches that variable. The `beforeAll` link uses its own
   `randomPrefix()` (the link's prefix is unused; each `redisContext` gets
   its `keyPrefix`).
2. **O(1) seeding.** `seedExpired(prefix, groupIds)` takes the prefix as an
   argument and writes both sets in one `MULTI` round trip, with one
   multi-member `ZADD` per key (`inspect.client.multi().zAdd(live, [...])
   .zAdd(lg, [...]).exec()`). Scores and members stay the same
   (`NOW - 1000 - i`, `app-a:<id>` / `<id>`). The bounded-batches test's 3
   extra ZADDs (malformed, kept in `live`, kept in `lg`) go into one `MULTI`
   too. Its claim loop keeps its per-iteration `zCard` checks: they are the
   assertions.
3. **Spy isolation.** The spy is created right before `runDue` and restored
   in `finally` (as today), plus `afterEach(() => vi.restoreAllMocks())` at
   the suite level. That way a spy left by a failed test is gone before the
   next test starts. A timed-out body can still restore late, but it can no
   longer reach another test's keys. And a spy that a later test created
   after the restore is a new one, so the old body can't clear it.
4. **Name the degraded mode.** In the two backlog tests, `setup()` takes an
   optional logger. The tests pass
   `createLogger({ level: 'warn', destination: capture })` with a
   `LogCapture` (from `test/helpers/log-capture.ts`) and assert
   `expect(capture.events()).toEqual([])` right after `runDue`, **before**
   the CLAIM_DUE count. A command timeout then fails as `timer_poll_failed`,
   not as a wrong call count. This is an extra assertion; nothing is weakened.
5. **Assertions unchanged.** `toHaveLength(3)` / `toHaveLength(2)`, the
   `freed` sequence `[2, 2, 2, 0]`, and `live` / `lg` restored and kept as
   they are. No skips.
6. **No timeout increase.** After the fix, each backlog test makes about 12
   to 15 round trips (setup, 2 reads, 1 seed, 2 to 3 claims, 2 reads,
   flush), the same as the file's other tests, which passed in both loaded
   runs. If post-fix verification still shows a timeout in these tests, the
   engineer does **not** raise it. They return `BLOCKED` with the timings,
   so the timeout question goes to the user with numbers.

Rejected:
- Raising `testTimeout` alone hides the O(n) cost and leaves the cascade.
- `vi.waitFor` or retries on the count weaken the exact-count assertion.
- Changing `CLAIM_BATCH` or the loop: the product behaviour is correct.

## Files to modify
- `apps/sync-server/test/redis-timers.redis.test.ts`: local prefix per test,
  `setup()` returns `prefix` and takes an optional logger, a batched
  `seedExpired(prefix, ids)`, a batched extra seed in bounded-batches,
  `afterEach(vi.restoreAllMocks)`, and the no-warning assertion in the
  backlog tests.

## Contracts / data model / Docker
- Data model: none. Contracts: none. Docker impact: none.

## Docs impact: none
Test-only change. The root cause is recorded here.

## Risks / edge cases
- `@redis/client` 6 `multi().zAdd(key, members[])`: one command per key,
  replies `[n, n]`. The test seeds fresh keys, so check the counts
  (`129` / `64`) with an `expect` to catch a broken seed early.
- `vi.restoreAllMocks()` in `afterEach` also restores mocks the contract
  tests might create. The contract (`test/contracts/timers.ts`) creates
  none, and restoring is the right default anyway.
- Load beyond "two parallel suites" (as in my 3-process probe) can still
  slow any Redis test. Other files' failures under load (multi-*, #110,
  #103) are out of scope. Report them, don't fix them.

## Security-sensitive: no
Test-only change in one file. No auth, input handling, data, secrets or
dependencies.

## Implementer model: sonnet
Reason: one test file, no product/schema/contract/dependency change, no open
decision. It follows existing patterns (`LogCapture` with
`createLogger({ destination })` as in `test/logger.test.ts`; local prefix as
in `randomPrefix()` users). The load verification is mechanical.

## Test plan (mapped to acceptance criteria)
Use `SYNC_TEST_REDIS_URL='redis://:ci-only-redis-password@127.0.0.1:6391'`
(exact name) in `apps/sync-server`.
- **AC root cause + reproduction:** recorded above. Before the first commit,
  the engineer runs two full `npx vitest run` in parallel once on the
  unchanged file and notes the `redis-timers` result in `STATE.md`. A pass is
  fine (the failure is probabilistic; the reproduction above stands).
- **AC O(1) seeding:** by code review, `seedExpired` makes one `MULTI`
  round trip whatever the size.
- **AC no leak:** by code review, no file-level mutable `prefix` remains
  (`grep -n "let prefix" test/redis-timers.redis.test.ts` returns nothing
  outside the contract harness's `contractPrefix`), and there is an
  `afterEach` restore.
- **AC assertions unchanged:** the diff keeps `toHaveLength(calls)` with
  `[129, 3]` / `[64, 2]`, `[2, 2, 2, 0]`, and both `live` / `lg` equality
  checks.
- **AC passes under load:** `npx vitest run test/redis-timers.redis.test.ts`
  alone 3x; then **5 rounds of two full suites in parallel** (10 runs). In
  every run, `redis-timers.redis.test.ts` passes 11/11. Record the per-round
  result and the file's duration in `STATE.md`. Failures in other files are
  listed as out of scope, with the file name.
- **AC checks:** root `pnpm lint`, `pnpm typecheck`, `pnpm test` (with the
  Redis URL), `pnpm build`.

## Implementation chunks
1. `test(sync-server): isolate redis-timers tests with a per-test prefix`:
   `setup()` returns `prefix`, the contract uses `contractPrefix`,
   bounded-batches uses a local prefix, plus `afterEach(vi.restoreAllMocks)`.
2. `test(sync-server): seed redis-timers backlogs in one round trip`:
   batched `seedExpired(prefix, ids)` and the bounded-batches extras, with
   seed-count checks.
3. `test(sync-server): fail redis-timers backlog tests on a swallowed poll error`:
   optional logger in `setup()`, `LogCapture`, the no-warning assertion.
4. `docs(state): record load verification for #116`: STATE.md only, with
   the runs from the test plan.

(No docs chunk: `Docs impact: none`.)
