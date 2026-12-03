# Architecture: #131 drop scripting and keyspace-scan commands from the userWithoutGet ACL user

Path: fast. Spec: [spec.md](spec.md). Follows #113 ([architecture](../113/architecture.md)).

## Repo layout
- Layout: `monorepo` (pnpm workspaces, `pnpm-workspace.yaml`; no submodules).
- Affected package: `apps/sync-server` (test code only).
- Checks: root `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`; the
  Redis suite needs `SYNC_TEST_REDIS_URL` (see Test plan).

## Decisions
Decisions: none open

## Approach
In `userWithoutGet(prefix)` append three rules after `'-get'`:

```
'+@all', '-@dangerous', '+info', '-get', '-@scripting', '-scan', '-randomkey'
```

Then extend the existing read-only probe in the storage-start test with
three read-only checks, each expected to reject with `/^NOPERM/`:

- `SCAN 0` (today allowed: SCAN is not key-checked against `~<prefix>:*`)
- `RANDOMKEY`
- `SCRIPT EXISTS 0000000000000000000000000000000000000000` (read-only member
  of `@scripting`; proves the category is gone)

No destructive probes (`SCRIPT FLUSH`, `FUNCTION FLUSH/DELETE/LOAD`): if the
rule ever regressed, they would hit the shared test Redis.

Update the helper's doc comment: no admin, dangerous, scripting or keyspace
scan commands.

### ACL semantics (verified)
- Redis applies ACL rules left to right. `-@scripting`, `-scan`, `-randomkey`
  come after `+@all` and after `+info`; no later rule adds anything back.
- `@scripting` (Redis 7) covers `EVAL`, `EVALSHA`, `EVAL_RO`, `EVALSHA_RO`,
  `SCRIPT *`, `FUNCTION *`, `FCALL`, `FCALL_RO`. `SCAN` and `RANDOMKEY` are
  `@keyspace @read`, not `@dangerous` (`KEYS` already is). None of them is in
  `@connection` and none overlaps `INFO` or `GET`.
- `-scan` denies only `SCAN`; `HSCAN/SSCAN/ZSCAN` stay allowed but are
  key-checked against `~<prefix>:*`, so they can't reach other keys.

### Does the server need any of these before the expected failure? No.
The startup path of all three tests, in order:
1. `client.connect()` in `connectRedis` (`src/storage/redis/connect.ts`):
   node-redis `HELLO`/`AUTH` (and `CLIENT SETINFO` unless disabled), all
   `@connection`. The wrong-password test (AC4) fails here with
   `WRONGPASS`, before any ACL command check: unaffected.
2. Connect checks: `INFO server`, `INFO memory` (granted by `+info`).
3. `server.listen` → `storage.start` (`src/storage/redis/redis-storage.ts:170`):
   the first statement is `await epoch.current()`, whose first command is
   `GET <prefix>:epoch` (`src/storage/redis/epoch.ts:44`) → `NOPERM` →
   `StorageStartError` → "Startup error: Redis authentication failed (REDIS_URL)".
   `instance.register()` (the first `EVALSHA`/`EVAL` via `link.script`) and
   `pubsub.start()` come only after the epoch read, so they are never reached.

So the storage-start test and the exit-1 child test still observe the same
`NOPERM` on `GET`, with the same message. Even if order changed later, an
`EVALSHA` `NOPERM` maps to the same auth message (`AUTH_CODES` in
`src/storage/errors.ts`), but the plan doesn't rely on that.

### Alternatives rejected
- `-@keyspace`: also removes `DEL`, `EXISTS`, `TYPE`, `SELECT`; broader than
  the advisory and could break a URL with a DB index (`SELECT`).
- `-@all +info +<needed>` allowlist: cleaner in theory, but must track every
  connect-time command node-redis sends per version; out of scope.

## Files to modify
- `apps/sync-server/test/main-redis.redis.test.ts`
  - `userWithoutGet` (~lines 115-158): add `'-@scripting', '-scan', '-randomkey'`
    after `'-get'`; update the doc comment.
  - "a Redis failure while starting is a Redis Startup error ..." (~lines
    193-206): add the three `NOPERM` probes next to `CONFIG GET` / `ACL LIST`.
  - No other hunk. Don't touch other Redis test files (other sessions edit
    them in parallel).

Data model changes: none. Contracts: none. No new dependencies.
Docker impact: none.
Docs impact: none (test fixture only; no setup, config, protocol or behaviour
change; `docs/roadmap.md` is not touched).

## Risks / edge cases
- Redis 7.0 vs 7.2+: `@scripting` and `SCRIPT EXISTS` behave the same; CI uses
  7.2.x. Local `redis:7` is fine.
- node-redis rejects with an `ErrorReply` whose message starts with `NOPERM`;
  match on the message (as the existing probes do), not the class.
- The probe client is created with `disableClientInfo: true`, so no extra
  `CLIENT SETINFO`; unchanged.
- Leftover users from crashed runs now also lack scripting and keyspace scan:
  that is the goal.

## Security-sensitive areas
Security-sensitive: no
Test fixture only: it narrows the permissions of a throwaway ACL user on the
test Redis (same classification as #113). No product auth, ACL, config,
endpoint, dependency or data change. The pm marked `yes` in STATE.md because
the issue comes from a security advisory; the orchestrator may still run the
security plan review, and the code review runs either way.

## Implementer model
Implementer model: opus
The change itself would qualify for sonnet (one file, existing pattern in the
same test, no decisions open), but Sonnet is unavailable this session.

## Test plan (mapped to acceptance criteria)
CI does not run on PR branches (ADR 0018), so run the Redis suite locally
against both modes. Other sessions run in parallel: use unique container
names and free ports, and remove only your own containers.

```
docker run -d --rm --name t131-pw   -p 127.0.0.1:6531:6379 redis:7 \
  redis-server --requirepass t131pw --save "" --appendonly no --maxmemory-policy noeviction
docker run -d --rm --name t131-nopw -p 127.0.0.1:6532:6379 redis:7 \
  redis-server --save "" --appendonly no --maxmemory-policy noeviction

cd apps/sync-server
SYNC_TEST_REDIS_URL=redis://:t131pw@127.0.0.1:6531 pnpm exec vitest run test/main-redis.redis.test.ts
SYNC_TEST_REDIS_URL=redis://127.0.0.1:6532        pnpm exec vitest run test/main-redis.redis.test.ts

docker rm -f t131-pw t131-nopw
```

If a port is taken, pick another free one; keep the `t131-` name prefix.

- AC1 (rule denies `@scripting`, `SCAN`, `RANDOMKEY`): code review of the rule
  list, plus the new probes passing on both containers.
- AC2 (three callers pass on both modes): all four tests in
  `main-redis.redis.test.ts` green on `t131-pw` and `t131-nopw`.
- AC3 (read-only probe extended): `SCAN 0`, `RANDOMKEY`, `SCRIPT EXISTS <sha>`
  each reject with `/^NOPERM/`; no destructive command in the diff. Sanity
  check (optional, not committed): before the rule change, the `SCAN 0` probe
  fails the test, which shows the probe has teeth.
- AC4: root `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` pass; no
  `package.json` / lockfile change.

## Implementation chunks
1. `test(server): deny scripting, scan and randomkey to the no-get ACL user`
   (rule list, doc comment, the three read-only `NOPERM` probes)

No docs chunk (`Docs impact: none`).
