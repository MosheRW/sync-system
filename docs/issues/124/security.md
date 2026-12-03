# Security review (plan): #124 verse repeat counter, synced to the group

Reviewed: [architecture.md](architecture.md) (commit be2a3d0),
[ADR 0032](../../decisions/0032-verse-repeat-counts-on-the-group-position.md)
(Proposed), [spec.md](spec.md), [design.md](design.md),
[#123 security.md](../123/security.md), ADRs 0027, 0028, 0009, and the code
the plan relies on (read only): `packages/protocol/src/schemas.ts`
(`opaqueValue`), `apps/sync-server/src/groups/group-service.ts` (`asLeader`,
`update`, `sizeError`, `recreate`), `apps/sync-server/src/logging/logger.ts`
(`SENSITIVE_LOG_KEYS`), `apps/sync-server/src/config/env.ts`,
`packages/client/src/client.ts` (`updatePosition`, `#checkPayload`),
`packages/client/src/token-store.ts` (recovery data), `packages/client/src/preview.ts`,
`packages/react/src/hooks/group.ts`, and in `apps/reader`:
`group/position.ts`, `group/GroupReading.tsx`, `group/use-follow.ts`,
`group/use-preview-mode.ts`, `group/use-leadership-flow.ts`,
`content/parse.ts` (`isPlainObject`), `content/schema-v2.ts`,
`content/limits.ts`, `i18n/index.tsx` (`format`).

**Verdict: PASS**: critical 0, high 0, medium 1, low 5. The plan treats the
counts as untrusted wire data and gives a strict two-step decoder; the
server's leader-only gate, size check and rate limit already cover the new
payload; no server, protocol, client package, dependency, CSP or secret
change is needed. The required controls below are part of the plan.

## Server and protocol: verified, no change needed

- `position.update`, `group.create.position`, `group.resume.position` and the
  relayed positions are `opaqueValue` (`z.custom`, value passed through,
  never rebuilt), so a v2 object needs no schema change.
- `GroupService.update` runs in `asLeader`: under the group lock it re-reads
  the record and calls `authorizeLeader` against `record.leaderId` before the
  task, so a member, the vice, a parked session or a demoted leader racing a
  handoff gets `NOT_LEADER` and nothing is stored or relayed. Then
  `sizeError('position', …, app.maxMessageBytes)` (UTF-8 JSON length), then
  the per-group rate limit (`maxLeaderUpdatesPerSecond`, ceiling 10), then
  store and relay to members only.
- Inbound frames are also limited per connection (`MAX_INBOUND_MESSAGES_PER_SECOND`
  20, burst 40) and by `maxPayload`. The reader's `leaderActivity()` is a
  local state reset (no network message), and `updatePosition` is coalesced
  by the client throttle, so rapid tapping cannot trip the flood close.
- Recreation from a recovery position (`group.resume`, status
  `recoverable`) is size-checked and rate-limited; the position then reaches
  members through the same decoder, so tampered recovery data is no new
  capability.
- `position` is in `SENSITIVE_LOG_KEYS`; the server never logs it.
- The client checks the payload size against the app's limit before sending
  and the React hook (`usePosition().updatePosition`) catches the core's
  synchronous throws and returns an `ActionResult` (no React crash).

## Assets and trust boundaries

- **Assets:** the integrity of what every member sees (page and counts); the
  availability of members' tabs (CPU, screen-reader output); the leader's
  role (only the leader moves shared state); the reader's privacy (Q6: counts
  not kept on the device); v1 bytes and fingerprints of existing books.
- **Boundary 1, the group to the reader:** every position (`group.joined`,
  `group.resumed`, `position.updated`, the client snapshot) is untrusted: any
  leader (or a modified client in the leader's seat) can send any JSON value
  up to `maxMessageBytes` (ceiling 16 KiB) and depth 64.
- **Boundary 2, the content file to the app:** the new `repeat` field and the
  counted-verse table derived from it (`?src` files are fully untrusted).
- **Boundary 3, `sessionStorage` to the app:** the sync client's leader
  recovery data now includes counts (A4); same-origin script can rewrite it,
  and it goes back to the server on recreation.

## Threats (STRIDE, brief)

| Threat | Who / how | Plan's answer |
|---|---|---|
| Elevation (member writes counts) | A member, the vice or a previewing leader sends counts | Server `asLeader` (`NOT_LEADER`), reader never calls `updatePosition` outside `leading` (A1, Q1) |
| Tampering (prototype / type confusion) | Leader sends `{"__proto__":…}`, `counts` as an object with `length`, holey or huge arrays, strings, floats, `-0`, `1e999` | Exact own keys, `isPlainObject`, `Array.isArray`, length cap before iteration, `Number.isInteger` + range per entry, no wire value as an object key (numeric `Map` keys) |
| Tampering (counts for another book) | Leader with a different version, or crafted values above `N` | Step 2: `counts.length === table.length`, `counts[k] <= N(k)`, all-or-nothing |
| DoS (CPU / memory) | Max-size position, rapid updates | O(256) decode, server size and rate limits, client coalescing |
| DoS (assistive tech) | Leader flips counts to flood the screen reader | Remote throttle 1/s, latest wins, nothing off-page or on first counts (A5) |
| DoS (self) | Reconcile effect resends forever after a refused or thrown send | Finding M1 |
| Spoofing (UI) | Badge shows a value the leader never meant (`-0`, stale counts after reset under B2) | Findings L1, L3 |
| Repudiation / integrity | A demoted leader's offline taps overwrite the new leader's counts | Server rejects; plan drops them on demotion; control C7 tests the ordering |
| Information disclosure | Counts in logs, URLs, metadata, `localStorage`; counts in per-tab recovery data (A4) | Control C9; finding L2 (user decision) |
| Injection | Verse label in badge names and announcements | React text or `aria-label` string only; `format()` uses a replacer function, single pass (no `$&` expansion, no re-expansion of `{…}` in a label) |

## Findings in the plan

No critical or high findings. Advisories:

| # | Severity | Location | Issue (attack scenario) | Fix |
|---|---|---|---|---|
| M1 | Medium | architecture.md 3.5 "Reconcile", 6.1 ("If `updatePosition` returns `MESSAGE_TOO_LARGE`") | The reconcile effect sends whenever `leaderCounts` differ from the decoded group counts. `updatePosition` (React hook) does not return the core error code, it returns `ActionResult` and sets an `error` state; the snapshot is only updated on a successful local check. If the effect's dependencies include anything that changes on failure (the hook's result object, `error`, a fresh `encodePosition` object, an inline array), a refused send (size limit below 1315 bytes on an operator's app, `NOT_LEADER` in a role race, `NOT_CONNECTED`) re-renders and re-fires the effect: a tight render/send loop that hangs the leader's tab and burns the group's rate budget. A small `maxMessageBytes` is an operator setting, not an attacker, so this is robustness, but the loop is easy to build by accident. | Reconcile is an effect on stable primitive inputs only (`canUpdate`, the identity of the snapshot's `position`, `seededFor`, a numeric counts version); it sends **at most once per change of those inputs**, never from render; a failed send sets a local `failedFor` marker (the counts version) and is not retried until the inputs change (next tap, reconnect, role change). `MESSAGE_TOO_LARGE` keeps the badge pending and shows nothing else. Test: a fake `updatePosition` that always fails is called exactly once per tap / per reconnect. Correct the plan text: the hook returns `ActionResult` (`error.code`), it never throws. |
| L1 | Low | ADR 0032 "Structure" (entries "an integer 0-1000") | JSON `-0` parses to `-0`; `Number.isInteger(-0)` is true and `0 <= -0` is true, so it passes, and `Intl.NumberFormat().format(-0)` renders "-0", so a leader can make badges and names read "-0/7". `===` comparisons treat it as 0, so it is cosmetic. | In step 1 refuse `Object.is(x, -0)` or normalize (`x === 0 ? 0 : x`) into the fresh decoded array; test it. |
| L2 | Low (privacy) | architecture.md A4, spec Q6 | Q6 (Gate 1) says counts "are not stored on the device". With the counts inside the position, the sync client writes them to `sessionStorage` as leader recovery data (ADR 0009), per tab, until the token is removed (leave, end, expiry). It holds integers only, no names or text, next to a page index already stored there, and only on the leader's tab. A person with access to the unlocked browser could learn how many times a refrain was recited in the current session. Avoiding it needs a `packages/client` change (opt-out of recovery data or a filter), which loses recovery of counts after a server restart without Redis. | **Gate 2 user decision.** Recommended: accept A4 as a documented exception to Q6 (README "Reloads, phone locks and storage": what the client keeps per tab and when it is removed). The reader itself must store nothing (C9). |
| L3 | Low (integrity) | ADR 0032 option B2 | Under B2 ("v1 while every count is 0") a reset that brings every count back to 0 is sent as v1, and a v1 position "leaves the counts as they were", so members keep showing the old counts while the leader sees zeros (members can't detect it). B2 also changes the wire shape mid-session, which makes the decoder's state harder to reason about. B1 has neither problem. | **Gate 2 user decision (ADR 0032 B).** Security recommends B1. If B2 is chosen, the ADR must say that once any count was above 0 the leader keeps sending v2 for the rest of the group (and a test for reset-all). |
| L4 | Low | architecture.md 3.1 (`pageIndex * 1000 + blockIndex`) | The key relies on `blocksPerPage <= 1000`. If a later schema raises the block cap, two verses share a key and one badge shows another verse's count (no exploit, silent wrong state). | Build the multiplier from `CONTENT_LIMITS.blocksPerPage` (and the v2 limit if different), with a test that asserts `multiplier > max blockIndex` and `pages * multiplier <= Number.MAX_SAFE_INTEGER`; or use a nested `Map`/array per page. |
| L5 | Low | architecture.md 6.1, README | A server app with `maxMessageBytes` below 1315 bytes refuses every position of a counted book, including page moves and `group.create` with an initial position, so the group can't be created or can't follow pages for that book (availability on a misconfigured operator, not an attack). | README states the 1400-byte minimum (planned); the create path shows the existing payload error mapping rather than a generic failure (check `leaderActionError` / create error key covers `MESSAGE_TOO_LARGE`); test with a fake client that refuses the size. |

## Required controls (part of the plan)

- **C1 One decoder.** `decodeGroupPosition(value, pageCount, table)` is the
  only parser of a wire position. `decodePosition` (used by `use-follow`,
  `use-preview-mode`, the resume path in `GroupReading`) is implemented as
  step 1 of the same code and returns only the page, so a v2 position with a
  malformed `counts` never moves the page anywhere (step 1 failure means no
  move, no prompt, no error, exactly as today for an unknown shape).
- **C2 Step 1 (structure)**, in this order, with no early property access
  before the checks: `isPlainObject` (prototype is `Object.prototype`);
  `Object.keys(value).length` equals 2 (v1) or 3 (v2) and every expected key
  `Object.hasOwn` (a JSON-parsed `"__proto__"` own key fails the count);
  `v === 1 || v === 2` and the key set matches `v`; `pageIndex` a safe
  integer in `[0, pageCount)`; for v2 `Array.isArray(counts)`, `1 <= length
  <= 256` checked **before** any iteration, then a `for` loop over
  `0..length-1` (no `in`, `forEach`, `every` on holes, or spread of the wire
  array) with `Number.isInteger(x) && x >= 0 && x <= 1000` and `-0` handled
  (L1). The decoder returns a **fresh** frozen array; the wire array is never
  kept or mutated.
- **C3 Step 2 (book)**: `counts.length === table.length` and every
  `counts[k] <= table[k].total`; otherwise the page is followed and the counts
  are ignored as a whole (last good counts stay; never partly applied). A
  book without counted verses (`table.length === 0`) ignores counts from any
  v2 position.
- **C4 No wire value as a key, path or markup.** Counts are read by numeric
  index only; lookups use numeric `Map` keys built from validated indices
  (L4). Counts reach the DOM only as numbers formatted by `format()`/`Intl`
  in React text children or in accessible-name strings; never in `id`,
  `class`, `style`, CSS custom properties, `data-*`, `href` or a selector.
  The verse label may appear in an `aria-label`/accessible-name string (an
  explicit, safe exception to #123 C8); nothing else from the file goes into
  attributes.
- **C5 Encoder.** `encodePosition` builds a fresh object with exactly
  `{v,pageIndex}` or `{v,pageIndex,counts}` and a fresh copy of the counts;
  counts are integers clamped to `[0, N]` by `repeat/counts.ts` before they
  are encoded; leader counts are immutable arrays (never mutated in place,
  because the client keeps the passed object as the snapshot position and in
  recovery data). A book without counted verses produces byte-identical v1
  (test).
- **C6 Only the leader sends.** `updatePosition` for counts is called only
  when `leading` (role `leader`, status `active`/`rejoining`, not
  previewing, `canUpdate` for the actual send). Members', the vice's and a
  previewing leader's badges are not buttons and have no handlers. Preview
  start/move never send (existing #25 rule); "Bring the group here" sends
  the current counts.
- **C7 Leader changes.** `seededFor` is cleared and pending taps dropped as
  soon as the snapshot shows the role is not `leader` (including a
  `group.resumed` that resumes this tab as a member after a handoff during
  the outage) **before** any reconcile can run in that render; on becoming
  leader the counts are seeded from the group's decoded counts. Tests: a
  leader with offline taps that resumes as a member sends nothing; a member
  promoted by handoff or take-back continues from the group's counts and does
  not send its stale local counts.
- **C8 Bounded sends (M1).** At most one send per change of the reconcile
  inputs; failures don't retrigger; no send from render; test with an
  always-failing `updatePosition`.
- **C9 Counts stay in the group.** The reader writes no counts to
  `localStorage`, `sessionStorage` (other than what the sync client does
  itself, A4), a URL, query, hash, `history.state`, group metadata,
  `console.*`, error details or telemetry. The boundaries test and the
  `group-logging` test still pass; add a grep-style test for the new modules
  if the boundaries test doesn't already cover them.
- **C10 Announcements bounded.** Remote announcements go through
  `createRemoteAnnouncer` (max one per 1000 ms, latest wins, completion
  kept); its timer is cleared on unmount and on leaving the group; nothing is
  announced for the first counts after join, resume or reconnect or for
  verses off the current page; own taps ignore held keys (`event.repeat`).
- **C11 Content field.** `repeat` is `z.number().int().min(2).max(1000)` with
  no `.default()`, `.transform()`, `.catch()`, `.preprocess()` or `z.coerce`
  (#123 C3 stays); verse-only through the per-type rules (refused as an
  unknown field on other block types; `__proto__`-style keys still refused);
  the 256 cap is counted in `checkV2Rules` on the already parsed document
  (never throws, #123 C5), reported as `too-many` with the path of the 257th;
  tests at 2, 1000, 1, 1001, 2.5, `"3"`, `null`, `true`, 256 and 257 counted
  verses.
- **C12 Fingerprints.** v1 sample fingerprints and `verses-he.json`'s
  fingerprint are pinned before the schema change and unchanged at the end of
  the PR; `repeat` changes the fingerprint; the fingerprint test hashes the
  raw and the validated value and expects equality.
- **C13 Sizes.** A test computes the UTF-8 length of the largest v2 position
  (`pageIndex` 4999, 256 x 1000) and asserts 1315 bytes; the reader README
  states the 1400-byte minimum `maxMessageBytes` for counted books (L5).
- **C14 No server, protocol or package change.** The diff touches no file
  under `apps/sync-server`, `packages/*`, any `package.json`, the lockfile,
  the CSP or Trusted Types setup.
- **C15 Docs.** README documents the position v1/v2 contract, the 256 cap,
  the size minimum, and (if L2 is accepted) what the sync client keeps per
  tab; ADR 0032 records the Gate 2 choices (A and B) and the accepted Q6
  exception.

## Gate 2 decisions for the user

- **ADR 0032 B1 vs B2:** security recommends **B1** (L3).
- **A4 / Q6 exception:** accept counts in the sync client's per-tab recovery
  data (recommended, documented) or require a client package change (L2).
- M1, L1, L4, L5 need no decision: the fixes are part of C2, C8 and C13.

## What I will check in code mode

- gitleaks over the PR commits, semgrep on the changed files, `pnpm audit`
  (no dependency change expected; any `package.json` or lockfile change is a
  finding unless justified).
- `group/position.ts`: one decoder, check order, length before iteration,
  `-0`, fresh output, exact encoder keys, v1 byte identity; `position.test.ts`
  covers every case in AC10 plus `-0`, a 10 000-entry array, an array-like
  object, nested arrays and a JSON-parsed `"__proto__"` key.
- `use-group-repeat.ts` and `GroupReading.tsx`: who can send, reconcile
  inputs and dependencies (C8), demotion ordering (C7), preview read-only,
  every `updatePosition` result handled.
- `announce-throttle.ts`: rate, completion rule, timer cleanup.
- `RepeatCounter.tsx`, `VerseBlock.tsx`: no HTML sinks, no file or wire value
  in attributes other than the accessible-name string, no inline styles,
  held keys ignored.
- `schema-v2.ts`, `limits.ts`: strict field, cap in `checkV2Rules`, never
  throws; fingerprint pins unchanged.
- Diff grep for `localStorage`, `sessionStorage`, `console.`,
  `URLSearchParams`, `history.`, `location`, metadata construction, so no
  count leaves the group channel; no change under `apps/sync-server` or
  `packages/*`.
