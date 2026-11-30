# Architecture: #113 restrict the ACL test user in userWithoutGet to non-admin commands

Path: fast. Spec: [spec.md](spec.md). Refs: #102, #105 (security advisory, Low).

## Repo layout
- Layout: `monorepo` (pnpm workspaces, no submodules).
- Affected package: `apps/sync-server` (one test file only).
- Checks: root `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`. The
  Redis suites need `SYNC_TEST_REDIS_URL`; without it they are skipped
  silently, so run them explicitly (see the test plan).

## Decisions
Decisions: none open.

## What the server sends as this user (evidence)
Traced from `apps/sync-server/src/storage/redis/connect.ts` and
`node_modules/@redis/client` 6.3.1 (`#getHandshakeCommands`), with the client
options the server uses (`RESP: 2`, `disableClientInfo: true`, no `name`,
no `readonly`, no client-side cache):

| Step | Command | ACL category (Redis 7.2 / 7.4) | Needed |
|---|---|---|---|
| handshake | `AUTH <user> <pass>` (RESP2, so no `HELLO`) | `@connection`, never ACL-checked | yes |
| handshake | `SELECT <db>`, only when the URL has a db other than 0 | `@keyspace` | not with the test URLs |
| handshake | `CLIENT MAINT_NOTIFICATIONS ON ...` | unknown subcommand on Redis 7; the error handler ignores it | no |
| connect checks | `INFO server`, `INFO memory` | **`@dangerous`** | **yes** |
| `storage.start` | `GET <prefix>:epoch` (`epoch.ts` `read()`) | `@read` | must be **denied** |
| later | `PING` (probes), `SET NX`, `EVALSHA`/`EVAL`, `SUBSCRIBE` | not `@dangerous` | never reached: start fails at GET |

Not sent: `HELLO`, `CLIENT SETNAME`, `CLIENT SETINFO` (disabled),
`CLIENT TRACKING`, `READONLY`, `KEYS`, `SCAN` (the server never scans).

Verified by the architect on two throwaway containers (removed afterwards)
with `ACL SETUSER u reset on >p ~t1:* resetchannels +@all -@dangerous +info -get`:

| Command as the user | `redis:7.2.17-alpine --requirepass` | `redis:7` (7.4.12, passwordless default) |
|---|---|---|
| `PING`, `INFO server`, `INFO memory`, `SELECT 1`, `ACL WHOAMI`, `CLIENT ID` | allowed | allowed |
| `GET t1:epoch` | `NOPERM ... 'get'` | `NOPERM ... 'get'` |
| `CONFIG GET`, `FLUSHALL`, `FLUSHDB`, `ACL LIST`, `SHUTDOWN`, `CLIENT LIST`, `MODULE LIST`, `SAVE` | `NOPERM` | `NOPERM` |
| `AUTH` with a wrong password | `WRONGPASS` | `WRONGPASS` |

(`DEBUG` is refused anyway by `enable-debug-command no`, and is `@dangerous`.)

## Approach
Change the rule list in `userWithoutGet` from
`+@all -get` to:

```
'+@all', '-@dangerous', '+info', '-get'
```

ACL rules apply left to right, so: everything, minus every admin/dangerous
command (ACL, CONFIG, FLUSHALL, FLUSHDB, SHUTDOWN, DEBUG, MODULE, SAVE,
CLIENT LIST/KILL, KEYS, MIGRATE, ...), plus back the one dangerous command the
connect checks need (`INFO`, read-only), minus `GET` last so the epoch read
still fails with `NOPERM`.

Why this rule and not a fully explicit allow-list
(`-@all +auth +info +ping +select ...`):
- The three tests need the user to get **past** every connect step and fail
  **exactly** at the epoch `GET`. Starting from `+@all` keeps that true if the
  server later adds a non-dangerous command before the epoch read (the test
  keeps testing "storage.start fails", not "an unlisted command fails").
- `-@dangerous` is the category Redis itself maintains for "admin or risky";
  the only exception the server needs today is `INFO`, so one explicit `+info`
  is the whole cost.
- An explicit allow-list would silently move the failure point (a new
  handshake command such as a future `CLIENT SETINFO` would fail first and
  still print the same authentication message, masking a test that no longer
  reaches `storage.start`).

Per caller:
1. **Wrong-password AC4** (line ~83): never authenticates (`WRONGPASS` comes
   before any permission check), so the rule change does not affect it.
2. **Storage-start failure** (line ~155): AUTH ok, `INFO server`/`INFO memory`
   ok via `+info`, `GET` epoch -> `NOPERM` -> `Startup error: Redis
   authentication failed (REDIS_URL)`; link closed, nothing listening. Same as
   today.
3. **Exit-1 child** (line ~193): same path as 2 in a child process.

Small assertion (fits the file's style, which already probes Redis directly
with `inspector()` and `user.connections()`): in the storage-start failure
test, after the existing "nothing listens on the port" check, open a raw
client as the ACL user and assert:
- `ACL WHOAMI` returns `user.name` (the user can authenticate and run
  harmless commands, so the denials below are real ACL denials);
- `CONFIG GET maxmemory` and `ACL LIST` both reject with a message matching
  `/^NOPERM/`.
Use only **read-only** admin commands as probes: if the rule ever regresses,
a `FLUSHALL` or `SHUTDOWN` probe would wipe or stop the shared test Redis
that other suites use. The client is created like `inspector()` does
(`createClient({ url: user.url, RESP: 2, disableClientInfo: true })`, an
`error` listener, `connect()`), from `@redis/client`, already a dependency
of the package and imported by `test/helpers/redis.ts`; close it in a
`finally` (`destroy()` after `close()` if needed). Put it after the
`waitUntil(... connections() === 0 ...)` check so the extra connection does
not affect that assertion. Optionally expose it as a helper method
`user.client()` on the object `userWithoutGet` returns, if that reads
better; no new file.

Also update the helper's doc comment: the user passes the connect checks
(`INFO`, granted back after `-@dangerous`), may not `GET`, and has no
admin/dangerous commands, so a leftover user after a crashed run cannot
administer the test Redis (#113).

Rejected alternatives:
- `+@all -@admin -get`: `@admin` misses `@dangerous` non-admin commands
  (`KEYS`, `FLUSHALL` is both, but e.g. `MIGRATE`, `SORT`, `RESTORE` are only
  `@dangerous`), and `INFO` is not `@admin`, so it hardens less for the same
  diff. The spec asks for `-@dangerous`.
- Probing with `FLUSHALL`/`SHUTDOWN`: destructive on regression (see above).
- A new test or helper file: outside the spec's scope; the assertion fits in
  an existing caller.

## Files to create / modify
- `apps/sync-server/test/main-redis.redis.test.ts`:
  - `userWithoutGet` (lines ~115-153): rule list `+@all -@dangerous +info -get`,
    updated doc comment.
  - "a Redis failure while starting is a Redis Startup error ..." (lines
    ~155-191): the admin-denied assertion described above.
  - Import `createClient` from `@redis/client` only if the raw client is built
    in this file.
  - No other hunk. Do not touch the multi-cluster or redis-timers test files
    (edited in parallel in other sessions).

Contracts: none. Data model changes: none. No new dependencies.
Docker impact: none.
Docs impact: none (test fixture only; no setup, config or behaviour change).

## Risks / edge cases
- Redis 8 or later moving a handshake/connect command into `@dangerous`
  would make the storage-start tests fail at connect with a `NOPERM` that
  prints the same message; the `ACL WHOAMI` probe and the test only covering
  Redis 7.2+ (CI: 7.2.17) limit this. If a future server version needs it,
  add one more `+<command>` next to `+info`.
- A URL with a database index would add `SELECT`: `@keyspace`, still allowed.
- Leftover users from crashed runs (the reason for this issue) are now
  non-admin; their key pattern stays `~<prefix>:*` and channels stay reset.
- `ACL WHOAMI`, `CONFIG GET`, `ACL LIST` replies: node-redis rejects with an
  `ErrorReply` whose `message` starts with `NOPERM`; match on the message,
  not the class.

## Security-sensitive areas
Security-sensitive: no
Test fixture only: it narrows the permissions of a throwaway ACL user on the
test Redis. No product auth, config, endpoint, dependency or data change.

## Implementer model
Implementer model: sonnet
One test file, no product code, no decisions open, the exact rule list is
given and verified, and the assertion follows the existing pattern in the
same file (`inspector()` in `test/helpers/redis.ts`, `user.connections()`).

## Test plan (mapped to acceptance criteria)
Run locally against both Redis modes, on free ports with throwaway
containers (do not reuse other sessions' containers):

```
docker run -d --rm --name t113-pw   -p 127.0.0.1:6513:6379 redis:7.2.17-alpine \
  redis-server --requirepass t113pw --save "" --appendonly no --maxmemory-policy noeviction
docker run -d --rm --name t113-nopw -p 127.0.0.1:6514:6379 redis:7 \
  redis-server --save "" --appendonly no --maxmemory-policy noeviction

cd apps/sync-server
SYNC_TEST_REDIS_URL=redis://:t113pw@127.0.0.1:6513 pnpm exec vitest run test/main-redis.redis.test.ts
SYNC_TEST_REDIS_URL=redis://127.0.0.1:6514        pnpm exec vitest run test/main-redis.redis.test.ts

docker rm -f t113-pw t113-nopw
```

- AC1 (rules drop dangerous/admin commands): code review of the rule list,
  plus the new assertion (`ACL WHOAMI` ok; `CONFIG GET`, `ACL LIST` ->
  `NOPERM`) passing on both containers.
- AC2 (three callers pass on both modes): all five tests in
  `main-redis.redis.test.ts` green on both runs above; the suite is not
  reported as skipped. Check also that no `sync-test-*` user is left:
  `docker exec t113-nopw redis-cli ACL USERS` lists only `default`.
- AC3: root `pnpm lint`, `pnpm typecheck`, `pnpm test` (with
  `SYNC_TEST_REDIS_URL` set to the password container, as in CI),
  `pnpm build`; `git diff main -- '**/package.json' pnpm-lock.yaml` is empty.

## Implementation chunks
1. `test(server): drop dangerous commands from the acl test user`
   (rule list `+@all -@dangerous +info -get` and the doc comment)
2. `test(server): assert the acl test user cannot run admin commands`
   (the `ACL WHOAMI` / `CONFIG GET` / `ACL LIST` assertion in the
   storage-start failure test)

No docs chunk (`Docs impact: none`).
