# Spec: #110 test(sync-server): more redis tests flaky under concurrent load (follow-up to #87)

Issue: https://github.com/MosheRW/sync-system/issues/110

## Problem
During the stress runs for #87 (PR #98, merged: full sync-server and reader
suites run in parallel against Redis 7.2.17), several Redis-backed tests failed
in a fully loaded run but passed when run alone. They look like load/timing
sensitivity, but none has been root-caused. Some may hide real bugs.
Original details: `docs/issues/87/STATE.md` (Open questions) on main.

### The six failures listed in the issue body
| # | Test (all in `apps/sync-server/test/`) | Status |
|---|---|---|
| 1 | `multi-cluster.redis.test.ts` AC6 | Moved to #112 (closed, PR #121 merged). Not in scope here. |
| 2 | `multi-delivery.redis.test.ts` C15 (involves the pubsub probe) | **In scope.** #86 / PR #94 is merged, so re-check on current main first. |
| 3 | `multi-timers.redis.test.ts` keep-alive test | **In scope.** |
| 4 | `redis-timers.redis.test.ts` backlog tests (backlog 129 and 64) | Moved to #116 (closed). Not in scope here. |
| 5 | `restart-timers.redis.test.ts` door-code pause test | **In scope.** |
| 6 | `multi-parking.redis.test.ts` | **In scope.** |

### Added by the owner's issue comment (found while planning #112)
In `multi-cluster.redis.test.ts`, outside #112's scope (evidence:
`docs/issues/112/architecture.md`, section "Not in the named list", and
`docs/issues/112/STATE.md` on main):
- **C14**: failed twice in plain runs (no load). No root cause yet.
- **AC18 create-if-absent**: failed under heavy parallel load.
- **AC18 take-back** (#103 / PR #106): failed under heavy parallel load.

These three are **in scope**. The issue body's out-of-scope line
"multi-cluster AC18 (tracked in #103)" predates that comment. #103 is
closed, and the owner's later comment moves these AC18 flakes here.

## Running the Redis tests
- Set the env var exactly `SYNC_TEST_REDIS_URL`. A wrong name silently skips
  the Redis test files.
- CI uses Redis 7.2.17 with a password (see `.github/workflows/ci.yml`).
  A local Redis without `requirepass` makes main-redis AC4 fail. That failure
  is environmental (see #112 STATE.md), not a flake.
- To reproduce, run the full sync-server and reader suites in parallel against
  the same Redis.

## Acceptance criteria
- [ ] Each in-scope failure (multi-delivery C15, multi-timers keep-alive,
      restart-timers door-code pause, multi-parking, multi-cluster C14,
      multi-cluster AC18 create-if-absent, multi-cluster AC18 take-back) is
      root-caused (load/timing vs real bug), with evidence recorded in the PR.
- [ ] Real bugs found are fixed.
- [ ] Timing-only failures pass reliably under concurrent load, shown by
      repeated runs with two suites in parallel (N and the commands recorded
      in the PR).
- [ ] No assertion is weakened, except for explicit, justified timeout
      increases.
- [ ] No tests are skipped (no `.skip`, `.todo` or `.only`).
- [ ] The approach from #80 / #87 is reused, including `CHILD_START_MS` in
      `apps/sync-server/test/helpers/child-env.ts` for spawned children (and
      the #112 `STALL_TOLERANT` pattern where it fits).
- [ ] `multi-delivery.redis.test.ts` C15 is re-checked on current main
      (post #86 / PR #94) before any change. If it no longer flakes, the PR
      records that, and C15 is left unchanged.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` all pass.

## Out of scope
- main-redis AC4 / multi-process (handled in #87).
- #80's tests.
- multi-cluster AC6 and the other #112 items (done in #112).
- redis-timers backlog 129/64 (done in #116).
- `docs/roadmap.md`.

## Open questions
- multi-cluster AC22 and AC25 also failed under load during #112's
  verification. #112 said "out of scope, #110", but neither the issue body nor
  its comments lists them. Should they be in scope here? (Suggested: include
  them as observed-only. Root-cause them if they reproduce, but they don't
  block the PR.)
