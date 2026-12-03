# @mosherw/sync-system-server

## 1.1.0

### Minor Changes

- 3a6d64f: **Secrets from files (#58):** `TOKEN_SECRET_FILE`, `TOKEN_SECRET_PREVIOUS_FILE`
  and `REDIS_URL_FILE` read the value from a file once at startup (Docker or
  Kubernetes secrets), as an alternative to `TOKEN_SECRET`,
  `TOKEN_SECRET_PREVIOUS` and `REDIS_URL`. Setting both `X` and `X_FILE` is a
  `Config error`; one trailing newline is removed; files over 4 KiB are
  refused. The content is never printed, and the path only for an entry that
  exists. Token secrets are also kept out of logs and string conversions in
  more places. Unset, nothing changes.

### Patch Changes

- 498795b: The per-app create budget (Redis key `lb:<ns>`) now ends 1 ms after the app's latest group instead of when it would be full again, so it never outlives the app's groups; with a burst above the sustained rate times the group's life, the full burst is back once every group of the app has ended. Expired live groups are freed from Redis in batches of 64, so a large backlog after an outage no longer blocks Redis in one script call.
- 2fb8526: A stalled Redis pub/sub link now costs one resync, even with `REDIS_COMMAND_TIMEOUT_MS` above the 5 s heartbeat: only one link probe is in flight at a time, and a late probe failure of a link that was already replaced is ignored. Before, such late results could replace the new, healthy link and close every session on the instance with 1001 again.
- ad7ba90: A timer whose Redis claim reply was lost (a stall longer than `REDIS_COMMAND_TIMEOUT_MS`) now fires about one poll after the link is back, instead of up to 30 s late.
- f510eba: Several instances on Redis now share the per-app wrong-door budget (60 wrong door codes per app per minute for method A joins): it is counted once in Redis instead of once per instance, so the door-code guessing budget no longer multiplies by the number of instances. Correct door codes are still not charged. A door attempt whose budget step cannot reach Redis closes with `1001` like other storage failures. The per-app `tokens.check` budget stays per instance, as documented in the operator guide. One instance without Redis is unchanged.
- bd48f84: Several instances on Redis now share the per-app join-attempt budget (600 attempts per app per minute for `group.joinByCode` and `group.joinByQr`): it is counted once in Redis instead of once per instance, so the code-guessing budget no longer multiplies by the number of instances. A join attempt whose budget step cannot reach Redis closes with `1001` like other storage failures. One instance without Redis is unchanged.
- cf1e033: **A just-started instance can take over a group (#42):** when a grace period
  ends, a member attached to an instance that started in the last few seconds
  (before its peers' next heartbeat) is now a successor; before, the group could
  stay paused until the leader came back or the frozen bound ended it, most
  often during a rolling deploy. A take-back now also tells the current leader
  on such an instance that it lost the lead. A cache miss is confirmed with one
  Redis read per grace end or take-back.
- 3683efd: A timer handler that throws no longer stops the other timers claimed in the same poll: it is logged (`timer_fire_failed`, error name and frames only) and runs again after its lease. A stored timer with a negative `at` is now dropped as invalid instead of firing once after the lease.
- 6ae7f33: The server now depends on `ws` 8.23.0 or later, which fixes a memory exhaustion from queued pongs when a peer floods pings (GHSA-37g9-w4hg-h9qr). The server does not answer pings automatically (`autoPong` is off), so this is a hardening update. The client README now tells Node users who inject `ws` to use 8.23.0 or later.
- @mosherw/sync-system-protocol@1.1.0

## 1.0.0

### Major Changes

- 7c5cb60: First public release, 1.0.0. The protocol, client and React packages and the
  sync server share this one version. The wire protocol is version 1 with a
  minimum client protocol version of 1 (`PROTOCOL_VERSION = 1`,
  `MIN_CLIENT_PROTOCOL_VERSION = 1`); nothing was released before, so there is
  no protocol bump. The packages are published under the `@mosherw` npm scope
  (`@mosherw/sync-system-protocol`, `@mosherw/sync-system-client`,
  `@mosherw/sync-system-react`), licensed GPL-3.0-only, and the server ships as
  the image `ghcr.io/mosherw/sync-system-server` (mirror
  `docker.io/moshewin/sync-system-server`).

  Notes for anyone who ran pre-release builds:

  - **Join by group ID removed (#10):** `group.join` is gone (it gets
    `INVALID_MESSAGE`), and the client's `joinGroup()` with it. Join with
    `group.joinByCode` / `joinByCode()` or `group.joinByQr` / `joinByQr()`.
  - **Token format 2 (#13):** tokens carry a leadership `term` claim. Format 1
    tokens are `TOKEN_INVALID`; clients delete them and groups are created
    again.
  - **`MAX_BUFFERED_BYTES` minimum:** the server refuses to start when
    `MAX_BUFFERED_BYTES` is below 45056 (and below 4 x
    `MAX_MESSAGE_SIZE_CEILING` or the largest roster snapshot plus 32 KiB).
    Unset it (default 262144) or raise it.
  - **Storage can now be Redis (#35):** set `REDIS_URL` to keep groups across
    restarts and to run several instances on one Redis; unset, groups stay in
    memory.
  - **Stop every instance to upgrade:** upgrading from the 9a PR 1 build (Redis
    for one instance) means stopping every instance before starting the new
    ones; old and new instances on one Redis prefix are not supported.
  - **Unknown look-alike env variables stop startup (#36):** a set variable in
    the server's name families (for example `MAX_*`, `REDIS_*`, `SYNC_*`) that
    is not one of its variables is a `Config error`, and the server exits 1.
  - **Package names:** the pre-release workspace packages are renamed to
    `@mosherw/sync-system-*`, and the source export condition is now
    `@mosherw/sync-system-source`.

### Patch Changes

- Updated dependencies [7c5cb60]
  - @mosherw/sync-system-protocol@1.0.0
