# Spec: #127 test(sync-server): heartbeat 'keeps a client that answers pings' flaky under load

Issue: https://github.com/MosheRW/sync-system/issues/127
Path: fast | Change type: test

## Problem
`apps/sync-server/test/heartbeat.test.ts` > "heartbeat on real sockets" >
"keeps a client that answers pings" failed once during #59 (PR #109) local
validation on a heavily loaded machine (full `pnpm test`, import time ~2200 s):

```
AssertionError: expected true to be false
 ❯ test/heartbeat.test.ts:139:29
    137|     const client = await ts.connectReady();
    138|     await sleep(250);
    139|     expect(client.isClosed).toBe(false);
```

It passes when run alone. The test uses a 40 ms heartbeat and a fixed 250 ms
wall-clock sleep, so when the event loop is starved the client's pong can miss
the heartbeat window and the server terminates a healthy client. This matches
the earlier load-flake fixes (#80, #87, #103, #112; docs under
`docs/issues/<N>/`). #110 covered redis tests only and does not cover this one.

## Acceptance criteria
- [ ] AC1: The test no longer depends on wall-clock timing that machine load
  can break (e.g. a shared bound or fake timers), while still proving that a
  client that answers pings is kept.
- [ ] AC2: The test passes repeatedly under concurrent load (e.g. full
  `pnpm test` with parallel workers).

## Out of scope
- Production heartbeat behaviour or defaults in `apps/sync-server/src`
  (test-only change, unless the architect finds a real product bug, which
  would be a separate issue).
- The other tests in `heartbeat.test.ts` ("terminates a peer that never
  answers pings", "is not fooled by unsolicited pongs ..."), unless they share
  a helper that the fix changes.
- Other flaky tests and the redis suites (#110, #112).
- `docs/roadmap.md`.

## Open questions
- Non-blocking: AC2 sets no run count. Suggestion: the architect picks a bar
  consistent with #112 (e.g. N repeated runs under load) in `architecture.md`.
