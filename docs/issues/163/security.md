# Security review (plan): #163 build(deps): bump ws to >=8.23.0 (GHSA-37g9-w4hg-h9qr)

Mode: plan. Reviewed: [architecture.md](architecture.md), [spec.md](spec.md),
`apps/sync-server/src/server.ts`, `src/ws/connection.ts`, `src/ws/send.ts`,
`pnpm-lock.yaml`, the root and workspace manifests, `.github/workflows/ci.yml`,
the GitHub advisories, and the published `ws` 8.22.1 / 8.23.0 / 8.23.1
tarballs (downloaded to a scratch directory and diffed, never executed).
Model: [#142](../142/security.md).

**Verdict: PASS** (critical 0, high 0, medium 0, low 3).

## Assets and trust boundaries

- **Sync server process (runtime).** `ws` parses every frame from every
  untrusted client on the internet. A memory-exhaustion bug here takes down
  all groups on the instance. The server ships as a Docker image built from
  the lockfile with `pnpm install --frozen-lockfile`.
- **Dev and CI machines.** `minimatch` runs only inside eslint and
  typescript-eslint (`pnpm lint`). `ws` in `packages/client` and
  `packages/react` is a devDependency (test clients talking to our own
  server). Neither ships to library consumers.
- **Supply chain.** npm registry → `pnpm-lock.yaml` integrity pins →
  frozen installs in CI and both Dockerfiles.

## Threats (STRIDE, brief)

| Threat | Who / how | Status |
|---|---|---|
| DoS: pong flood (GHSA-37g9-w4hg-h9qr, high) | Any client pings in a loop and stops reading; ws queues automatic pongs until OOM | Not reachable with our config (see verdict). Upgrade removes the vulnerable code path anyway |
| DoS: quadratic glob compile (GHSA-cf2h-pxjq-68xw, high) and 2 moderate minimatch advisories | Someone who controls glob patterns passed to eslint | Dev-only, patterns come from repo config. Fixed by 11.0.10 |
| Tampering: compromised new release | Maintainer account takeover publishing a backdoored ws 8.23.x / minimatch 11.0.10 / `@isaacs/nonrecursive-glob-match` 1.1.0 | Checked below: no sign of it |
| Tampering: lockfile drift | The refresh moves other packages or points a resolution at another registry | Covered by required controls 1-2 |
| DoS: behaviour change in ws 8.23.x breaks the server | Option plumbing or handshake parsing changed | Checked below; covered by tests (control 6) |

## Reachability verdict (independent check)

**I agree with the architect: PR #160's reading holds. GHSA-37g9-w4hg-h9qr is
not reachable in the sync server as configured.** PR #162's "probably
reachable" is the generic advisory reading and misses `autoPong: false`.

1. **The advisory is only about automatic pongs.** Its text: "flood the other
   peer with Ping frames while stopping reads, forcing it to buffer Pong frames
   that are automatically sent in response". Its stated workaround is
   "setting the `autoPong` option to `false`" or "rate-limiting combined with
   heartbeats". We do both.
2. **The 8.22.1 code confirms the only auto-pong path.**
   `lib/websocket.js:1270` (8.22.1): `if (websocket._autoPong)
   websocket.pong(data, !this._isServer, NOOP);` then `emit('ping')`. The
   8.22.1 → 8.23.0 diff to that function replaces exactly this line with a
   pending-pong counter (`maxPendingAutoPongs`, default 60, terminate when
   exceeded) plus a `readyState === OPEN` guard (commit `ace7248`,
   "[security] Limit automatically sent pending pongs").
3. **`_autoPong` is false on every server socket from the first frame.**
   `apps/sync-server/src/server.ts:238` sets `autoPong: false` in
   `wssOptions`. In 8.22.1 `WebSocketServer` spreads the caller's options over
   its defaults (`websocket-server.js:69-88`, default `autoPong: true` is
   overridden), `completeUpgrade` builds each socket with
   `new this.options.WebSocket(null, undefined, this.options)` (`:398`), and
   the server branch of the constructor sets `this._autoPong =
   options.autoPong` (`websocket.js:103`). There is one `WebSocketServer` in
   product code (`server.ts:243`); every other `ws` instance is a test client.
4. **The manual pong is bounded.** `Connection` attaches its `'ping'`
   listener in its constructor (`connection.ts:119`), created synchronously
   in the upgrade callback (`server.ts:364`), before any frame is read.
   `onPing` (`connection.ts:156`) first takes an inbound token (over the burst
   the socket closes with 4008), then `sendPong` (`send.ts`) drops the pong
   if `bufferedAmount + data.length > maxBufferedBytes`. A peer that pings and
   never reads gets at most `maxBufferedBytes` of queued pongs, and the
   heartbeat terminates a socket that never drains.

Precision note on architecture.md "Evidence 1": commit `ace7248` also moves
the `_autoPong` / `_closeTimeout` assignments out of the server branch into
shared constructor code. I checked that this keeps our options working:
`_closeTimeout` is still read from `options.closeTimeout` for server sockets
(8.23.x), so `CLOSE_TIMEOUT_MS` still applies, and `autoPong: false` still
leaves `_autoPong` unset (falsy). No security effect, and the conclusion
holds.

## Supply-chain checks (done now)

**ws 8.23.1**
- Integrity: the registry `dist.integrity` is
  `sha512-1rzWDSN0NOi3tpwgHsQExjWRoKUGtjCkJ2gZRaaRtzhYLboMytOI9pj9PU7yCgY37auqdd4OyLofZDbkeuZmPA==`.
  The tarball I downloaded hashes to the same value. It has npm registry
  signatures (not verified cryptographically here).
- Source: `gitHead` `321d47c` equals the upstream `8.23.1` tag commit. I did
  not compare the tarball files byte by byte with the tag (not done in this
  run).
- Publisher: `lpinca`, the same maintainer who published 8.22.1. No npm
  provenance attestation, same as every earlier ws release. Released
  2026-11-27; 8.23.0 on 2026-11-12.
- Dependencies: none (only the optional peers `bufferutil` and
  `utf-8-validate`, unchanged, neither installed). No install scripts.
- Code diff 8.22.1 → 8.23.1, limited to `lib/receiver.js`,
  `lib/websocket.js`, `lib/websocket-server.js`, `lib/buffer-util.js`,
  `lib/permessage-deflate.js`:
  - the auto-pong limit (the fix);
  - clearing `_mask` after unmasking and copying the close reason into an
    unpooled buffer, so neither pins a 64 KiB socket chunk (memory
    retention, good for us);
  - 8.23.1: `Sec-WebSocket-Version` compared as the strings `'13'`/`'8'`
    instead of `+header` (stricter; real clients send `13`); stricter
    `*_max_window_bits` parsing (deflate is off here); `isAnyArrayBuffer` in
    `toBuffer`; a 2-byte header read without `consume(2)`; client-only URL
    credential unescaping and redirect error handling.
  - No new network access, `eval`/`Function`, or `require` beyond Node
    built-ins (`querystring` is new, used for client URL credentials).

**minimatch 11.0.10 and `@isaacs/nonrecursive-glob-match` 1.1.0**
- `minimatch@11.0.10`: integrity
  `sha512-L3/cjhQ5E6lft0VCp/2mO3Ic74RnutKy3rz7iGwp/6w1hKcO262g2rbfacFyw6eBig5OdI0nu5PpuA0/WQs9Tw==`,
  published 2026-11-30 by GitHub Actions with an SLSA provenance attestation
  from `isaacs/minimatch`, `.github/workflows/release.yml`, ref
  `refs/tags/v11.0.10`. This is stronger provenance than 11.0.4 (manual
  publish by `isaacs`). Dependencies: `brace-expansion ^5.0.12` (unchanged)
  and `@isaacs/nonrecursive-glob-match ^1.1.0`. No install scripts.
- `@isaacs/nonrecursive-glob-match@1.1.0`: integrity
  `sha512-GPm/Dbvk5RLmhRnxXIa7nTpK0xtl4E0wj0MslsuNiJ1FIROU+2+9lgUC/dgF7Ey4QCWhfEsgxilMRMCdHPfDfw==`,
  published 2026-11-05 by `isaacs` (same as 1.0.3). No dependencies, no
  install scripts.
- Advisory ranges (GitHub advisory DB): GHSA-cf2h-pxjq-68xw fixed in 11.0.7;
  the two moderate ones, GHSA-c859-jr93-m5j4 (`escape()`) and
  GHSA-hqmv-qgp3-jx75 (pattern cache memory), are fixed in **11.0.8**. 11.0.10
  fixes all three. See L1.

## Raise ranges vs refresh only

I agree with the architect: **raise the declared ranges**. Unlike #142, `ws`
is a direct runtime dependency we own in all three manifests, so the range is
the right place for the floor. Anyone building the server from source, or a
future lockfile regeneration, can never get 8.22.x back. One `ws` version in
the tree (AC1) also follows from all three ranges excluding 8.22.1. Raising
the existing `minimatch` override is likewise correct (we already own it).

## Findings

| # | Severity | Location | Issue | Fix |
|---|---|---|---|---|
| L1 | Low | architecture.md "Files to modify" / root `package.json` `pnpm.overrides.minimatch` | The planned floor `^11.0.7` still allows 11.0.7, which is affected by the two moderate advisories (GHSA-c859-jr93-m5j4, GHSA-hqmv-qgp3-jx75, fixed in 11.0.8). The lockfile resolves 11.0.10, so nothing vulnerable is installed today. The plan's own reasoning ("its floor should be the fixed version") points to 11.0.8. Dev-only tooling. | Use `"minimatch": "^11.0.8"` instead of `^11.0.7`. Same lockfile result (11.0.10). Recommended, not blocking. |
| L2 | Low | `packages/client/README.md` "Node usage" (architecture.md "Risks", follow-up idea) | Node users of the client inject their own `ws`. With ws < 8.23.0 and the default `autoPong: true`, a malicious or compromised sync server could pong-flood a Node client into OOM. Our package doesn't ship `ws`, so this is the consumer's dependency, but our docs tell them to use it. | Follow-up issue (out of scope here): add "use ws 8.23.0 or later" to the Node usage section. |
| L3 | Low | Supply chain (ws 8.23.1) | ws has no npm provenance attestation (never had one), and 8.23.1 is 5 days old. I checked it: gitHead matches the upstream tag, publisher unchanged, integrity matches, no dependencies or install scripts, the diff is the advisory fix plus small hardening. Residual risk is low. | No change to this plan. Same optional follow-up as #142 L1: pnpm `minimumReleaseAge` with a security-fix exclusion. |

No critical, high or medium findings.

## Required controls (part of the plan)

1. **Lockfile diff is limited.** `git diff main -- pnpm-lock.yaml` changes
   only: the `overrides:` minimatch line; the three `ws` importer entries
   (specifier and `version: 8.23.1`); the `ws@8.23.1` package and snapshot
   entries (replacing 8.22.1); `minimatch` 11.0.4 → 11.0.10 (package,
   snapshot, the 4 consumer references); `@isaacs/nonrecursive-glob-match`
   1.0.3 → 1.1.0. No other package version moves (`brace-expansion` and
   `@types/ws@8.18.2` stay). No `.npmrc`, `pnpm-workspace.yaml` or
   `.pnpmfile.cjs` changes.
2. **Integrity pins.** The lockfile entries carry exactly the three `sha512`
   values listed under "Supply-chain checks", and none has a `tarball:` field
   or a non-default registry.
3. **`autoPong: false` stays.** `server.ts` `wssOptions` is not changed by
   this PR (`autoPong: false`, `closeTimeout`, `perMessageDeflate: false`,
   `maxPayload`). The server keeps answering pings through
   `Connection.onPing` / `sendPong` and does not start relying on ws's
   `maxPendingAutoPongs`. No change under `apps/sync-server/src/`.
4. **One version each.** `pnpm why -r ws` shows only 8.23.1;
   `pnpm why -r minimatch` shows only 11.0.10.
5. **Pinned tooling and clean audit.** Installs use pnpm 10.28.0
   (`packageManager`); `pnpm install --frozen-lockfile` succeeds;
   `pnpm audit --audit-level=high` and plain `pnpm audit` both exit 0 (an
   unrelated advisory published meanwhile goes to a follow-up issue, AC2).
6. **Flood and heartbeat tests pass unchanged.** `test/flood.int.test.ts`,
   `test/send.test.ts` and the heartbeat tests are not edited and pass on
   8.23.1 (they exercise the ping/pong path the upgrade touches).
7. **PR body records the reachability verdict** (AC4), consistent with this
   file.
8. **Changeset scope.** Only `.changeset/ws-pong-flood-fix.md`
   (`'@mosherw/sync-system-server': patch`); its text does not claim the
   server was exploitable.

## What I'll check in code mode

- Controls 1-8 against `gh pr diff 166` and the lockfile.
- Whether L1 was taken (`^11.0.8`); advisory only if not.
- gitleaks on the PR's commits; `pnpm audit` at high and default levels (in
  place of `npm audit`, since this is a pnpm repo); semgrep is not useful on
  manifest/lockfile-only changes, run it only if any `.ts` file changes.
- Every commit touches only the four manifests, `pnpm-lock.yaml`,
  `.changeset/`, and `docs/issues/163/*`.
