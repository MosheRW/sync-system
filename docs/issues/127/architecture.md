# Architecture: #127 heartbeat "keeps a client that answers pings" flaky under load

Path: fast (test-only change, no product bug). Spec: [spec.md](spec.md).
Branch: `test/127-heartbeat-pong-flake`. Approach reused from #80, #87, #103
and #112 ([#112 architecture](../112/architecture.md)): find the real-time
window the load breaks, then widen only that window to an explicit, justified
bound and replace fixed sleeps with event-based waits.

## Repo layout
- Layout: `monorepo` (pnpm workspaces `apps/*`, `packages/*`; no submodules).
- Affected package: `apps/sync-server`, tests only. The diff is limited to
  `apps/sync-server/test/heartbeat.test.ts`.
- Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` at the root.
- No helper change: `TestClient` already exposes its `ws` socket
  (`test/helpers/test-client.ts:52`, `readonly ws`), and `waitUntil` is in
  `test/helpers/wait.ts`.
- Open PRs #130, #140 and #143 were checked on 2026-12-01: none touches
  `heartbeat.test.ts` or `src/ws/heartbeat.ts`. The engineer checks again at
  PR time.
- Known, out of scope: `pnpm audit` fails on cross-spawn
  (GHSA-ghv9-86vm-4v8m), tracked in #142. Not caused or fixed here.

## Decisions
Decisions: none open (no ADR).

## Root cause
The test (`heartbeat.test.ts:135-140`) starts a server with
`heartbeatMs: 40`, connects a `ws` client, sleeps 250 ms and expects the
client to be open.

The heartbeat rule (`src/ws/heartbeat.ts`, `heartbeatTick`) is: at every
tick, if the ping from the previous tick is still unanswered, terminate.
So for the client to survive, every round trip must finish inside one
interval (40 ms):

1. the server's `setInterval` tick writes the ping (`Connection.ping`);
2. the client socket reads it, and `ws` auto-pongs (writes the pong);
3. the server socket reads the pong, `Connection.onPong` →
   `heartbeatPong` clears `awaitingPong`.

Client and server run in the **same process and event loop** (the Vitest
worker). Steps 2 and 3 are two separate I/O callbacks, so they need at least
two loop iterations. If the worker is descheduled, or blocked by GC or by
other work in the worker, for more than about 40 ms anywhere between step 1
and step 3, the next tick is overdue. libuv runs the timers phase before the
poll phase of the next iteration, so the overdue tick runs before the
pong is read, finds `awaitingPong` still set, and terminates a healthy
client (`no_pong`). The fixed `sleep(250)` spans about 6 ticks, so 6 chances
to hit such a stall. Under the reported load (full `pnpm test`, import time
about 2200 s), a 40 ms stall is routine. That is exactly
`expected true to be false` at line 139.

Not a product bug: production uses `HEARTBEAT_INTERVAL_MS = 30_000`
(`src/limits/constants.ts:13`), so the same rule tolerates a 30 s round
trip. Terminating after one missed interval is the specified behaviour (H2,
AC17) and is covered deterministically by the `heartbeatTick` unit tests in
the same file. The real-socket test exists to prove the **wiring**: a real
`ws` client's pong echoes the random payload, `Connection.onPong` accepts it,
and the socket is kept across ticks.

## Approach
Change only the test "keeps a client that answers pings":

1. **Widen the one real-time window**: `heartbeatMs: 1_000` (was 40), in a
   file-local constant with a comment:
   `const KEEP_HEARTBEAT_MS = 1_000;`
   This is the tolerance bound: the test now survives a stall of up to about
   1 s inside one ping/pong round trip. That is in the same range as the
   bounds accepted in #103/#112 (1 s to 2 s).
2. **Replace the fixed sleep with an event count**: count the pings the
   client receives, and wait until it has seen 3:
   ```ts
   let pings = 0;
   client.ws.on('ping', () => {
     pings += 1;
   });
   await waitUntil(() => pings >= 3 || client.isClosed, 10_000, 'three heartbeat pings');
   expect(client.isClosed).toBe(false);
   expect(pings).toBeGreaterThanOrEqual(3);
   expect(ts.server.stats().total).toBe(1);
   expect(ts.logs.events()).not.toContain('heartbeat_terminated');
   ```
   Why this proves "kept": `heartbeatTick` sends ping k+1 only if
   `awaitingPong` was cleared, i.e. only if pong k was accepted. Three pings
   seen by the client therefore prove at least two accepted pongs and two
   ticks that kept the socket. This is a stronger proof than the old one,
   which only showed the socket was open after 250 ms (it never checked that
   a ping was sent at all). The `|| client.isClosed` exit makes a
   termination fail fast on the `isClosed` assertion with a clear message,
   instead of waiting out the 10 s bound.
   - Pings sent before the listener is attached (during `connectReady`) are
     just not counted; that only lengthens the wait, it never makes the
     proof wrong.
3. **Per-test timeout `30_000`** on this test (the #80 rule: the test
   timeout must exceed the sum of its helper bounds: `hello.ok` wait 2 s +
   `waitUntil` 10 s + server start/close, which is over the block's 15 s
   under load). The `describe` block's `15_000` stays for the other two
   tests.

Bounds, explicitly:
| Bound | Value | Why |
|---|---|---|
| heartbeat interval | 1 000 ms | tolerated stall per round trip; same range as #103/#112 |
| pings required | 3 | proves 2 accepted pongs and 2 kept ticks; nominal duration about 3 s |
| `waitUntil` | 10 000 ms | over 3x the nominal 3 s; `setInterval` drifts under load |
| test timeout | 30 000 ms | over the sum of helper bounds (#80) |

No `expect` is removed or loosened: `isClosed === false` stays, and three
assertions are added.

Alternatives rejected:
- **Fake timers** (`vi.useFakeTimers`): the test uses real sockets; `ws`,
  `net` and the helpers' own `setTimeout` waits would be frozen or need
  hand-advancing while I/O flows. Brittle, and the tick logic is already
  covered with fake targets in the same file.
- **Inject a manual `Heartbeat` into `createSyncServer`**: a product-code
  test seam, out of scope per the spec.
- **Only raise `sleep(250)` or `heartbeatMs`**: still a wall-clock
  assertion with no proof that pings were answered.
- **Retry the test**: hides real terminations.

The other two real-socket tests ("terminates a peer that never answers
pings", "is not fooled by unsolicited pongs") stay unchanged: load only makes
their expected termination arrive later, and their `waitUntil(…, 2000)`
plus the 15 s block timeout already cover that (#80). They share no helper
with this change.

## Files to modify
- `apps/sync-server/test/heartbeat.test.ts`: the "keeps a client that answers
  pings" test as above (constant + comment, ping counter, `waitUntil`, added
  assertions, per-test timeout `30_000`).

Data model changes: none. Contracts: none. Docker impact: none.
Docs impact: none (test-only; no setup, config, API or protocol change).

## Risks / edge cases
- A single stall over about 1 s inside a round trip still terminates the
  client and fails the test. Accepted, documented bound (as in #103/#112).
- Run time: the test goes from about 0.3 s to about 3 s.
- Windows timer granularity (about 15.6 ms) is irrelevant at a 1 s interval.
- The inbound rate limiter charges pongs (H3); 1 pong per second is far below
  it.
- Other sessions share this machine, so background load varies; the
  verification records the CPU reading and the load used.

## Security-sensitive areas
Security-sensitive: no
Test-only change in one test file. No product code, endpoints, schema,
secrets or dependencies.

## Implementer model
Implementer model: sonnet
One test file, exact code and values given, follows the existing
`waitUntil` pattern in the same file (`heartbeat.test.ts:144`) and the #80
per-test-timeout rule; no open design decision.

## Test plan (mapped to acceptance criteria)
Run from `apps/sync-server`. No Redis needed (this file uses the memory
store).

**Before every load run (steps 3 and 4):**
- CPU must be below 35%:
  `powershell -NoProfile -Command "(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average"`.
  If it is 35 or more, wait and check again; do not start.
- No other pnpm/vitest run may be going (check the process list, e.g.
  `powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'vitest|pnpm' } | Select-Object ProcessId,CommandLine"`).
- Never two load runs at once: one iteration at a time, each finished before
  the next starts. Record the CPU reading for each iteration in the PR.

1. **AC1, no wall-clock dependence (review)**: the diff removes
   `sleep(250)` from this test, waits on a ping count, and keeps
   `expect(client.isClosed).toBe(false)`. No `.skip`/`.todo`/`.only`, no
   `expect` removed. `git diff --stat main...` shows only
   `heartbeat.test.ts` plus `docs/issues/127/`.
2. **AC1, stall evidence (scratch copy, never committed)**: in an
   uncommitted copy `test/zz127-scratch.test.ts`, add a synchronous
   busy-wait in a client `ping` listener on the first ping
   (`const end = performance.now() + D; while (performance.now() < end) {}`).
   `ws` writes the auto-pong before emitting `ping`, so the stall sits
   between the pong write and the server reading it. Expected:
   - old test (40 ms), D = 300: fails (`isClosed` true);
   - new test (1 000 ms), D = 300: passes;
   - new test, D = 1 200: fails (the documented bound).
   Record the actual results in the PR; delete the copy. If the old test
   does not fail at D = 300, record that, not blocking.
3. **AC2, quiet repeat**: 10 consecutive runs,
   `for i in $(seq 10); do npx vitest run test/heartbeat.test.ts || break; done`.
   All tests in the file pass 10/10.
4. **AC2, under concurrent load**: **N = 5 iterations** (the #112 bar).
   Each iteration runs, in parallel and started together, one full
   `npx vitest run` of `apps/sync-server` and 2 copies of
   `npx vitest run test/heartbeat.test.ts`. Wait for all three to finish
   before the next iteration (CPU check first). Pass bar: "keeps a client
   that answers pings" passes in **all 15 executions** (5 in the full runs
   plus 10 copies). Failures in other tests or files (known load flakes,
   Redis suites skipped without `SYNC_TEST_REDIS_URL`) are listed in the PR,
   not blocking.
5. **Full checks**: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`
   pass at the root. `pnpm audit` fails on the known cross-spawn advisory
   (#142): note it, out of scope.

QA repeats steps 1, 3 and 4 (the same procedure, with the same CPU and
one-run-at-a-time rules).

## Implementation chunks
1. `test(server): prove the heartbeat keeps a ping-answering client by ping count`
   (constant, ping counter, `waitUntil`, assertions, 30 s test timeout)

(No docs chunk: `Docs impact: none`.)
