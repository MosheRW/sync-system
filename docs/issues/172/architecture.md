# Architecture: #172 stalled-redis outage test times out

Security-sensitive: no
Implementer model: sonnet
Reason: one test file, test-only constants and a comment, follows the existing `waitUntil` pattern in the same file; no schema, API, dependency or open ADR.

Repo layout: monorepo (pnpm workspace, no submodules, no compose change needed). Affected package: `apps/sync-server` (checks: `pnpm --filter` sync-server `test`, `lint`, `typecheck`; root `pnpm test` with CI=true). Decisions: none open.

## Cause (confirmed in code)
`src/storage/redis/connect.ts` sets node-redis `connectTimeout: settings.connectTimeoutMs` with `reconnectStrategy` back-off. Under `proxy.stall()` the proxy accepts the TCP connection but never answers, so a reconnect attempt started during the stall can only end at the connect timeout. After `proxy.restore()` the in-flight attempt may still run up to `connectTimeoutMs` (10 s since 45b355b), which equals the test's 10_000 ms wait, so it races and fails. Product code is correct.

## Approach
Keep #152's intent (production command timeout `STALL_TOLERANT.commandTimeoutMs`, connect timeout '10'). Make the wait budget derive from the connect timeout and exceed it with margin, only in the C4 case:
- In `outage.redis.test.ts` add a module constant `CONNECT_TIMEOUT_SECONDS = 10` used for `REDIS_CONNECT_TIMEOUT_SECONDS` (as `String(...)`), and `STALLED_RECONNECT_WAIT_MS = CONNECT_TIMEOUT_SECONDS * 1000 + 5_000` (worst case: one connect attempt in flight at restore, plus back-off delay from `reconnectDelay` and the probe), with a comment explaining this.
- C4: `waitUntil(..., STALLED_RECONNECT_WAIT_MS)` and raise the case timeout from 20_000 to 30_000 (stall close + 15 s wait + checks).
- Other cases keep their 10_000 waits: they use `proxy.cut()` (connection refused/reset), which fails fast and never waits for the connect timeout.

Rejected: lowering the suite connect timeout back to '1' (works, but a 1 s connect deadline is load-flaky on a busy host, the thing #152 removed, and it hides the relationship). Raising only the wait without a named relationship (magic number returns).

## Files
- Modify `apps/sync-server/test/outage.redis.test.ts`: constants, comment, C4 wait and timeout.
No product code, no new files besides this doc.

## Contracts / data / Docker
None. Docker impact: none. Docs impact: none.

## Risks
- Worst-case reconnect could exceed the margin on an extremely loaded host: the 5 s margin covers back-off (`reconnectDelay`, check its cap while implementing; widen the margin if the cap is above 2 s).
- C4 may now take up to ~15 s on failure paths only; typical run is unchanged.

## Test plan (maps to all acceptance criteria)
- Requires a real Redis: `SYNC_TEST_REDIS_URL=redis://... CI=true`.
- Repeat C4 at least 5 times consecutively, e.g. `for i in 1 2 3 4 5 6; do pnpm --filter <sync-server pkg> exec vitest run test/outage.redis.test.ts -t "C4" || break; done` (adapt the filter to the package name).
- Run the whole `outage.redis.test.ts` once, then full `pnpm test` with CI=true, plus lint and typecheck.
- Optionally confirm it fails before the change (5/5 on main) to prove the fix.

## Implementation chunks
1. `fix(test): wait out the connect timeout after a stalled redis restore` (Refs #172; commit body notes #152 intent kept and why the wait derives from the connect timeout)
No docs chunk (Docs impact: none).
