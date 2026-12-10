# Architecture: finished button (#185)

Spec: [`spec.md`](spec.md) (with "Decisions at Gate 1"). Design:
[`design.md`](design.md) (with "User decisions"). ADR:
[0039](../../decisions/0039-finished-flags-on-the-group.md) (Proposed).

## 1. Repo layout

- Layout: **monorepo** (pnpm workspace, `pnpm-workspace.yaml`), **no
  submodules** (`git submodule status` is empty). One issue, one branch,
  one PR.
- Packages touched, all on `main`, checks per package (`pnpm --filter
  <pkg> test|typecheck`) plus the root `pnpm lint`, `pnpm typecheck`,
  `pnpm test`, `pnpm build`:

| Package | Path | What changes |
|---|---|---|
| `@mosherw/sync-system-protocol` | `packages/protocol` | new messages, optional fields, schemas |
| `@mosherw/sync-system-server` | `apps/sync-server` | flags on the group record, handlers, limits, coalesced counts, Redis encoding |
| `@mosherw/sync-system-client` | `packages/client` | state, methods, event, `keepFinished` through the throttle, recovery field |
| `@mosherw/sync-system-react` | `packages/react` | `useFinished()` hook, `keepFinished` option on `usePosition().updatePosition` |
| `@mosherw/sync-system-reader` | `apps/reader` | button, count, switch, i18n, keep-on-same-page rule |

- No other repo is affected. No linked issue.

## 2. Decisions

One ADR, Proposed, for Gate 2:
[0039 Finished flags on the group](../../decisions/0039-finished-flags-on-the-group.md).
Recommendation **A1 + B3 + C2**:

- **A1, flags on the group record** (`finished: { enabled, round, pids }`),
  changed only in the locked group task. Memory store: process memory.
  Redis store: `enabled` in the document, `round` + `pids` in the small
  position key, all under the group's TTL. Alternative A2 (per-instance
  process memory with a pub/sub sum) keeps flags out of Redis at the cost
  of a new aggregation protocol and non-atomic resets. **The user should
  confirm that "in-memory" may mean "in Redis memory when Redis is the
  group store"**; with the memory store (the production compose default)
  it is plain process memory.
- **B3, the leader marks same-page updates**: `position.update` gains
  optional `keepFinished: true`; any other accepted update resets the
  flags and raises `round`. Needed because the position is opaque and the
  reader already sends same-page updates (repeat counts, ADR 0032).
- **C2, coalesced counts**: leading edge immediate, then at most one
  trailing `finished.count` per 250 ms per group per instance.

The design's two open questions (design.md section 9):

- **Q1, ack or optimistic**: both. The client sets the member's pressed
  state at once (optimistic), sends `finished.set` with a `reqId`, and the
  server always answers `finished.ack` with its own values; the client
  takes the ack as truth. On an error (`RATE_LIMITED`, timeout, dropped
  connection) the client reverts to the last confirmed value. So the
  design's "sending" state exists (the request is pending).
- **Q2, where the state lives and which hook exposes it**: source of truth
  is the server's group record. The client keeps it on the active
  `GroupState` as `finished` (see 5.3); a leader's `enabled` is also in its
  recovery state (`LeaderState.finishedEnabled`, kept with the token like
  `locked`). The React package gets **`useFinished()`**, which returns
  exactly what the design asks for (`supported`, `enabled`, `pressed`,
  `count`, `setFinished`, `setEnabled`); the reader wraps it in
  `apps/reader/src/group/use-finished.ts` for the reader-only rules
  (hidden off the group's page, rate-limit note, all-finished
  announcement). Nothing is added to the reader's group context or to
  `session-store.ts`.

## 3. Approach

1. The protocol gets three client messages and three server messages, plus
   optional fields (5.1). All are additions a peer may ignore: minor
   release, no `PROTOCOL_VERSION` change. A new client uses the feature
   only when the server announced it (`group.joined.finished` or
   `state.finishedEnabled` present), so it never sends `finished.set` to an
   old server.
2. The server keeps `finished` on `GroupRecord`. Every change happens in a
   locked group task, so a press and a page move are serialized: the
   press names the `round` it was made on; a press for an older round
   changes nothing (it is never carried over to the new page).
3. Member presses: `finished.set` handled by a new `FinishedService`
   (`apps/sync-server/src/groups/finished.ts`), rate-limited per
   connection **before** the group lock, then applied under the lock.
4. Leader switch: `finished.enable` / `finished.disable` handled in
   `LeaderControls` next to `setLock` (same pattern, same limiter shape).
5. Counts: after any task that changed `(finished, total)`, the task asks
   the `FinishedService` coalescer to notify the leader. First change in a
   window goes out with the task's commit (via `toLeader`); later ones
   arm one 250 ms timer per group that re-reads the record under the
   lock and sends the current numbers.
6. The client exposes the state and two methods; the React hook wraps
   them; the reader renders the design's three components.

Rejected (briefly): resetting on every `position.update` (breaks repeat
counts); reading the page out of the position (breaks the opaque
contract); counter-only state (cannot clear one member); per-instance
flags (ADR 0039 A2).

## 4. Data model (server, no database)

`GroupRecord` (`apps/sync-server/src/groups/group-store.ts`) gains:

```ts
/** #185: finished flags. Never logged; only counts leave the server. */
finished: {
  /** On by default; the leader's switch. */
  enabled: boolean;
  /** Raised by every reset (page move, switch off or on). */
  round: number;
  /** Members (group-scoped pids) whose flag is set for `round`. */
  pids: readonly string[];
};
```

Invariants (the engineer adds a unit test for each):

- `pids` is a subset of the attached members (`participantIds` minus
  `leaderId`), sorted, without duplicates. The count is always computed as
  the intersection with the current members, as a second guard.
- `enabled === false` implies `pids` is empty.
- A pid leaves `pids` whenever it leaves the members or (re)attaches:
  disconnect (`leaveRosterOnDisconnect` / `removeParticipant`),
  `group.leave`, `member.remove` and `blocklist.set` (`applyBlockList`),
  a member resume or replace (`memberResume`, `commitJoin`,
  `admitParked`, `admitRemote`), and every leadership change (grant,
  take-back, supersede: the new leader is not a member).
- A recreated group (restart without Redis data) starts with
  `{ enabled: <group.resume finishedEnabled ?? true>, round: 0, pids: [] }`.
- `group.create` starts with `{ enabled: true, round: 0, pids: [] }`.

Redis encoding (`apps/sync-server/src/storage/redis/document.ts`):

- Document: new optional `finishedEnabled` (boolean); decoded default
  `true`. Changes only on the switch, so a press never rewrites the
  document (F10: an unchanged document is not written).
- Position key: new optional `finished: { round, pids }` (zod: `round`
  the existing `count`, `pids` an array of the existing `id`, no length
  cap of its own, like `participantIds`; the decoder then intersects it
  with the members); decoded default `{ round: 0, pids: [] }`. A press
  writes only this key.
- Both keys keep the group's TTL and are deleted with the group (existing
  delete path). Old stored values (no fields) decode to the defaults.

Migration checklist: backward compatible (optional fields with defaults,
old values decode); no backfill; no index; rollback = older build drops
the fields (flags reset, feature back on); nothing destructive. Rolling
upgrades across instances stay unsupported as today (1.0.0 notes).

## 5. Contracts

### 5.1 Wire (`packages/protocol`, `docs/protocol.md`)

Client messages:

| Type | Fields | Who | Reply |
|---|---|---|---|
| `finished.set` (new) | `finished` (boolean), `round` (integer, 0 to `Number.MAX_SAFE_INTEGER`) | member | `finished.ack` |
| `finished.enable` (new) | (none) | leader | `finished.changed` |
| `finished.disable` (new) | (none) | leader | `finished.changed` |
| `position.update` | + `keepFinished?` (boolean) | leader | `position.ack` (unchanged) |
| `group.resume` | + leader only `finishedEnabled?` (boolean) | token owner | unchanged |

Server messages:

| Type | Fields | To |
|---|---|---|
| `finished.ack` (new) | `groupId`, `finished`, `round` (the server's values after the request) | the member |
| `finished.changed` (new) | `groupId`, `enabled`, `round` | the leader (reply) and every member |
| `finished.count` (new) | `groupId`, `finished`, `total` | the leader only |
| `group.joined` | + `finished?: { enabled, round }` | joiner / resuming member |
| `position.updated` | + `finishedRound?` | members |
| `LeaderState` (`state` in `group.created`, `group.resumed`, `leader.granted`) | + `finishedEnabled?` | the leader |

Rules:

- `finished.set` from the leader: `NOT_ALLOWED`. From a connection not in
  a group, parked (waiting for its leader) or waiting for approval:
  `NOT_IN_GROUP`. Schema failure: `INVALID_MESSAGE`. Over the limit:
  `RATE_LIMITED` with `details.retryAfterMs`. The rate check runs before
  the lock and before any state read, so refused presses cost nothing.
- Feature off: `finished.set` gets `finished.ack` with `finished: false`
  and the current `round`; no state change, no count, no error. This is
  how "silently ignore" is implemented without leaving a request hanging
  (the client waits for a reply to every request with a `reqId`).
- `round` not equal to the group's round: `finished.ack` with the
  member's current flag (always `false` after a reset) and the current
  round; nothing changes.
- Setting the same value again: `finished.ack`, nothing changes, no count.
- `finished.enable`/`disable` from a member: `NOT_LEADER`. Over 10 per
  group per minute: `RATE_LIMITED` with `details.retryAfterMs`. An
  accepted one is a leader activity (via `asLeader`). A real change
  clears `pids`, raises `round`, sends `finished.changed` to every member,
  and (when switched on) sends the count to the leader after the reply.
  A no-op still replies `finished.changed`.
- `position.update` accepted without `keepFinished: true`: in the same
  task, `pids` cleared and `round + 1`; members get `position.updated`
  with the new `finishedRound`; the leader gets a count only if it
  changed (that is, if `finished` was above 0). With `keepFinished: true`
  nothing about the flags changes. `finishedRound` is sent on every
  `position.updated` from a new server, enabled or not.
- Leader `finished.count` is sent: after `group.resumed`, `leader.granted`
  and a take-back (after the reply, when enabled), after a switch on, and
  whenever a task changed `(finished, total)` while enabled. Never while
  disabled. Never contains IDs or names.
- No new error codes, no new close codes, no `PROTOCOL_VERSION` change.

### 5.2 Limits (server constants in `apps/sync-server/src/limits/constants.ts`)

| Constant | Value | Why |
|---|---|---|
| `FINISHED_SETS_PER_CONNECTION_PER_WINDOW` | 10 | a person toggling, with room for mistakes and double taps |
| `FINISHED_SET_WINDOW_MS` | 10_000 | sliding window, `SlidingWindowRateLimiter`, key = connection ID |
| `FINISHED_TOGGLES_PER_GROUP_PER_MINUTE` | 10 | same as `LOCK_CHANGES_PER_GROUP_PER_MINUTE` |
| `FINISHED_COUNT_INTERVAL_MS` | 250 | at most 4 count frames per second per group per instance |

Per instance (like the other per-connection limits). Not env variables:
fixed constants, like the lock and vice limits. No per-group cap on
presses (Gate 1: only the per-connection limit bounds a member); the
worst case for a 100-member group is about 100 locked tasks per second,
see Risks.

### 5.3 Client API (`packages/client`, minor)

- `GroupState` (`status: 'active'`) gains
  `finished: FinishedState | null` (`null`: the server does not support
  it), where

  ```ts
  interface FinishedState {
    readonly enabled: boolean;
    /** Member: own flag as last confirmed, or the pending optimistic value. */
    readonly pressed: boolean;
    /** Leader: the latest count; null until one arrives or while disabled. */
    readonly count: { readonly finished: number; readonly total: number } | null;
  }
  ```

  `round` stays private to the client.
- `setFinished(finished: boolean): Promise<void>` (member). Local errors
  first, sending nothing: `NOT_CONNECTED`, `NOT_IN_GROUP`, `NOT_ALLOWED`
  (leader, unsupported or disabled), `REQUEST_IN_PROGRESS` (one in
  flight). Optimistic update, ack is truth, revert on error.
- `setFinishedEnabled(enabled: boolean): Promise<void>` (leader), like
  `lockGroup()`; updates `LeaderState.finishedEnabled` (recovery) and the
  group state.
- `updatePosition(position, options?: { keepFinished?: boolean })`. The
  throttle (`throttle.ts`) carries `{ json, keepFinished }`; when it
  replaces a pending submission it keeps `keepFinished` only if **both**
  were true, and a re-send after `RATE_LIMITED` keeps the merged value.
- On `position.updated` with a new `finishedRound`: `pressed = false`.
  On `finished.changed`: `enabled`, round, `pressed = false` (and
  `count = null` when disabled). On `finished.count` (leader): `count`.
- Event `finishedEnabledChanged` `{ groupId, enabled }` (like
  `lockChanged`).
- Recovery: `Recovery.finishedEnabled?` in `token-store.ts` (validated
  like `locked`), sent back in `group.resume` when recreating.
- Request kind list (`errors.ts`), reply map (`client.ts` near line 117)
  gain the three new request types.

### 5.4 React (`packages/react`, minor)

- `useFinished(): Finished` in a new `src/hooks/finished.ts`, exported
  from `index.ts`:
  `{ supported, enabled, pressed, count, setFinished: ActionState<[boolean], void>, setEnabled: ActionState<[boolean], void> }`.
  Selectors are narrow (`useStoreSelector`) so a count update does not
  re-render readers of other state. Same pattern as `useGroupLock()` in
  `src/hooks/leader.ts`.
- `usePosition().updatePosition(position, options?)` passes `options`
  through.
- `store.ts` adds `finishedEnabledChanged` to the forwarded events list.

### 5.5 Reader

- `apps/reader/src/group/use-finished.ts`: wraps `useFinished()`; adds
  `visible` (member: enabled and on the group's page, from the existing
  follow state; leader: enabled, `total > 0`, not previewing), the
  rate-limit note (cleared after `retryAfterMs` or the next success), the
  "Everyone has finished this page." rule (design section 6: once per
  round, after 1 s stable, not within 100 ms of a page announcement), and
  the member's "The leader turned off the finished button." announcement
  through the shared `announce`.
- Same-page rule: an update on the group's current page passes
  `keepFinished: true` (`use-group-repeat.ts` `send`); a page move
  (`GroupReading.tsx` page handler) does not. A small helper
  `keepFinishedFor(nextPage, groupPage)` in `apps/reader/src/group/position.ts`
  is used by both, so later same-page senders (#184 notes) get it right
  by calling it.

## 6. Files

Protocol (`packages/protocol`):

- `src/messages.ts`: `FinishedSetMessage`, `FinishedEnableMessage`,
  `FinishedDisableMessage`, `FinishedAckMessage`, `FinishedChangedMessage`,
  `FinishedCountMessage`; optional fields on `PositionUpdateMessage`,
  `GroupResumeMessage`, `GroupJoinedMessage`, `PositionUpdatedMessage`,
  `LeaderState`; unions.
- `src/schemas.ts`: the schemas, client union, server union.
- `src/index.ts`: exports.
- `test/schemas.test.ts`: new cases. `test/protocol-doc.test.ts` already
  enforces the doc tables (no change expected).

Server (`apps/sync-server`):

- `src/groups/group-store.ts`: `finished` on `GroupRecord`; helpers
  `finishedCount(record)` and `withoutFinished(record, pids)`.
- `src/groups/in-memory-group-store.ts`: copy `finished` like other fields.
- `src/storage/redis/document.ts`: encode/decode as in section 4.
- `src/groups/finished.ts` (new): `FinishedService` with `set()` (rate
  limit, lock, round check, patch, ack), the count coalescer (per-group
  last-sent time and one timer, `forget(group)` on end, `close()`).
- `src/groups/group-service.ts`: wire the service; `update()` resets
  unless `keepFinished`; `joinedMessage()` adds `finished`; `leaderState()`
  adds `finishedEnabled`; prune pids at the points listed in section 4;
  `recreate()` takes `finishedEnabled`; notify the coalescer after joins,
  detaches and leadership changes.
- `src/groups/session.ts`: `GroupActions.setFinished`,
  `GroupActions.setFinishedEnabled`.
- `src/lifecycle/leader-controls.ts`: `setFinishedEnabled()` beside
  `setLock()`.
- `src/lifecycle/leader-guard.ts`: `LeaderAction` gains `finished.enable`,
  `finished.disable`.
- `src/limits/constants.ts`: the four constants.
- `src/ws/connection.ts`: dispatch the three new types.
- `src/ws/error-messages.ts`: messages for the new request kinds if it
  keys by request (check the file's table).

Client (`packages/client`):

- `src/state.ts`, `src/client.ts`, `src/throttle.ts`, `src/leader-state.ts`,
  `src/token-store.ts`, `src/errors.ts`, `src/index.ts`, `README.md`.

React (`packages/react`):

- `src/hooks/finished.ts` (new), `src/hooks/group.ts` (`updatePosition`
  options), `src/store.ts`, `src/types.ts` (if the result type lives
  there), `src/index.ts`, `README.md`.

Reader (`apps/reader`):

- `src/group/use-finished.ts` (new).
- `src/components/group/FinishedControl.tsx` (new): `FinishedButton`,
  `FinishedCount`, `FinishedSwitch`.
- `src/components/group/finished.module.css` (new), reusing the switch
  look from `components/Flags.module.css`.
- `src/components/PageNav.tsx`: optional `extra?: ReactNode` slot between
  the progress bar and the buttons.
- `src/components/ReadingScreen.tsx`: one pass-through prop
  `navExtra?: ReactNode`.
- `src/group/GroupReading.tsx`: supplies `navExtra`; adds
  `<FinishedSwitch>` and the second `<FinishedCount>` in the `controls`
  fragment beside `<LockControl>`.
- `src/group/use-group-repeat.ts`: `keepFinished: true` in `send`.
- `src/group/position.ts`: `keepFinishedFor()` helper.
- `src/i18n/en.ts`, `src/i18n/he.ts`: the strings of design section 7
  (use the file's existing word for "leader" in Hebrew).
- `CHANGELOG.md`: Unreleased entry.

Docs and release:

- `docs/protocol.md`, `docs/operator-guide.md`, `docs/conventions.md`,
  `packages/client/README.md`, `packages/react/README.md`,
  `.changeset/finished-button.md` (minor for the fixed group).

### Shared files with the parallel stack (#183 -> #186 -> #184)

That stack edits `apps/reader/src/group/*` and the reading components.
Files **both** may touch, so a small merge is expected for whichever PR
lands second:

- `apps/reader/src/group/GroupReading.tsx` (here: the `navExtra` prop and
  two lines in `controls`),
- `apps/reader/src/components/ReadingScreen.tsx` (one prop) and
  `apps/reader/src/components/PageNav.tsx` (one slot),
- `apps/reader/src/i18n/en.ts`, `he.ts` (appended keys),
- `apps/reader/src/group/position.ts` (one helper),
- `apps/reader/CHANGELOG.md` (Unreleased list),
- `docs/conventions.md` (the "next free ADR number" line and a new row).

Flag for the orchestrator: if #184 sends leader-synced note state on the
group position (same page), it **must** pass `keepFinished: true`
(through `keepFinishedFor`), or opening a note would clear everyone's
finished flags. The group setting itself lives in the sync client's
group state, not in any reader group file the stack changes.

## 7. Docker impact

`Docker impact: none` (no Dockerfile, compose, env variable or port
change).

## 8. Docs impact

- `docs/protocol.md`: the new rows in Client messages and Server messages,
  the new optional fields, a short "Finished flags" note (reset rule,
  `keepFinished`, round, silent ignore, coalescing), and the
  `RATE_LIMITED` row mention of `finished.set`.
- `docs/operator-guide.md`: the limits table (finished presses per
  connection, switch per group, count interval), the "what Redis holds"
  list (finished flags of the current page, as participant IDs, in the
  position key), and the per-instance limits table.
- `packages/client/README.md`, `packages/react/README.md`: the methods,
  the event, the hook and the `keepFinished` option.
- `docs/conventions.md`: a row for ADR 0039 and the next free ADR number.
- `.changeset/finished-button.md` (minor) and
  `apps/reader/CHANGELOG.md` (Unreleased).

## 9. Risks and edge cases

- **Press racing a page move**: serialized by the group lock; the press
  carries `round`; a stale round changes nothing. Covered by a test that
  sends `position.update` and a stale `finished.set` back to back.
- **Same-page updates**: a leader client that forgets `keepFinished` only
  resets flags too often (safe direction). Throttle merge uses AND.
- **Lock load**: each press is one locked task. 100 members at the full
  rate is about 100 tasks per second for one group; in Redis mode each
  is a lease and a small `SET`. Leader `position.update` waits behind
  them in the lock queue. The per-connection limit is the only bound
  (Gate 1); the security review may ask for a per-group safety cap.
- **Several instances**: counts may be sent by more than one instance;
  each sends the value read under the lock, so the latest frame is
  correct. Coalescing is per instance (bound: instances x 4 per second).
- **Leader offline**: no count is delivered; the leader gets a fresh count
  after `group.resumed` / `leader.granted`.
- **Vice-leader** is a member: has a button, is counted.
- **Displaced leader** returns as a member: starts unpressed.
- **Old server** (1.0 / 1.1): `group.joined.finished` and
  `state.finishedEnabled` absent, so `finished` is `null` and the reader
  shows nothing.
- **Old clients** on a new server: new server messages are unknown types
  and ignored (client AC10); `finishedRound` is an unknown field.
- **Privacy**: no log lines for presses, counts or switch changes beyond
  the existing `info` events pattern without IDs (the switch may log
  `finished_enabled`/`finished_disabled` with namespace and `groupRef`
  only, like `group_locked`); nothing in metrics labels or error details.

## 10. Security-sensitive areas

Security-sensitive: yes

- New member-to-server message `finished.set` that accepts user input
  (`finished`, `round`): validation in `packages/protocol/src/schemas.ts`,
  handling in `apps/sync-server/src/groups/finished.ts`.
- Authorization: role checks for `finished.set` (members only) and
  `finished.enable`/`disable` (leader only, via `asLeader`), in
  `finished.ts` and `lifecycle/leader-controls.ts`.
- Rate limiting and coalescing (DoS of the group lock and of the leader's
  socket): `limits/constants.ts`, `finished.ts`.
- Group membership and per-member data: flags keyed by participant ID on
  the group record, pruning on every detach (`group-service.ts`), Redis
  encoding (`storage/redis/document.ts`).
- Privacy of members (anonymity, possibly minors): only counts reach the
  leader; nothing in logs (`logging/logger.ts` redaction tests).
- Client recovery data: `finishedEnabled` in `token-store.ts`
  (validated on read).
- No new dependency, no secret, no crypto change.

## 11. Implementer model

Implementer model: opus
Reason: security-sensitive protocol change across five packages, new
contracts, Redis encoding, a group-lock race rule and multi-instance
delivery; an open ADR.

## 12. Test plan

Server (`apps/sync-server/test`, Vitest; `.redis.test.ts` needs
`SYNC_TEST_REDIS_URL`):

| Test | Covers (spec) |
|---|---|
| `finished.int.test.ts` (new): member press/unpress, ack values, leader count, count hidden data (only two numbers, no IDs in any leader frame) | Member button, Leader count, Privacy |
| same: `position.update` resets (count `0/T`, `finishedRound` raised); `keepFinished: true` keeps; returning to a page starts at 0 | Reset on page change |
| same: stale-round press after a page move changes nothing | race rule |
| same: member disconnect removes the flag and lowers `total`; resume is unpressed; late joiner unpressed and counted; leader resume and handoff get the current count | Disconnect / reconnect |
| same: enable/disable: default on, off clears flags, members get `finished.changed`, a press while off gets `finished.ack false` and no count; setting kept over handoff and leader resume; `finishedEnabled` honoured on recreation | Leader on/off switch |
| same: 11th press in 10 s gets `RATE_LIMITED` with `retryAfterMs`; leader `finished.set` gets `NOT_ALLOWED`; groupless/parked/pending get `NOT_IN_GROUP`; member enable gets `NOT_LEADER`; switch limit 10 per minute | Abuse limits |
| same (manual scheduler): a burst of presses gives one immediate count and one trailing count per 250 ms with the final value | count bounded |
| `roles-matrix.int.test.ts`: add `finished.enable`/`disable` to `ACTIONS` | roles |
| `contracts/state.ts` (both stores): `finished` round-trips through `patch`; defaults on create | data model |
| `redis-stored-values.redis.test.ts`, `redis-privacy.redis.test.ts`: old values without the fields decode; flags only in the position key, with the TTL, gone with the group | Privacy |
| `multi-delivery.redis.test.ts` or new `finished.redis.test.ts`: member on instance B, leader on A: count and reset across instances | multi-instance |
| `logger-redaction.test.ts` / `privacy.int.test.ts`: no pid, flag or count in any log line during a full press/reset/disconnect run | Privacy |

Protocol, client, React:

- `packages/protocol/test/schemas.test.ts`: valid and invalid frames for
  the new messages (`round` negative, non-integer, missing; extra fields
  ignored), optional fields.
- `packages/client/test`: `client.finished.test.ts` (new, fake server):
  optimistic press, ack wins, revert on `RATE_LIMITED`, local errors,
  reset on `finishedRound`, `finished.changed`, leader count, recovery
  field; `throttle.test.ts`: the AND merge of `keepFinished`.
- `packages/client/test/integration/finished.int.test.ts` (new, real
  server): end to end press, count, reset, switch.
- `packages/react/test`: `useFinished()` states and actions.

Reader (`apps/reader/test`, jsdom + Testing Library):

- `finished.test.tsx` (new): member button unpressed / pressed /
  sending / offline / rate limited note / hidden off the group's page /
  hidden when off with the announcement; leader count hidden at total 0,
  `n/t`, all-finished check and single announcement, hidden while
  previewing; the switch (role, state, pending, error); second count in
  the Group sheet; RTL text with `<bdi>`.
- `page-nav.test.tsx`: the `extra` slot renders only with content.
- `group-repeat.test.tsx`: repeat-count updates pass `keepFinished: true`;
  a page move does not.
- `i18n.test.ts`: the new keys exist in both languages (existing parity
  test).

Local checks (GitHub Actions is billing-blocked): run `RELEASING.md`
step 2 with `MODE=check`, `REF=feat/185-finished-button` and `M=<head
sha>`; it runs, in `node:24` with a `redis:7.2.17-alpine` sidecar
(`SYNC_TEST_REDIS_URL` set), `pnpm install --frozen-lockfile`,
`pnpm audit --audit-level=high`, `pnpm lint`, `pnpm typecheck`,
`pnpm test`, `pnpm build`, `pnpm smoke`. While iterating:
`pnpm --filter @mosherw/sync-system-server test -- finished` and the
same per package.

## 13. Implementation chunks

1. `docs(adr): accept 0039 finished flags on the group` (status Accepted,
   row and next free number in `docs/conventions.md`; record any Gate 2
   choice).
2. `feat(protocol): add finished messages and fields`
   (messages, schemas, exports, schema tests).
3. `feat(server): keep finished flags on the group record`
   (record field, memory store, Redis encoding, contract and stored-value
   tests, pruning helpers).
4. `feat(server): handle finished.set with a per-connection limit`
   (`finished.ts`, dispatch, role checks, round rule, constants).
5. `feat(server): reset finished flags on page moves`
   (`keepFinished`, `finishedRound`, prune on detach/attach/leadership,
   `group.joined.finished`).
6. `feat(server): add the leader finished switch`
   (`finished.enable`/`disable`, `LeaderState.finishedEnabled`,
   recreation, roles matrix).
7. `feat(server): send coalesced finished counts to the leader`
   (coalescer, sends on lead gain, multi-instance test, privacy tests).
8. `feat(client): expose finished state and actions`
   (state, methods, event, throttle merge, recovery, unit and integration
   tests).
9. `feat(react): add the useFinished hook` (hook, `updatePosition`
   options, tests).
10. `feat(reader): add the finished button and leader count`
    (`use-finished.ts`, `FinishedControl.tsx`, CSS, `PageNav` slot,
    `ReadingScreen` prop, i18n, tests).
11. `feat(reader): add the leader finished switch and keep flags on same-page updates`
    (switch and second count in `controls`, `keepFinishedFor`,
    `use-group-repeat.ts`, tests).
12. `chore(release): add a minor changeset for the finished button`
    (`.changeset/finished-button.md`, reader `CHANGELOG.md`).
13. `docs(protocol): document the finished messages and limits`
    (`docs/protocol.md`, `docs/operator-guide.md`, client and React
    READMEs).
