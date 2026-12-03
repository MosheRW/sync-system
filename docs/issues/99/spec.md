# Spec: #99 share the per-app wrong-door budget and tokens.check limit across instances

Issue: https://github.com/MosheRW/sync-system/issues/99 (follow-up to #41, security advisories S4 and S5 in `docs/issues/41/security.md`)

Path: fast. Type: fix. Security-sensitive: yes (rate limiting bounds code guessing).

## Problem
#41 made the per-app join budget (600/min) global through Redis. Two counters still count per instance:
- Per-app wrong-door budget (60/min, #10 R1b): the real cap is min(60 x N, 600) for N instances, because each door attempt also spends the global join budget (S4).
- `tokens.check` limit: per instance. A load bound only, since tokens are signed (S5).

Per-group rotation and pause are already global.

## Reference on Redis-error behaviour
The issue says "ADR 0024", but ADR 0024 is "Reading secrets from files" and is unrelated. The correct precedents are:
- ADR 0014 (`docs/decisions/0014-behaviour-while-redis-is-unreachable.md`): the server stays up, never falls back to memory, and returns a retryable error.
- ADR 0025 (`docs/decisions/0025-join-budget-while-redis-is-unreachable.md`): the join budget fails closed with 1001 when Redis is unreachable.
New global counters follow ADR 0025.

## Acceptance criteria
- [ ] With Redis, the per-app wrong-door budget is global across instances, with the same budget (60/min) and window. A two-instance test proves that attempts on instance A and B draw from one budget.
- [ ] `tokens.check` is either made global in Redis (same budget and window) or documented as per instance, with the reason (load bound only; tokens are signed). The architect decides.
- [ ] Every new Redis key has a TTL (no unbounded growth); a test asserts it.
- [ ] On a Redis error, the new counters fail closed with 1001, consistent with ADR 0025 (and ADR 0014); a test covers it.
- [ ] Memory mode (no Redis) behaves exactly as before; existing tests pass unchanged.
- [ ] The operator guide states which limits are global and which are per instance.

## Out of scope
- Changing budget values or windows.
- Per-group rotation and pause (already global).
- Any new limits.

## Open questions
- Should `tokens.check` go global or stay per instance and be documented? Left to the architect, based on the cost of an extra Redis round trip on that path.
