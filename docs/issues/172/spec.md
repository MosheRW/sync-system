# Spec: #172 fix: stalled-redis outage test times out and blocks 1.1.0 release

Issue: https://github.com/MosheRW/sync-system/issues/172

## Problem
`apps/sync-server/test/outage.redis.test.ts`, case "a stalled Redis (no answers) counts as unreachable: 503 until a probe answers (C4)", fails 5/5 on `main` (78e8631) with `Error: timed out waiting for condition` at the `waitUntil(... state === 'connected', 10_000)` after `proxy.restore()` (around line 173). It passes at tag v1.0.0.

`git bisect` (v1.0.0..main) points to 45b355b "test(server): run door budget and outage redis tests on the production command timeout" (Refs #152, via PR #158/#160). That commit changed only test settings in the suite's `parseRedisSettings`: `REDIS_COMMAND_TIMEOUT_MS` '300' -> `String(STALL_TOLERANT.commandTimeoutMs)` (2000) and `REDIS_CONNECT_TIMEOUT_SECONDS` '1' -> '10'.

Verified: with only `REDIS_CONNECT_TIMEOUT_SECONDS` back at '1' the test passes; with only the command timeout back at '300' it still fails. Cause: the 10 s connect timeout. After a stall, reconnect can take up to the connect timeout, which equals the test's own 10 s wait. Product code is not at fault.

Impact: the release runbook's build container (RELEASING.md step 2) runs `pnpm test` with CI=true and fails, so 1.1.0 cannot be released. Tag v1.1.0 was pushed on 78e8631 but nothing was published; re-creating that tag after the merge is handled by the orchestrator and is not part of this issue's code work.

## User stories
As a maintainer, I want the outage Redis suite to pass deterministically, so that the release build container can run `pnpm test` and 1.1.0 can ship.

## Acceptance criteria
- [ ] The stalled-Redis case (C4) passes reliably against a real Redis: several consecutive runs (at least 5) all green.
- [ ] The other cases in `outage.redis.test.ts` keep the #152 intent (production-like command timeout; no return to load-flaky short command timeouts unless explicitly justified in the commit/PR).
- [ ] The connect-timeout / wait-budget relationship is explicit: the test's wait for `connected` after `proxy.restore()` exceeds the worst-case reconnect time with margin (or the connect timeout is lowered), with a short code comment saying why.
- [ ] Full `pnpm test` with CI=true is green.
- [ ] No product code change (only files under `apps/sync-server/test/`, plus docs for this issue).

## Out of scope
- Any product/runtime change to Redis reconnect or timeout behaviour.
- Deleting/re-creating tag v1.1.0 and publishing the release (orchestrator).
- Reworking the #152 timeout strategy beyond what this failure requires.

## Open questions
- None blocking. Implementer chooses between lowering the connect timeout for this suite and raising the test's wait budget; either is acceptable if it meets the criteria.
