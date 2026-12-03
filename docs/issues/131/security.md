# Security review (plan): #131 drop scripting and keyspace-scan commands from the userWithoutGet ACL user

Mode: plan. Reviewer: security. Branch: `test/131-acl-drop-scripting-scan`. PR: #137.
Inputs: [spec.md](spec.md), [architecture.md](architecture.md),
`apps/sync-server/test/main-redis.redis.test.ts`, `apps/sync-server/test/helpers/redis.ts`.

Verdict: **PASS** (critical 0, high 0, medium 0, low 2 advisory).

The architect marked `Security-sensitive: no`. The orchestrator ran this review
anyway because the change edits an ACL rule. The classification itself is
reasonable (test fixture only, no product code).

## Assets and trust boundaries
- **Shared test Redis** (local container or CI service), used by parallel test
  runs and other sessions. Asset: its keys, script cache, functions, ACL users.
- **Admin connection** (`inspector()`, from `SYNC_TEST_REDIS_URL`): creates and
  deletes the throwaway ACL user. Unchanged by this plan.
- **Throwaway ACL user** (`sync-test-<8 hex>`, password
  `SENTINEL-acl-<16 hex>` from `randomBytes`, keys `~<prefix>:*`, no channels).
  Lives in the test process only; removed in `finally`, but survives a crashed
  run. This is the boundary the plan narrows.

## Threats (STRIDE, brief)
| Threat | Who / how | Before #131 | After #131 |
|---|---|---|---|
| Tampering (server-wide) | Holder of a leftover user's password runs `SCRIPT FLUSH`, `FUNCTION FLUSH/DELETE/LOAD/RESTORE`, `SCRIPT KILL` / `FUNCTION KILL` | Allowed | Denied (`-@scripting`) |
| Information disclosure | `SCAN`, `RANDOMKEY` list key names outside `~<prefix>:*` | Allowed | Denied |
| Denial of service | Long-running `EVAL` script blocking the shared Redis | Allowed | Denied (`-@scripting`) |
| Elevation | Admin commands (`CONFIG`, `ACL`, `KEYS`, `FLUSHALL`, `DEBUG`, `MONITOR`, ...) | Denied (`-@dangerous`, #113) | Unchanged |
| Probes harming parallel runs | A probe that executes if the rule regresses | n/a | Probes are read-only (see below) |

## Review of the rule
`+@all -@dangerous +info -get -@scripting -scan -randomkey`, applied left to
right on Redis 7:

- **Order is correct.** All three new deny rules come after `+@all` and after
  `+info`; nothing later re-adds a command. None of the denied commands is
  `INFO` or a `@connection` command, so `HELLO`, `AUTH`, `CLIENT SETINFO`,
  `SELECT` and the connect checks (`INFO server`, `INFO memory`) are unaffected.
- **`-@scripting` is complete for the stated goal.** On Redis 7.x the category
  holds `EVAL`, `EVALSHA`, `EVAL_RO`, `EVALSHA_RO`, `FCALL`, `FCALL_RO` and the
  `SCRIPT` and `FUNCTION` container commands with all their subcommands
  (`FLUSH`, `LOAD`, `KILL`, `EXISTS`, `DELETE`, `DUMP`, `RESTORE`, `LIST`,
  `STATS`). A category rule removes every subcommand, so no `|subcommand`
  rule is needed.
- **`-scan` and `-randomkey` are correct.** Both are `@keyspace @read`, not
  `@dangerous`, and not checked against the key pattern, so they are the
  keyspace-wide name leaks; `KEYS` is already `@dangerous`. `HSCAN`, `SSCAN`,
  `ZSCAN` stay allowed but are key-checked against `~<prefix>:*`. `SORT` with
  external `BY`/`GET` patterns needs all-keys access on Redis 7 and stays denied.
- **Rejected alternatives are sensible.** `-@keyspace` would also remove `DEL`,
  `EXISTS`, `TYPE` and more; a strict allowlist would couple the test to
  node-redis connect internals. Neither is needed for the advisory.
- **Effect on the three callers** (checked against the code): the wrong-password
  test fails at `AUTH` before any ACL command check; the other two fail on
  `GET <prefix>:epoch` before any `EVALSHA`. The new rules can't change their
  outcome or messages.

## Review of the probes
`SCAN 0`, `RANDOMKEY`, `SCRIPT EXISTS 0000000000000000000000000000000000000000`:

- **Non-destructive in both outcomes.** When denied (expected), Redis rejects
  at the ACL check before execution: no effect except an `ACL LOG` entry
  (command name and client info, no password; the existing `CONFIG GET` and
  `ACL LIST` probes already add these). If the rule ever regressed, all three
  are read-only: `SCAN 0` returns one cursor page of key names, `RANDOMKEY` one
  key name, `SCRIPT EXISTS` returns `[0]` for a sha that can't exist. At most
  lazy expiry of an already-expired key, which Redis does on any read. No
  write, flush, kill or blocking call.
- **The probes can fail.** Each one exercises a different rule (`-scan`,
  `-randomkey`, `-@scripting`), and the plan's optional sanity check (the SCAN
  probe fails before the rule change) confirms it.
- **Parallel runs.** User name and prefix are random per test; probes touch no
  other user's state; the probe client is destroyed in `finally` and the user
  deleted in `finally`. No shared state is changed.

## Password handling
- Generated with `randomBytes`, held only in the test process, never logged.
  The existing `not.toContain(password / name / prefix)` assertions on stderr,
  logs and child output stay. The probe client swallows `error` events, so a
  connection error can't print the URL with the password.
- The test plan's `--requirepass t131pw` on throwaway containers bound to
  `127.0.0.1` and removed at the end is acceptable for local testing.

## Findings
| # | Severity | Location | Issue | Fix |
|---|---|---|---|---|
| 1 | Low | architecture.md "Approach" (probes) | Only `SCRIPT EXISTS` proves `@scripting` is gone, while `FUNCTION FLUSH` was the named concern in the spec. The category rule covers both, so this is test coverage, not a gap. | Optional: also probe `FUNCTION LIST` (read-only, `@scripting`), expecting `/^NOPERM/`. |
| 2 | Low | `userWithoutGet` rule (residual) | A leftover user can still read server-wide metadata outside the prefix that isn't `@dangerous`: `DBSIZE` (a count), `PUBSUB CHANNELS` (active channel names), `INFO` (granted on purpose). No values, no writes. Out of scope per spec. | Accept. Revisit only if the test Redis ever holds non-test data. |

No critical, high or medium findings.

## Required controls (part of the plan)
1. The rule list is exactly
   `'+@all', '-@dangerous', '+info', '-get', '-@scripting', '-scan', '-randomkey'`
   (deny rules after `+info`; nothing appended after them that re-adds a command).
2. Read-only probes only: `SCAN 0`, `RANDOMKEY`, `SCRIPT EXISTS <40 zeros>`
   (plus optional `FUNCTION LIST`). No `SCRIPT FLUSH/LOAD/KILL`,
   `FUNCTION FLUSH/DELETE/LOAD/RESTORE/KILL`, `EVAL` or `FCALL` in the diff.
3. Each probe asserts rejection with `/^NOPERM/` (message match), on the
   existing probe client (`disableClientInfo: true`, error handler,
   `destroy()` in `finally`).
4. Keep the existing password hygiene: random password, user deleted in
   `finally`, all `not.toContain` secret assertions unchanged.
5. Only `apps/sync-server/test/main-redis.redis.test.ts` changes: no product
   code, production ACL or config, other Redis tests, or dependencies.
6. Local test containers: bound to `127.0.0.1`, unique `t131-` names, remove
   only your own.

## What I will check in code mode
- The rule list and its order (control 1); the doc comment matches it.
- No destructive Redis command anywhere in the diff (control 2).
- Probe assertions and client cleanup (control 3); secret assertions kept (4).
- Diff scope is the single test file; no `package.json` or lockfile change (5).
- gitleaks on the PR commits, semgrep on the changed file, `npm audit`
  high/critical.
