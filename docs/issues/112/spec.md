# Spec: #112 test: make multi-cluster redis tests stable under load

Issue: https://github.com/MosheRW/sync-system/issues/112

## Problem
Follow-up to #103 / PR #106. #106 fixed the AC18 take-back flake with a file-local `STALL_TOLERANT` timings constant in `apps/sync-server/test/multi-cluster.redis.test.ts`. Under load, a Redis reply later than the 500 ms command timeout marks storage unreachable and the server closes sockets with 1001 (ADR 0014, correct behaviour). The file's other tests still use `FAST_TIMINGS` (500 ms command timeout, 1 s self-fence/lease) and have the same exposure:
- AC19 "a timer fires once with three instances, and again elsewhere if its claimer stalls" and C11 "an instance paused past its self-fence takes no lease and writes nothing as its old ID" each failed once in a plain `pnpm test`.
- Under parallel load AC6, AC16, the AC18 last-slot test and AC24 failed with `Redis connection failed (REDIS_URL)`, `unexpected response 503`, and `expected group.ended, got leader.offline` (around L429).

Takes over the `multi-cluster.redis.test.ts` items from #110 (redis tests flaky under concurrent load, which lists AC6). Other files stay in #110.

Related flake issues: #110 (partial), #80, #87/PR #98, #101/#104, #102/#105, #103/#106.

## Acceptance criteria
- [ ] Each named test (AC6, AC16, AC18 last-slot, AC19, AC24, C11) is reproduced under induced stall or load (e.g. a synchronous busy-wait stall), or is documented as not reproducible with the method used.
- [ ] Each of those tests passes N consecutive runs (N and the command recorded in the PR) with no induced load, and passes N consecutive runs under parallel CPU load.
- [ ] Per test, the PR documents why it uses `STALL_TOLERANT`, `FAST_TIMINGS`, or another fix. AC19's claimer stall and C11 deliberately depend on short fence/lease windows, so they are decided individually and are not blindly switched.
- [ ] No assertion is weakened, removed or loosened, and no test is skipped, `.todo`'d or `.only`'d.
- [ ] Production code is untouched. The diff is confined to test files.
- [ ] Shared `FAST_TIMINGS` and `apps/sync-server/test/helpers/cluster.ts` are unchanged unless open PRs were checked first. At spec time no open PR (#97, #105, #107, #109, #111) touches them, and #76 is merged. Recheck at PR time.
- [ ] The full `pnpm test` for the package passes.

## Out of scope
- Production code, ADR 0014 behaviour, and the Redis command timeout in production.
- Flakes in other test files (stay in #110).
- `redis-timers.redis.test.ts` and `src/storage/redis/timers.ts` (owned by another session).
- Changing the defaults of `FAST_TIMINGS`.

## Open questions
none
