# Spec: #116 test: stabilize redis-timers backlog tests under concurrent load

Issue: https://github.com/MosheRW/sync-system/issues/116

## Problem
`apps/sync-server/test/redis-timers.redis.test.ts` has two tests that fail under concurrent load: "frees a backlog of 129 expired live members in one runDue (#47 AC2)" and the 64 variant. Split off from #110 (redis-timers backlog item only).

Evidence (origin/main 9ba4bbf, Redis 7.2.17, Windows): both pass solo and in solo full runs. With two full sync-server suites in parallel (3 rounds), 1 of 6 runs failed both.
- 129: `Test timed out in 5000ms` (vitest default; `vitest.config.ts` sets none). `seedExpired` does 2 sequential ZADD round trips per member (258 for 129), then runDue.
- 64: `expected CLAIM_DUE calls to have a length of 2 but got 1`. Likely cascade: the timed-out body keeps running, shares the file-level `let prefix` (reassigned by `setup()`), and its `vi.spyOn(link,'script')` / `mockRestore()` overlap the 64 test.

Hypothesis: test-side load/timing, not a product bug in `src/storage/redis/timers.ts` (pollLoop / CLAIM_DUE). To be confirmed with evidence by the architect.

## User story
As a maintainer, I want these Redis timer tests to pass reliably under parallel load, so that CI and local runs are not flaky and real regressions stay visible.

## Acceptance criteria
- [ ] Root cause recorded with evidence (load/timing vs real bug in the sweep / CLAIM_DUE batch loop), including a reproduction on origin/main before the fix.
- [ ] If a real product bug is found, it is fixed and the issue moves to the full path (flag it to the orchestrator).
- [ ] Seeding/setup does not scale round trips with backlog size (e.g. one batched write).
- [ ] A timed-out or slow test cannot leak into the next one (no shared mutable prefix / spy across tests).
- [ ] Assertions unchanged: exact CLAIM_DUE call counts (3 for 129, 2 for 64) and live/lg restored. No skips. Any timeout increase is explicit and justified.
- [ ] Passes reliably under load: repeated runs with two full sync-server suites in parallel against one Redis 7 (`SYNC_TEST_REDIS_URL` exactly; a wrong name silently skips).
- [ ] lint, typecheck, test, build pass.

## Out of scope
Other #110 items, #103 multi-cluster, #87.

## Open questions
- none
