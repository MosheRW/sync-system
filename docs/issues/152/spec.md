# Spec: #152 remaining default-timing Redis tests flaky at CPU saturation (follow-up to #110)

Issue: https://github.com/MosheRW/sync-system/issues/152 (#152)
Path: fast. Type: test. Stacked on #150 (PR #158, branch
`test/150-multi-delivery-load-flakes`); merge bottom-up (#158 first).

The issue body is the original scope. This spec adds one user-approved scope
item from #150's Gate (Q2 = B, 2026-12-01) and records evidence from #150's
runs. It does not edit the issue body.

## Problem
During #110's stress runs (two full suites in parallel, or the L2 shape; CPU at
100 %), several Redis tests on default or short timings failed. Most are
designed closes (1001, `StorageStartError`, `StorageUnavailableError`) from a
CPU stall past the default test cluster's windows (500 ms command timeout,
`FAST_TIMINGS` 1 s self-fence and leases, 150 ms heartbeat). Two are `expect`
failures that could be a real bug: AC18 fence (`group_lease_lost` log missing)
and multi-approvals AC24 (a group key left after `group.end`). Full table of
tests, errors and runs: the issue body; evidence in `docs/issues/110/STATE.md`
and `docs/issues/110/architecture.md` on `test/110-redis-load-flakes`, and the
QA review on PR #149.

### Scope addition (user decision at #150's Gate, Q2 = B, 2026-12-01)
In `apps/sync-server/test/multi-delivery.redis.test.ts`, two latency
assertions overshot under saturation with no close, fence, resync or storage
event (only a slow step, about 1 050 ms for one join):
- in-order moves `worst < 1000`: 1038 ms, 1365 ms
- 12.18 join `worst < 1000`: 1078 ms, 1215 ms

(4 of 30 executions in #150's diagnostic L2 stress; 15/15 in the engineer's and
QA's runs.) #152 must decide whether these 1 s latency checks should be
measured under concurrent load at all, or only in a quiet run. They back the
12.7 / 12.18 requirement, so any change to them (bound, placement, run
condition) is a user decision at Gate 2. No silent weakening. Sources:
`docs/issues/150/architecture.md` "Revision 1" and `docs/issues/150/STATE.md`.

### Observed in #150's runs (evidence only, not automatically in scope)
- multi-delivery C15 failed 2/15 in one saturated iteration: a Redis stall
  over 2 s on A, a designed close. Accepted by #150's classification bar.
- Other files that failed in #150's background runs (stall-episode markers):
  redis-privacy AC25; lease-lock "renews while held"; multi-sweep C12;
  multi-liveness AC1, AC2, AC3, AC4; multi-approvals Q-B3 and deny/cancel;
  multi-cluster AC18 create-if-absent; outage AC26 and Q-B5; door-budget (x2).
- multi-cluster AC22 failed once (`1001 ... while waiting for error`).
  Observed only, per #110's Gate 2 decision.

## Acceptance criteria
From the issue:
- [ ] AC1: Each listed test (door-budget C8 and DB4, outage Q-B5 and AC26,
  multi-sweep C13, multi-cluster AC18 fence, AC19 and AC24, multi-approvals
  AC24 at L221, multi-timers door-code pause) is re-checked on the base branch
  (main once #149 is merged; here #150's head, which includes #149) quiet and
  under load, before any change. Tests that no longer flake are recorded in the
  PR and left unchanged.
- [ ] AC2: Each remaining failure is root-caused (load/timing vs real bug), with
  evidence (logs, close codes, timings) recorded in the PR.
- [ ] AC3: The two `expect` failures (AC18 fence `group_lease_lost` missing;
  AC24 leftover keys) are explained with evidence: a real bug, or shown to be a
  test-side effect of the stall.
- [ ] AC4: Real bugs found are fixed.
- [ ] AC5: Timing-only failures pass reliably under concurrent load, shown by
  repeated runs with two suites in parallel (N and the commands recorded in the
  PR).
- [ ] AC6: No assertion is weakened, except for explicit, justified timeout
  increases.
- [ ] AC7: No tests are skipped (no `.skip`, `.todo` or `.only`).
- [ ] AC8: The shared `STALL_TOLERANT` helper from #110 is reused where it
  applies (no new local copy). Its doc comment lists the new users.
- [ ] AC9: `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` pass.

Added (Q2 = B):
- [ ] AC10: The plan presents, at Gate 2, options for the two multi-delivery
  latency assertions (in-order moves and 12.18 join `worst < 1000`), including
  leaving them unchanged, with the trade-off for the 12.7 / 12.18 requirement.
  The user's decision is recorded in `STATE.md`.
- [ ] AC11: The latency assertions change only as the user decided at Gate 2;
  with no decision, they stay as they are. The 1 s bound is not raised or
  removed without that decision (`git diff` shows it).
- [ ] AC12: Whatever is decided, the PR records the evidence used (overshoot
  values, run shape, and that no close/fence/resync event was in the dumps).

## Out of scope
- Product (non-test) code, unless the root cause is a real bug.
- Running Redis test files serially, changing the shared vitest config or
  `startCluster`'s defaults.
- Other multi-delivery tests (#150), including C15: accepted under #150's
  classification bar; record if it fails, don't change.
- The late timer after a timed-out claim: #151.
- `multi-process` (`server did not start`): #87's test.
- multi-cluster AC22 and AC25: observed only. Record if they fail; no change
  without a user decision.
- The files listed under "Observed in #150's runs", unless the user adds them
  at Gate 2.

## Notes
- Running Redis tests: set `SYNC_TEST_REDIS_URL` (exactly this name).
- Line numbers in the issue are on `test/110-redis-load-flakes` (`70e15f3`) and
  may have shifted.

## Open questions
- Q1 (issue): Should outage C4, multi-approvals AC20, redis-storage-contracts
  LiveGroups and redis-stored-values (seen failing only in #110's engineer
  runs) be added to this issue, or only recorded if they fail again?
- Q2 (issue): If a test only passes with windows beyond `STALL_TOLERANT`, or a
  short-window test (AC18 fence, outage) needs wider windows, is a per-test
  override acceptable, or should it go back to the user? (Default: ask at
  Gate 2.)
- Q3 (added): Should the other files that failed in #150's runs (redis-privacy
  AC25, lease-lock "renews while held", multi-sweep C12, multi-liveness
  AC1-AC4, multi-approvals Q-B3 and deny/cancel, multi-cluster AC18
  create-if-absent, outage AC26/Q-B5, door-budget) join #152's scope? (For
  Gate 2.)
- Q4 (added, AC10): Should the 1 s latency checks (in-order moves, 12.18 join)
  be measured under concurrent load at all, or only in a quiet run, or stay as
  they are? (User decision at Gate 2.)
