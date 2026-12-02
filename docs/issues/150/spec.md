# Spec: #150 test(sync-server): remaining multi-delivery redis tests flaky under concurrent load (follow-up to #110)

Issue: https://github.com/MosheRW/sync-system/issues/150
Path: fast. Change type: test.

Follow-up from #110 (approved by the user at #110's Gate 2, question 2). The
scope addition in the issue comment (lagging link and Q-B10, approved by the
user after #110's Gate 3) is folded in below.

**Dependency:** #149 (PR for #110) is merged into main as `a53eba8`. It adds
the shared `STALL_TOLERANT` timings in `apps/sync-server/test/helpers/cluster.ts`
and raises the harness Redis connect deadline from 2 s to 10 s.

## Problem

During #110 (PR #149, see `docs/issues/110/architecture.md`, section "Not in
scope (observed, not changed)", and `docs/issues/110/STATE.md`, "Verification"
and "Verification, Revision 1"), these tests in
`apps/sync-server/test/multi-delivery.redis.test.ts` failed under concurrent
load (two copies of the Redis files in the foreground plus a full background
run, CPU 100 %):

- P2-4
- burst
- lock/removal
- roster/vice
- multi-delivery's own C14
- 12.18 join
- in-order moves
- **lagging link** (scope addition): `a lagging link resyncs: the instance's
  group sessions close with 1001`. Error: `expect` failure,
  `expected undefined to be defined` on
  `b.ts.logs.find('pubsub_barrier_timeout')` (engineer Revision 1
  classification bar, iteration 5, fg-b; also listed, error not recorded, in
  the engineer's first stress runs).
- **Q-B10** (scope addition): `a task waits for earlier effects published to
  its instance (Gate 2 Q-B10)`. Error: `socket closed (1001 ...) while waiting
  for group.joined` (engineer Revision 1 classification bar, iteration 5, bg;
  also listed, error not recorded, in the first stress runs).

Neither scope-addition failure reproduced in QA's runs on PR #149. Line
numbers in the issue comment (L369/L380, L324) refer to
`test/110-redis-load-flakes` at `70e15f3`; they may differ on main.

Observed symptoms of the original list: close code 1001, `StorageStartError`,
and `Redis connection failed (REDIS_URL)`. #110 traced these to the default
test cluster (`startCluster()` in `apps/sync-server/test/helpers/cluster.ts`):

- 500 ms Redis command timeout (production: 2 000 ms)
- `FAST_TIMINGS`: self-fence 1 s, lease and lease wait 1 s, heartbeat 150 ms
- 2 s Redis connect deadline (production: 10 s; #149 raised the harness value
  to 10 s)

Under load a short stall goes over these windows: commands time out, the
instance self-fences, or a lease wait times out, and the test fails even though
the product code behaves correctly.

The lagging-link failure is different: it is an `expect` failure on a log
event, not a designed close. Root-causing it must rule out a real bug (the
barrier timeout not being logged, or a different resync path being taken under
a stall) before any timing change.

Suggested approach (from the issue): move the affected tests to the shared
`STALL_TOLERANT` timings, keeping per-test overrides a test needs on purpose.
Re-check each test on main first, since the raised connect deadline may
already fix the `Redis connection failed` cases.

## Acceptance criteria

- [ ] AC1. Each listed test (P2-4, burst, lock/removal, roster/vice,
  multi-delivery C14, 12.18 join, in-order moves, lagging link, Q-B10) is
  re-checked on main (after #149, `a53eba8` or later) before any change.
  Tests that no longer flake are recorded in the PR and left unchanged.
- [ ] AC2. Each remaining failure is root-caused (load/timing vs real bug),
  with evidence (logs, close codes, timings) recorded in the PR.
- [ ] AC3. For the lagging-link test specifically, the PR records evidence that
  rules out (or confirms and fixes) a real bug: the barrier timeout not being
  logged, or a different resync path being taken under a stall, before any
  timing change is made to it.
- [ ] AC4. Real bugs found are fixed.
- [ ] AC5. Timing-only failures pass reliably under concurrent load, shown by
  repeated runs with two suites in parallel (N and the commands recorded in the
  PR).
- [ ] AC6. No assertion is weakened, except for explicit, justified timeout
  increases.
- [ ] AC7. No tests are skipped (no `.skip`, `.todo` or `.only`).
- [ ] AC8. The shared `STALL_TOLERANT` helper from #110 is reused (no new local
  copy of the timings). Its doc comment lists the new users.
- [ ] AC9. `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` all pass.

## Out of scope

- Product (non-test) code, unless the root cause turns out to be a real bug.
- Running Redis test files serially or changing the shared vitest config.
- `multi-process` (`server did not start`): #87's test.
- multi-cluster AC18 fence: uses short windows on purpose.
- The remaining non-multi-delivery tests from #110's runs: tracked in #152.

## Also tracked here (observed only, from #110)

- **multi-cluster AC22 and AC25**: by user decision in #110, observed only and
  non-blocking. They did not fail in any #110 run (L1, L2, L3, 9 executions
  each). #112 saw AC22 fail with `Redis connection failed (REDIS_URL)` in
  `startCluster`, which is the connect deadline #149 raised, so it may go away
  as a side effect. AC25 uses short windows on purpose. If either one fails
  during this work, record it in the PR. Do not change them without a user
  decision.

## Notes

- Running Redis tests: set the env var `SYNC_TEST_REDIS_URL` (exactly this
  name).
- Side finding from #110 (C14): `proxy.stallConnection(1)` picks B's
  subscriber by accept order. If B's command connection was replaced earlier (a
  command timeout replaces it), index 1 can be the wrong connection. Keep this
  in mind for multi-delivery's own C14.
- Evidence for the scope addition: `docs/issues/110/STATE.md` ("Verification"
  and "Verification, Revision 1") and the QA review comment on PR #149.

## Open questions

- Q1. If a test only passes with windows beyond `STALL_TOLERANT`, is a per-test
  override acceptable, or should it go back to the user? (Default: ask at
  Gate 2.)
