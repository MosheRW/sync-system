# Architecture: #163 build(deps): bump ws to >=8.23.0 (GHSA-37g9-w4hg-h9qr)

Path: fast. Spec: [spec.md](spec.md). Model: [#142](../142/architecture.md) (PR #155).

This issue also covers **#164 AC (a)** (orchestrator decision): the lockfile
must resolve `minimatch` >= 11.0.7 (GHSA-cf2h-pxjq-68xw plus the 2 moderate
minimatch advisories). It gets its own chunk with `Refs: #164`; #164 stays
open for (b) and (c).

## Repo layout

`monorepo` (pnpm workspaces `apps/*`, `packages/*`; no submodules). Touched:
root `package.json` and `pnpm-lock.yaml`, the manifests of `apps/sync-server`,
`packages/client` and `packages/react`, and `.changeset/`. `apps/reader` is not
touched (it does not use `ws`). Checks: root `pnpm install --frozen-lockfile`,
`pnpm audit --audit-level=high`, `pnpm lint`, `pnpm typecheck`, `pnpm test`,
`pnpm build`.

## Decisions

Decisions: none open. No ADR (the next free number stays 0031).

## Reachability verdict (AC4)

**PR #160's reading holds: GHSA-37g9-w4hg-h9qr is not reachable in the sync
server as configured. PR #162's "likely reachable by any connected client" is
a generic reading of the advisory that did not account for `autoPong: false`.**
The upgrade is still worth doing (defence in depth; the audit gate fails on it).

Evidence:

1. **The vulnerable code path is the automatic pong only.** In ws 8.22.1
   (`lib/websocket.js`, `receiverOnPing`):
   `if (websocket._autoPong) websocket.pong(data, !this._isServer, NOOP);`
   then `websocket.emit('ping', data)`. The 8.23.0 fix
   (commit ace7248) changes only that branch: it counts pending automatic
   pongs and terminates the socket over `maxPendingAutoPongs` (default 60).
   The advisory's own workaround is "set the `autoPong` option to `false`" or
   "rate-limiting combined with heartbeats". The server does both.
2. **`autoPong` is off for every server socket.** `apps/sync-server/src/server.ts:238`
   passes `autoPong: false` to `new WebSocketServer(...)`. In ws 8.22.1,
   `WebSocketServer.completeUpgrade` builds each socket with
   `new this.options.WebSocket(null, undefined, this.options)`, and the server
   branch of the constructor sets `this._autoPong = options.autoPong`. So
   `_autoPong` is `false` from the first frame, before `Connection` exists,
   and ws itself never queues a pong.
3. **The manual pong is bounded.** `Connection` (`ws/connection.ts:119`, `:156`)
   answers pings itself: each ping first takes an inbound token
   (`takeInboundToken`; over the burst the socket closes with 4008), then
   `sendPong` (`ws/send.ts`) drops the pong when
   `bufferedAmount + data.length > maxBufferedBytes`. A peer that pings and
   never reads can therefore grow at most `MAX_BUFFERED_BYTES` per socket,
   and the heartbeat (`ws/heartbeat.ts`) terminates a socket whose outbound
   buffer does not drain.
4. **Tests cover it.** `apps/sync-server/test/flood.int.test.ts` ("closes a ping
   flood before/after the handshake with 4008", "still answers a ping within
   budget") and `test/send.test.ts` (`sendPong` drop rule).
5. The only other ws `WebSocket` instances in the repo are test clients
   (`packages/client`, `packages/react` dev dependencies,
   `apps/sync-server/test`), which talk to our own server.

Residual note: 8.23.0 also stops a received frame's mask (and a close reason)
from pinning the 64 KiB socket read buffer. That is a memory-retention
improvement, not part of the advisory; it comes with the upgrade.

## Findings (verified in a scratch copy, nothing committed)

Scratch copy of the root and workspace manifests plus the lockfile, pnpm
10.28.0 (the pinned `packageManager`):

- Baseline `pnpm audit --audit-level=high`: `2 moderate | 2 high`:
  `apps__sync-server>ws` (GHSA-37g9-w4hg-h9qr) and `.>eslint>minimatch`
  (GHSA-cf2h-pxjq-68xw, plus the 2 moderate minimatch ones).
- `ws` is declared `^8.18.0` in three manifests: `apps/sync-server`
  (dependency) and `packages/client`, `packages/react` (dev dependencies,
  test clients). All resolve to the one `ws@8.22.1`. Published: 8.22.2,
  8.23.0, 8.23.1 (latest, 2026-11-27; maintainer `lpinca`, no dependencies;
  8.23.0 → 8.23.1 is small bug fixes: header version parsing, redirect error
  handling, `isAnyArrayBuffer`).
- **ws step:** raising the three ranges to `^8.23.0` and running
  `pnpm install --lockfile-only` changes exactly the three importer entries
  (`specifier: ^8.23.0`, `version: 8.23.1`), the `ws@8.23.1` package entry
  (integrity matches `npm view ws@8.23.1 dist.integrity`) and its snapshot.
  Nothing else moves.
- **minimatch step:** raising the root override `"minimatch": "^11.0.1"` to
  `"^11.0.7"` and running `pnpm install --lockfile-only` changes the lockfile
  `overrides:` line, `minimatch` 11.0.4 → 11.0.10 (package entry, snapshot and
  4 consumer references) and its dependency `@isaacs/nonrecursive-glob-match`
  1.0.3 → 1.1.0 (required by minimatch 11.0.10's `^1.1.0`; same maintainer
  `isaacs`, no dependencies). Nothing else moves.
- After both steps: `pnpm audit --audit-level=high` → `No known
  vulnerabilities found`, exit 0; plain `pnpm audit` is also clean (the 2
  moderate were minimatch).

## Approach

Two lockfile refreshes, each driven by raising the declared floor, plus a
changeset:

```
# chunk 1: "ws": "^8.18.0" → "^8.23.0" in the three manifests, then
pnpm install --lockfile-only
# chunk 2: root pnpm.overrides.minimatch "^11.0.1" → "^11.0.7", then
pnpm install --lockfile-only
pnpm install --frozen-lockfile
```

Why raise the declared ranges instead of a refresh only (as in #142):

| | Raise ranges + refresh (recommended) | Refresh only (`pnpm update -r ws minimatch --lockfile-only`) |
|---|---|---|
| ws | `^8.23.0` in all three manifests states the safe floor. The server ships as a Docker image built from the lockfile, but anyone building from source or re-resolving can never get a vulnerable 8.22.x again | the manifests still allow 8.18-8.22; only the lockfile protects |
| One ws version (AC1) | guaranteed: all three ranges exclude 8.22.1 | depends on the update hitting all importers |
| minimatch | the override is ours already (commit 56c71a6 added it for an earlier minimatch advisory); its floor should be the fixed version | override keeps allowing 11.0.0-11.0.6 |
| Diff | 4 manifests + lockfile | lockfile only (`pnpm update` on direct deps rewrites the specifiers anyway) |

Raising the server range alone is rejected: the client and react test
clients would keep `^8.18.0`, pnpm reuses their locked 8.22.1, and the tree
would hold two `ws` versions (fails AC1). A new `pnpm.overrides.ws` is
rejected: every consumer is a direct dependency we control, so the range
itself is the right place.

Changeset: `'@mosherw/sync-system-server': patch`, describing the ws security
fix; the release in #129 consumes it. Because the four packages form a fixed
group, this patch also versions protocol, client and react together, as every
other pending changeset does. No changeset for client/react (only their dev
dependencies change, which consumers don't install) or for minimatch
(dev-only lint tooling).

## Files to modify

- `apps/sync-server/package.json`: `ws` `^8.18.0` → `^8.23.0` (dependency).
- `packages/client/package.json`: `ws` `^8.18.0` → `^8.23.0` (devDependency).
- `packages/react/package.json`: `ws` `^8.18.0` → `^8.23.0` (devDependency).
- `package.json` (root): `pnpm.overrides.minimatch` `^11.0.1` → `^11.0.7`.
- `pnpm-lock.yaml`: ws 8.22.1 → 8.23.1; minimatch 11.0.4 → 11.0.10;
  `@isaacs/nonrecursive-glob-match` 1.0.3 → 1.1.0; specifier/override lines.
- `.changeset/ws-pong-flood-fix.md` (new): server patch.
- `docs/issues/163/STATE.md`: phase updates.

## Contracts / data model

None. No endpoint, message, schema or config change.

Docker impact: none (both Dockerfiles copy the lockfile and run
`pnpm install --frozen-lockfile`; the next server image picks up ws 8.23.1).

Docs impact: none beyond the changeset (it is the source of the server
CHANGELOG entry). No doc names a ws or minimatch version. `RELEASING.md`
step 2's `pnpm audit --audit-level=high` simply passes again.

## Risks / edge cases

- ws 8.23.x behaviour changes: the auto-pong limit (inactive here, autoPong
  is off), mask/close-reason buffer copies, strict string comparison of
  `Sec-WebSocket-Version` (header values are strings, same result), URL
  credential unescaping and redirect errors (client side only). The server's
  `closeTimeout` option (`server.ts`, undeclared in `@types/ws`) is still read
  from options in 8.23.x. `flood.int.test.ts`, the heartbeat tests and the
  client/react integration tests cover the affected paths.
- minimatch 11.0.10 is used only by eslint and typescript-eslint (dev-only);
  `pnpm lint` covers it.
- An advisory published between plan and implementation could make the audit
  fail; record it in a follow-up issue instead of fixing it here.
- Line endings: pnpm writes LF; commit the lockfile as written.
- Follow-up idea, not in scope: `packages/client/README.md` "Node usage"
  tells Node users to inject `ws`; it could add "use ws 8.23.0 or later"
  (a malicious server could otherwise flood pings at a Node client).

## Security

Security-sensitive: yes
- Dependency changes: runtime `ws` of `apps/sync-server` (and dev-only test
  clients) in three manifests and `pnpm-lock.yaml`; dev-only `minimatch` via
  the root override, with its new transitive `@isaacs/nonrecursive-glob-match`
  1.1.0. Fixes high GHSA-37g9-w4hg-h9qr (not reachable here, see the verdict)
  and high GHSA-cf2h-pxjq-68xw plus 2 moderate. No endpoint, schema, secret
  or ping/pong logic is touched (ping/pong changes are out of scope).

## Implementer model

Implementer model: opus
Reason: dependency changes make the plan security-sensitive (never Sonnet);
the work itself is mechanical and fully specified above.

## Test plan

| Check | AC |
|---|---|
| `pnpm why -r ws` lists only 8.23.1; `pnpm why -r minimatch` lists only 11.0.10 | AC1, #164 (a) |
| `git diff main -- pnpm-lock.yaml` moves only ws, minimatch, `@isaacs/nonrecursive-glob-match` and the specifier/override lines | AC1 |
| `pnpm install --frozen-lockfile` succeeds | AC3 |
| `pnpm audit --audit-level=high` exits 0 and lists neither GHSA-37g9-w4hg-h9qr nor GHSA-cf2h-pxjq-68xw | AC2, #164 (a) |
| `pnpm lint`, `pnpm typecheck` pass | AC3 |
| `pnpm test` passes (Redis suites skip without `SYNC_TEST_REDIS_URL`; CI runs them); `flood.int.test.ts` and `heartbeat.test.ts` in particular | AC3 |
| `pnpm build` passes | AC3 |
| The PR body records the reachability verdict above | AC4 |

## Implementation chunks

1. `build(deps): bump ws to 8.23.1 for GHSA-37g9-w4hg-h9qr`
   (three `package.json` ranges + `pnpm-lock.yaml`; `Refs: #163`)
2. `build(deps): bump minimatch to 11.0.10 for GHSA-cf2h-pxjq-68xw`
   (root `package.json` override + `pnpm-lock.yaml`; `Refs: #163`, `Refs: #164`)
3. `chore(release): add a patch changeset for #163`
   (`.changeset/ws-pong-flood-fix.md`; `Refs: #163`)

No separate docs chunk (`Docs impact: none` beyond the changeset).
