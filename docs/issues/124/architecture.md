# Architecture: #124 feat(reader): repeat counter for verses recited several times

Inputs: [`spec.md`](spec.md) (Gate 1 approved 2026-12-03, Q1-Q9 as
recommended), [`design.md`](design.md) (sections 12 and 13),
[#123 architecture](../123/architecture.md),
[ADR 0028](../../decisions/0028-content-schema-v2-verses-and-flags.md),
[ADR 0004](../../decisions/0004-content-schema-v1-and-fingerprint.md),
[ADR 0009](../../decisions/0009-reader-group-session-storage.md).
Stacked on #123 (PR #130, `feat/123-verse-display`); #125
(`feat/125-verse-authoring-aid`) is stacked on this branch and uses the
`repeat` field contract below. Merge bottom-up.

## 1. Repo layout

- Layout: **monorepo** (pnpm workspace, `apps/*`, `packages/*`), no
  submodules (`git submodule status` is empty), one branch and one PR.
- Touched: `apps/reader` only (source, tests, e2e, samples, README,
  CHANGELOG) and root docs (`docs/conventions.md`,
  `docs/integration-guide.md`, `docs/decisions/0032-*`).
- Not touched: `apps/sync-server`, `packages/protocol`, `packages/client`,
  `packages/react`, any `package.json`, the lockfile, `.changeset/`.
- Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test` (root), and
  `pnpm --filter @mosherw/sync-system-reader test:e2e` (Playwright, with the
  real sync server started by the e2e global setup).

### Verified: no server or protocol change (AC12)

- `packages/protocol/src/schemas.ts`: `position.update.position`,
  `group.create.position`, `group.resume.position`, and the `position` in
  `group.joined` / `group.resumed` / `position.updated` are `opaqueValue`
  (`z.custom`, never rebuilt).
- `apps/sync-server/src/groups/group-service.ts` `update()`: leader check,
  `sizeError('position', ..., app.maxMessageBytes)`, rate limit
  (`maxLeaderUpdatesPerSecond`, default 5), store, relay to members. The
  frame depth is capped at 64 (`MAX_JSON_DEPTH`); the v2 position has depth 2.
- `packages/client` `updatePosition`: throws `NOT_CONNECTED` while the
  connection is down (so the reader must queue offline taps itself), sets
  the snapshot's `group.position` at once, saves it as leader recovery data,
  and coalesces faster calls (trailing send, `PositionThrottle`).
- The vice-leader has no position powers (`vice.set` only names the
  successor), so the vice is read-only like any member (Q1).

## 2. Decisions

- **ADR [0032](../../decisions/0032-verse-repeat-counts-on-the-group-position.md)
  (Proposed): verse `repeat` field and group position v2.** Recommended:
  A1 (dense `counts` array indexed by counted-verse ordinal in document
  order) and B1 (version keyed by the book: books without `repeat` keep
  sending exactly v1; books with `repeat` always send v2; new readers
  accept both). Trade-off: B1 never changes behaviour for existing books
  or mid-session; the only reader that stops following is a #123-only
  build following a *different version* of a counted book after "Follow
  anyway" (a 1.0.0 reader is already blocked by the v2 content check).
  The runner-up B2 (v1 until the first tap) keeps that one case following
  until the first tap, then stops it silently.

### Defaults for Gate 2 (the user may veto)

From design.md section 13, kept as the plan's defaults:

- **D1** Reset asks for confirmation in a group only; solo resets at once.
- **D2** A member's badge is plain text (`<span>`), not a disabled button.
- **D3** Solo behaves as the leader: interactive, local, Reset; count starts
  at 0 on every load.
- **D4** The badge wraps below the verse, at the inline start, when the
  line is too narrow (flex wrap decides).
- **D5** A browsing member (and the leader's private preview, see A1) sees
  the group's current counts, read-only.

Added by this plan:

- **A1 Leader preview is read-only.** While the leader previews (#25), the
  badges show the group's counts read-only (member look) and can't be
  tapped: a preview never sends (AC13). "Bring the group here" sends the
  previewed page with the current counts.
- **A2 Counts carry across group start and exit.** Creating a group starts
  it with the creator's solo counts. Leaving or the end of the group keeps
  the last shown counts as local solo counts (no jump to 0). Joining as a
  member replaces local counts with the group's.
- **A3 "Pending" means not yet handed to a connected client** (design 5.1
  says "not acknowledged"). The client library doesn't expose
  `position.ack` to the app; adding that is a `packages/client` and
  `packages/react` change (and a release). The reader shows the marker
  while its counts differ from the group position the client holds;
  after every reconnect it compares again and re-sends, which also covers
  an update lost in flight.
- **A4 Counts are in the sync client's per-tab recovery data.** Q6 says
  counts are not stored on the device. The client already keeps the
  leader's latest position (now with counts) in `sessionStorage` as
  recovery data for a server restart (ADR 0009, #5 AC34), removed with the
  group token. The reader itself stores nothing. Integers only, no names.
- **A5 Remote announcements only for verses on the page being viewed.**
  The `{verse}` name is page-relative ("verse 3"), so a change to a verse
  on another page isn't announced; the badge still updates.

## 3. Approach

One counts model, three sources:

```
                 counts: number[] | null   (index = counted-verse ordinal)
 solo            local state in ReadingScreen (useRepeatCounts)
 group member    decoded from the group position (client snapshot)
 group leader    local "leader truth", seeded from the group, sent on change
```

1. **Content.** `repeat` (2-1000) is a verse-only field in schema v2,
   validated in the structure step; `checkV2Rules` counts the verses with
   `repeat` and refuses the 257th (`too-many`). `content/repeat.ts`
   builds, once per loaded document, the counted-verse table: ordinal,
   page index, block index, `N`, and the verse's 1-based order among the
   page's verse blocks (for "verse n"). Lookups use a `Map<number, number>`
   keyed by `pageIndex * 1000 + blockIndex` (blocksPerPage <= 1000): no
   wire value is ever an object key.
2. **Wire.** `group/position.ts`: `encodePosition(pageIndex, counts)` sends
   v1 when the book has no counted verse (`counts === null`), else v2.
   `decodeGroupPosition(value, pageCount, table)` returns
   `{ pageIndex, counts: number[] | null }` or `null` (ADR 0032 two-step
   check). `decodePosition` stays (returns the page only) for the existing
   call sites and accepts v1 and v2.
3. **Pure counter logic** (`repeat/counts.ts`): `tap(counts, k, table)`
   (+1, clamped at `N`, no-op at `N`), `reset(counts, k)`, `sameCounts`,
   `zeros(table)`. Never below 0, never above `N` (AC4, AC16).
4. **Solo** (`repeat/use-repeat-counts.ts`): `useState` in `ReadingScreen`,
   zeros on load, not persisted (AC5); survives page turns because it
   lives above the page (AC7). Announces own taps via ReadingScreen's
   existing polite region.
5. **Group** (`group/use-group-repeat.ts`, used by `GroupReadingOn`):
   - `leading` = group `status` is `active` or `rejoining` and `role` is
     `leader` (so a dropped leader keeps counting offline), and not
     previewing (A1).
   - **Member / vice / previewing leader:** shown counts = the last good
     decoded counts of `position.position`; `null` (unknown) until a
     position with valid counts arrives: badges aren't rendered while
     unknown (design F3.3, no `0/N` flash). An invalid position or
     invalid counts keep the last good value (AC10).
   - **Leader:** local `leaderCounts` plus `seededFor: groupId | null`.
     On becoming leader of a group (create, handoff, take back, resume
     after reload) the local counts are seeded once from the group's
     decoded counts (zeros if unknown) (AC14). `seededFor` is cleared only
     when the role becomes member or the group changes or ends, never on
     `rejoining`.
   - **Tap (leader):** update `leaderCounts`; if `position.canUpdate`, call
     `position.updatePosition(encodePosition(groupPage, leaderCounts))` and
     `leaderActivity()`; else keep them local (Q4). `groupPage` = decoded
     group page, falling back to the leader's own page.
   - **Reconcile:** an effect on `[canUpdate, groupPosition, seededFor]`:
     when leading, seeded and `canUpdate`, and `leaderCounts` differ from
     the decoded group counts, send them (last write wins). This flushes
     offline taps and re-sends an update the server never stored after a
     resume (the server's position wins in `group.resumed`).
   - **Pending** (design 5.1) = leading and `leaderCounts` differ from the
     decoded group counts (A3).
   - **Demotion** with pending taps: dropped; the new leader's counts win.
   - Every other leader send uses the same encoder with the current
     leader counts: page moves (`pageChanged`), `group.create`
     (`submitCreate`, solo counts, A2) and preview `start`/`move`
     (`use-preview-mode.ts` gets a `counts()` accessor), so a counted book
     never sends v1.
6. **Reset in a group** opens the existing `ConfirmDialog`
   (`tone="primary"`), focus back to the badge on close (D1).
7. **Announcements.** Own taps: immediate (`repeatAnnounceCount`,
   `repeatAnnounceDone`, `repeatAnnounceReset`). Remote changes: a pure
   throttle `repeat/announce-throttle.ts` (`createRemoteAnnouncer(now,
   schedule)`) in the group path, at most one message per 1000 ms,
   latest wins, a pending completion is never replaced by a non-completion
   and is spoken first; no announcement for the first counts after a
   join, resume or reconnect, nor for verses off the current page (A5).
   Output goes to the existing `announce` (polite region).
8. **UI.** `RepeatCounter` (new, presentational): props `count`, `total`,
   `mode: 'interactive' | 'readonly'`, `pending`, `verseName`, `onCount?`,
   `onReset?`. `VerseBlock` wraps the `<p>` and the counter in a
   `VerseRow` only when the verse has `repeat` and counts are known;
   verses without `repeat` render exactly as in #123. A `RepeatView`
   object (`countFor(pageIndex, blockIndex)`, `mode`, `pending`, handlers)
   travels `ReadingScreen` -> `PageView` -> `ContentBlock` -> `VerseBlock`
   as one optional prop. Held keys are ignored (`event.repeat` on Enter
   and Space), `touch-action: manipulation`, done is `aria-disabled`, the
   fraction is a `dir="ltr"` isolate, the reset arrow mirrors under
   `[dir=rtl]`. Arrow keys on the badge don't turn pages (check
   `navigation/input-map.ts` treats a focused button like other controls;
   add a test).

Rejected, briefly:

- Any member taps (needs a new server message): out of scope (Q1).
- Counts in group metadata: metadata is set at create/resume, not live.
- A client-package change to expose acks for "pending": a release of
  `packages/client`/`react` for a cosmetic difference (A3).
- Storing solo counts: Q6/AC5 say no.

## 4. Files

Create:

| Path | What |
|---|---|
| `apps/reader/src/content/repeat.ts` | Counted-verse table for a document (ordinal, page, block, `N`, verse order on page), `Map` lookups, pure |
| `apps/reader/src/repeat/counts.ts` | Pure tap / reset / compare / zeros, clamped to `[0, N]` |
| `apps/reader/src/repeat/use-repeat-counts.ts` | Solo counts hook (in memory) |
| `apps/reader/src/repeat/announce-throttle.ts` | Remote-change announcer: 1 s, latest wins, completion kept |
| `apps/reader/src/group/use-group-repeat.ts` | Group counts: member decode, leader seed / tap / reconcile / pending, preview read-only |
| `apps/reader/src/components/RepeatCounter.tsx` | Badge (button or span), Reset, names, icons |
| `apps/reader/src/components/RepeatCounter.module.css` | `VerseRow`, badge, Reset, done, pending marker; tokens and logical properties only |
| `apps/reader/content/samples/repeat-he.json` | Schema v2 sample, `contentId "samples/repeat-he"`, Hebrew Psalm 136 only (public domain): two pages, two counted verses (e.g. the refrain with `repeat: 3`, one with `repeat: 7`), one labelled |
| `apps/reader/test/repeat-table.test.ts` | Ordinals, flags don't shift them, lookups |
| `apps/reader/test/repeat-counts.test.ts` | Clamp, no wrap, reset |
| `apps/reader/test/repeat-announce.test.ts` | Throttle with fake timers |
| `apps/reader/test/repeat-counter.test.tsx` | Component |
| `apps/reader/test/group-repeat.test.tsx` | Group behaviour with the existing fake sync client helpers |
| `apps/reader/e2e/repeat.spec.ts` | Two- and three-member e2e |

Modify:

| Path | What |
|---|---|
| `apps/reader/src/content/limits.ts` | `CONTENT_LIMITS_V2.repeatMin 2`, `repeatMax 1000`, `countedVerses 256` |
| `apps/reader/src/content/schema-v2.ts` | `repeat` in `blockSchemaV2` (`z.number().int().min(2).max(1000).optional()`), in `VERSE_FIELDS`, in `VerseBlockV2`; `checkV2Rules` refuses the 257th counted verse (`too-many`, add it to `V2RuleIssue['code']`) |
| `apps/reader/src/content/parse.ts` | Only if needed to map the `too-many` rule issue and the `repeat` error messages |
| `apps/reader/src/group/position.ts` | v2 encode/decode per ADR 0032; `decodeGroupPosition`; `MAX_POSITION_COUNTS = 256`; doc comment |
| `apps/reader/src/group/use-preview-mode.ts` | Encode preview positions with the current counts |
| `apps/reader/src/group/GroupReading.tsx` | Use `useGroupRepeat`; encoder with counts in `pageChanged`, `submitCreate`; pass `repeat` to `ReadingScreen`; group reset `ConfirmDialog`; remote announcer |
| `apps/reader/src/components/ReadingScreen.tsx` | Optional `repeat` prop; solo default via `useRepeatCounts`; own-tap announcements; pass to `PageView` |
| `apps/reader/src/components/ContentBlock.tsx` | Thread `repeat` and `pageIndex` through `PageView` and `ContentBlock` |
| `apps/reader/src/components/VerseBlock.tsx` | `VerseRow` with `RepeatCounter` when `block.repeat` and counts known |
| `apps/reader/src/i18n/en.ts`, `he.ts` | The `repeat*` keys of design section 7 (Hebrew "המוביל" for leader, as elsewhere) |
| `apps/reader/test/content-schema-v2.test.ts` | `repeat` cases |
| `apps/reader/test/fingerprint.node.test.ts` (or the existing fingerprint test) | `repeat` changes the fingerprint; key order and whitespace don't |
| `apps/reader/test/samples-fingerprint.node.test.ts` | Pin `verses-he.json`'s current fingerprint (computed before chunk 2) to prove #123 samples are unchanged |
| `apps/reader/test/position.test.ts` | v1/v2 encode and decode, limits, size |
| `apps/reader/test/verse-block.test.tsx`, `reading-screen.test.tsx`, `preview.test.tsx` | Badge rendering, solo across page turns, preview read-only |
| `apps/reader/README.md`, `apps/reader/CHANGELOG.md`, `docs/integration-guide.md`, `docs/conventions.md` | Docs chunk (section 9) and ADR chunk |

`verses-he.json` is **not** changed (its fingerprint stays, AC2).

## 5. Data model

No database. Content schema v2 gains one optional verse field:

```jsonc
{ "type": "verse", "text": "...", "repeat": 7 }   // integer 2-1000, verse only
```

- At most 256 verses with `repeat` per file; fixed for schema v2.
- `2.0` in JSON parses to `2` and is accepted (and fingerprints as `2`,
  RFC 8785); `2.5`, `"3"`, `1`, `1001`, `null` are refused.
- Fingerprint algorithm unchanged; v1 files and v2 files without `repeat`
  keep their fingerprints.

## 6. Contracts

### 6.1 Group position (reader to reader; server: opaque)

```
v1  { "v": 1, "pageIndex": <int> }                       books without repeat
v2  { "v": 2, "pageIndex": <int>, "counts": [<int>...] } books with repeat
```

Decode, step 1 (structure; failure: ignore the whole position, no move,
no prompt, no error):

- `isPlainObject`, own keys exactly `v`,`pageIndex` (v1) or
  `v`,`pageIndex`,`counts` (v2), checked with `Object.keys` and
  `Object.hasOwn`, never `in`.
- `v` is `1` or `2`; `pageIndex` a safe integer, `0 <= pageIndex < pageCount`.
- `counts`: `Array.isArray`, length 1-256 (checked before iterating), every
  index present (`k in` is not used; iterate `0..length-1` and check
  `Number.isInteger(x) && 0 <= x && x <= 1000`), no holes.

Decode, step 2 (against the loaded book; failure: follow the page, ignore
the counts, keep the last good counts):

- `counts.length === table.length` and `counts[k] <= table[k].total`.

Encode: a fresh object with exactly these keys; `counts` is a fresh
array copy. Worst case 1315 bytes; the reader needs
`maxMessageBytes >= 1400` for counted books (default 4096). If
`updatePosition` returns `MESSAGE_TOO_LARGE` the leader's badge stays
pending (no crash); the README says so.

### 6.2 Component contract

```ts
interface RepeatView {
  countFor(pageIndex: number, blockIndex: number): { count: number; total: number } | null;
  readonly mode: 'interactive' | 'readonly';
  readonly pending: boolean;
  readonly onCount?: (pageIndex: number, blockIndex: number) => void;
  readonly onReset?: (pageIndex: number, blockIndex: number) => void;
}
```

`countFor` returns `null` for a verse without `repeat` or while counts are
unknown (no badge).

### 6.3 Microcopy keys

As design section 7: `repeatBadgeName`, `repeatBadgeNameDone`,
`repeatBadgeNamePending`, `repeatReadOnlyName`, `repeatReadOnlyNameDone`,
`repeatResetName`, `repeatVerseN`, `repeatAnnounceCount`,
`repeatAnnounceDone`, `repeatAnnounceReset`, `repeatResetTitle`,
`repeatResetBody`, `repeatResetConfirm`; `cancel` reused. `{verse}` is the
label (single line, inside a `<bdi>`/isolate in names) or `repeatVerseN`
with the verse's order among the page's verse blocks in the file.

Docker impact: none (no image, compose or env change).

Docs impact: `apps/reader/README.md` (schema v2 `repeat` field, limit, the
256 cap, example; "Group position format" v1 and v2, compatibility rule,
`maxMessageBytes >= 1400`; the counter's behaviour in groups),
`apps/reader/CHANGELOG.md` (Unreleased: Added),
`docs/integration-guide.md` (position line: v1 and v2),
`docs/conventions.md` (ADR 0032 row, next free ADR number).
`docs/protocol.md`: none (server contract unchanged).

## 7. Risks and edge cases

- **Rate limit.** More than 5 taps a second are coalesced by the client
  (latest wins), so members may skip a number (3 to 5); counts never go
  backwards. After 3 `RATE_LIMITED` requeues the client drops the update;
  the members stay one step behind until the next tap or reconnect
  (existing behaviour for pages too).
- **Offline taps then reload:** lost (nothing stored by the reader; Q6).
- **Offline taps then handoff:** the new leader's counts win; the old
  leader's pending taps are dropped on demotion.
- **Resume after a server restart with no Redis:** the client recreates
  the group from its recovery position, which includes the counts (A4).
- **Different version of a counted book:** counts with a different length
  are ignored; same length can show a count on another verse (ADR 0032).
- **Flags:** a hidden counted verse has no badge but keeps its ordinal and
  count; turning the flag on shows its current count.
- **Page announcement collision:** `ReadingScreen` drops a group message
  within 100 ms of a page announcement; a remote completion arriving with
  a page turn may not be spoken; the badge name carries it.
- **Held keys / double-tap zoom:** handled in the component (section 3.8).
- **Large numbers:** `1000/1000` widens the pill; tabular numerals.
- **Stack:** #125 depends on the field name, range and verse-only rule;
  any change here at Gate 2 must be passed to #125's architect.

## 8. Security

Security-sensitive: yes

- **Untrusted input from the group** (`group/position.ts`,
  `group/use-group-repeat.ts`): every position is decoded with own-key
  checks, a length cap before iteration (256), integer and range checks,
  and a book check; nothing from the wire becomes an object key (arrays and
  numeric `Map` keys only), a property path, a URL, HTML or a log value.
  Counts are rendered as numbers in React text children only.
- **Content input** (`content/schema-v2.ts`): new field validated strictly
  in the structure step; the counted-verse cap bounds the table.
- **Payload size** (AC11): bounded at 1315 bytes, checked by a test.
- **Authorization:** members, the vice and a previewing leader never call
  `updatePosition` for counts; the server's leader-only rule is the real
  gate (unchanged).
- **Storage:** the reader stores nothing new; counts appear in the sync
  client's existing per-tab recovery data (A4).
- No dependency added, no CSP or Trusted Types change, no server change.

## 9. Implementer model

Implementer model: opus
Reason: security-sensitive untrusted wire input, a schema change, a
changed reader-to-reader contract, an ADR, about 12 source files and
offline/handoff/reconnect state logic.

## 10. Test plan

| AC | Tests |
|---|---|
| AC1 | `content-schema-v2.test.ts`: `repeat` 2 and 1000 accepted; 1, 1001, 2.5, `"3"`, `null`, `true` refused with typed codes; on paragraph, heading, instruction: `unknown-field`; v1 file with `repeat`: refused; 256 counted verses OK, 257: `too-many` with the path of the 257th |
| AC2 | fingerprint test: changing `repeat` changes it; key order and whitespace don't; `samples-fingerprint` pins v1 samples (existing) and `verses-he.json` (new pin) |
| AC3, AC17, AC18 | `repeat-counter.test.tsx`: button with `repeatBadgeName`, 44 px target via class, fraction `dir="ltr"`, plus/check icons `aria-hidden`, done `aria-disabled`, pending suffix, member `<span>` with hidden sentence, RTL interface mirrored reset; `i18n.test.ts` keys exist in en and he |
| AC4 | click, Enter, Space raise by 1; held key ignored; at N nothing changes and nothing is announced |
| AC5, AC6, AC7 | `reading-screen.test.tsx`: solo counts survive page turns, gone after remount; Reset visible only when `c > 0`, sets 0, focus to badge |
| AC8 | `group-repeat.test.tsx`: leader tap calls `updatePosition` with v2; member renders the decoded count; e2e: member sees `1/3` after the leader's tap |
| AC9 | unit: member with a position in `group.joined` shows counts at once, no `0/N` first; e2e: late joiner and a reloaded member see the current count |
| AC10 | `position.test.ts`: extra key, wrong `v`, `counts` not an array, empty, 257 long, holey, non-integer, negative, > 1000, inherited keys (`Object.create`), `__proto__` in parsed JSON: ignored, no move; length mismatch or `c > N`: page followed, counts kept |
| AC11 | encode of a book without `repeat` is byte-identical v1; worst-case v2 length is 1315 bytes; v1 accepted for a counted book (page moves, counts kept) |
| AC12 | no file under `apps/sync-server` or `packages/*` changed (review) |
| AC13 | `preview.test.tsx`: previewing leader's badges are read-only; preview moves don't send; bring sends v2 with the current counts |
| AC14 | `group-repeat.test.tsx`: member promoted (`nowLeading`) continues from the group's counts; demoted leader becomes read-only with the same counts |
| AC15 | unit: leader taps with `canUpdate` false: local count rises, pending shown, nothing sent; on `canUpdate` true the latest counts are sent once and pending clears; after `group.resumed` with older counts, the leader's counts are re-sent |
| AC16 | rapid taps never exceed N; members' decoded counts only accept the leader's values |
| AC17 | `repeat-announce.test.ts`: 1 per second, latest wins, completion never dropped, nothing on first counts after join/reconnect, nothing for verses off the page |
| AC19 | sample `repeat-he.json` parses; text reviewed as Psalm 136 only |
| AC20 | all of the above plus `e2e/repeat.spec.ts`: (1) leader taps 2x, member sees `2/3` under 5 s; (2) a third tab joins late and sees `2/3`; (3) leader resets with the confirm dialog, members see the badge back at `0/3`; (4) member's badge is not a button |
| AC21 | docs chunk; `readme.node.test.ts` and link check stay green |
| AC22 | security plan review (orchestrator) |

## 11. Implementation chunks

1. `docs(adr): accept 0032 verse repeat counts on the group position`
   (status Accepted with the Gate 2 choices; `docs/conventions.md` row in
   "Reading app" and next free ADR number)
2. `feat(reader): add the verse repeat field to content schema v2`
   (limits, schema, rule, schema and fingerprint tests, `verses-he` pin
   first)
3. `feat(reader): add a psalm 136 sample with repeat counts`
4. `feat(reader): carry repeat counts in group position v2`
   (`content/repeat.ts`, `group/position.ts`, `repeat/counts.ts`, tests)
5. `feat(reader): add the repeat counter badge for solo reading`
   (`RepeatCounter`, CSS, i18n, `VerseBlock`/`ContentBlock`/`ReadingScreen`,
   tests)
6. `feat(reader): share repeat counts with the group`
   (`use-group-repeat`, `announce-throttle`, `GroupReading`,
   `use-preview-mode`, group reset dialog, tests)
7. `test(reader): cover repeat counts across members end to end`
8. `docs(reader): document verse repeat counts and position v2`
   (reader README, CHANGELOG, integration guide)
