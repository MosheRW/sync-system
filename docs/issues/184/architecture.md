# Architecture: #184 feat(reader): collapsible notes section linked to the page text, leader-synced

Inputs: [`spec.md`](spec.md) (Gate 1, 2026-12-08), [`design.md`](design.md)
(D1-D5), [`STATE.md`](STATE.md), `docs/conventions.md`, ADRs 0004, 0009,
0028, 0032, 0036 (#183, Proposed), 0037 (#186, Proposed), 0039 (#185,
accepted on `feat/185-finished-button`), the plans
[`../183/architecture.md`](../183/architecture.md) and
[`../186/architecture.md`](../186/architecture.md), and
`docs/issues/185/architecture.md` on `origin/feat/185-finished-button`.

Stack: **#183 (PR #189) -> #186 (PR #191) -> #184 (this) -> #190**; merge
bottom-up. This branch has `feat/186-reader-inline-emphasis` merged in
(merge commit, never rebased).

## 1. Repo layout

- Layout: **monorepo** (pnpm workspace `apps/*`, `packages/*`;
  `git submodule status` empty; no turbo/nx). One issue, one branch, one PR.
- Touched: `apps/reader` only (`src/content`, `src/notes` (new),
  `src/components`, `src/group`, `src/i18n`, `content/samples`, tests,
  e2e, README/CHANGELOG) plus `docs/`. Checks: `pnpm lint`,
  `pnpm typecheck`, `pnpm test`, `pnpm build`, then
  `pnpm --filter @mosherw/sync-system-reader test:e2e`.
- Not touched: `packages/*`, `apps/sync-server`, `server/headers.ts` (CSP
  byte-identical), Dockerfiles, compose. No linked issue in another repo.
- **Code dependencies:** chunk 3 onward extends `src/content/schema-v3.ts`
  (#183 chunk 2) and `src/content/inline.ts` / `InlineText.tsx` (#186
  chunks 2-4). Implementation starts after those are on their branches
  and merged into this one (merge, not rebase). Chunks 2 and 5 (pure
  modules) do not depend on them.

## 2. Decisions

| ADR | Topic | Recommendation |
|---|---|---|
| [0038](../../decisions/0038-page-notes-in-schema-v3-and-on-the-group-position.md) (Proposed) | notes field + limits, bad references, numbering, position encoding, member override rule, `keepFinished` before/after #185, v3 life cycle | **A1** per-page `notes` 1-20 `{id,title,text}`, title 1-80 plain one line, text 1-2000 rich; **B1** unknown marker / marker inside a note refuses the book, renderer still literal, unreferenced notes allowed; **C1** numbering counts flag-hidden blocks; **D1** position v3 `{v:3,pageIndex,[counts],notes:[sorted indexes]}` chosen by the book, max 1375 bytes; **E1** per-note override cleared by a leader diff; **F1** one same-page send helper typed with the optional options parameter; **G1** no reader release until the top of the stack (#190) |

Design decisions resolved here:

- **D1** (position encoding) = ADR 0038 D1.
- **D2** (marker `href`): `<a href="#{noteDomId}">` where `noteDomId` is
  built from React `useId()` and the note's index (never from file text);
  the click handler calls `preventDefault()`, so the URL, history and the
  app's hash handling do not change; middle-click/copy-link still give a
  harmless fragment.
- **D3** (reconnect) = ADR 0038 E1 (diff against the last leader state
  seen, kept per group across the reconnect).
- **D4** (preview): yes, a previewing leader's toggles are local; nothing
  is sent; "Bring group here" sends `notes: []` (a page move).
- **D5** (banner): a new lowest-priority info row (row 7, `kind: 'note'`)
  with an action button; see 4.6.

## 3. Approach

1. **Schema** (v3 only): `notes` added to `pageFieldsV3`; a v3 hook checks
   note text with the #186 grammar, refuses markers inside notes, and
   cross-checks every page marker against that page's notes.
2. **Note table** `src/content/notes.ts` (pure, also compiled for the
   server like the rest of `src/content`): per page, the number of each
   note (C1), ID -> index map (`Map`), and which notes have at least one
   marker.
3. **Rendering**: `InlineText` gets an optional `note` renderer; page text
   passes one that renders `NoteMarker` for known IDs (literal source for
   unknown ones); note text passes none (literal). `PageView` renders
   `NotesSection` after the blocks, inside the page frame.
4. **State** behind one interface `NotesView` (like `RepeatView`): solo
   state lives in `ReadingScreen` and is reset by the page frame's `key`;
   group state lives in `useGroupNotes` (like `useGroupRepeat`) over a pure
   reducer `src/notes/state.ts` that implements ADR 0038 E1.
5. **Position v3** in `group/position.ts` (encode + two-step decode).
   `GroupReading` owns one composer `leaderPosition(page)` = page + counts
   + notes-for-page, used by every leader send (page move, create,
   preview, repeat, notes), so no send can drop the other's state.
6. **Same-page sends** (repeat counts and notes) go through
   `group/same-page.ts` `sendSamePage()`, which sets `keepFinished`
   (ADR 0038 F1); page moves never use it.
7. **Member feedback**: glow, polite announcement (1 s coalescing per
   note), off-screen "Show" banner (row 7), "Only on your screen" tag.

Rejected (briefly): note state in a separate message or server field (a
server change, out of scope); keeping the leader state per page across
navigation (Gate 1: reset); IDs on the wire (ADR 0038 D3); a `<details>`
element (cannot be forced from the leader without fighting its own
toggle, and the design asks for a heading button + region pattern).

## 4. Rendering and interaction details

### 4.1 Note table (`src/content/notes.ts`)

```ts
export interface PageNote {
  readonly index: number;      // position in page.notes
  readonly number: number;     // 1-based display number (C1)
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly referenced: boolean;
}
export interface PageNoteTable {
  readonly notes: readonly PageNote[];          // in number order
  readonly byIndex: readonly PageNote[];        // in file order
  indexOf(id: string): number | undefined;      // Map lookup, never an object key
}
export function buildPageNoteTable(page: PageV3): PageNoteTable | null; // null: no notes
export function pageNoteIds(nodes: readonly InlineNode[]): string[];   // note ids in order
```

Numbering walks the page's blocks in file order (all blocks, including
those a flag hides; C1), each rich field in order (`text`, or `parts[0]`
then `parts[1]`), and gives the next number to the first occurrence of
each known ID; then never-referenced notes in list order. Memoised per
page (`useMemo` on the page object). O(total text length).

### 4.2 `NoteMarker` (`src/components/NoteMarker.tsx`)

- `<a href={"#" + domId} className={s.marker} onClick={open}>`
  containing `<bdi dir="ltr" aria-hidden="true">{number}</bdi>` and a
  visually hidden span with the accessible name "Note {n}: {title}" (a
  React text child, so no attribute value comes from file text; same rule
  as ADR 0037). Styles per design 4.1 (`0.75em`, raised by
  `inset-block-start: -0.45em`, `line-height: 0`, `user-select: none`,
  `padding-inline: 0.15em`).
- Activate: `preventDefault()`, `notes.open(index, { from: markerEl })`
  (records the marker for "back"), then after the state commit
  `titleButton.scrollIntoView({ block: 'start', behavior })` and
  `titleButton.focus({ preventScroll: true })`; `behavior` is `'auto'`
  under `prefers-reduced-motion: reduce` (existing `use-media-query.ts`),
  else `'smooth'`.
- Unknown ID: the `note` node's `source` as text (never a link).

### 4.3 `NotesSection` / `NoteItem` (`src/components/NotesSection.tsx`)

- `<section aria-labelledby={headingId}>` with `<h2>` "Notes"; leader in
  a group (not previewing) also gets the caption under it.
- Each note: `<h3><button aria-expanded aria-controls={regionId}
  aria-describedby={tagId?}>` number + `PlainText` title (page
  `dir`/`lang`) + chevron. The region `<div role="region"
  aria-labelledby={buttonId} id={regionId} hidden={!open}>` holds
  `InlineText` of the note text (`white-space: pre-line`, no note
  renderer) and the back link.
- Back link: a `<button>` styled as a link ("Back to the text"): focuses
  and scrolls to the marker last used to open the note, else the first
  marker in a visible block; omitted when no marker is visible (all
  hidden by flags, or never referenced). Markers register their element
  per note index in a ref map owned by `PageView` (cleared on unmount).
- Toggle: the title button calls `notes.toggle(index)`; focus stays.
- Expand/collapse animation: `grid-template-rows: 0fr -> 1fr` on a wrapper
  with `--duration-fast`; with reduced motion the tokens are already 0 ms.
- Placement: after the page's blocks inside `.page` (so it animates with
  the page frame); also shown when `AllHiddenNotice` replaces the blocks.
  Spread layout (#183): gap `var(--spread-block-gap)` (the design's
  `--hk-block-gap`, renamed per ADR 0036 C), no scale, no justify, no
  extra word spacing (the section's class resets them).
- Scroll target: `scroll-margin-block-start: calc(var(--header-block-size)
  + var(--space-4))` on the title button.
- `data-note-index` on the item for tests (an integer, not file text).

### 4.4 `NotesView` (`src/notes/view.ts`)

```ts
export interface NotesView {
  isOpen(pageIndex: number, noteIndex: number): boolean;
  /** "Only on your screen" (members only). */
  isLocal(pageIndex: number, noteIndex: number): boolean;
  /** The row glows after a leader change (members, 2 s). */
  glowing(pageIndex: number, noteIndex: number): boolean;
  toggle(pageIndex: number, noteIndex: number): void;
  open(pageIndex: number, noteIndex: number): void;   // marker: opens, never closes
  readonly role: 'solo' | 'leader' | 'member';
  readonly previewing: boolean;
}
```

Solo: `useSoloNotes()` in `ReadingScreen` (a `Set<number>` reset when
`nav.index` changes). Group: `useGroupNotes()` result passed in through a
new `ReadingScreen` prop `notes?: NotesView`.

### 4.5 Group state (`src/notes/state.ts`, `src/group/use-group-notes.ts`)

Pure reducer, state per group:

```ts
interface NotesState {
  groupId: string | null;
  leader: { pageIndex: number; open: readonly number[] } | null;  // last good leader state
  screenPage: number;                                             // the page on screen
  local: ReadonlyMap<number, boolean>;                            // overrides for screenPage
  own: { pageIndex: number; open: readonly number[] };            // leader's own truth / solo-like
}
```

Events and rules (ADR 0038 E1):

- `leader-state(pageIndex, open)` (decoded v3 that fits the book): if the
  previous leader state exists and has the same `pageIndex`, each index
  whose membership changed loses its override and is reported as a
  "leader change" (for glow/announce/banner, only when `screenPage ===
  pageIndex` and the group is `active`, not on the first state). A
  different `pageIndex` or no previous state replaces it silently.
- `screen-page(index)`: a change clears `local` (F5).
- `toggle/open(member)`: sets `local[i] = !shown(i)` (or `true`).
- Shown (member) = `local.get(i) ?? (screenPage === leader?.pageIndex &&
  leader.open.includes(i))`. `isLocal(i)` = an override exists and differs
  from the leader's shown state.
- Group change (`groupId` differs, or leaving): everything resets and the
  notes on screen collapse (nothing in the spec asks to keep them).
- Leader: seeded from the decoded group state on becoming leader (create,
  handoff, take-back, resume), like `useGroupRepeat`; a toggle changes
  `own` and, when leading and `canUpdate`, sends at once via
  `sendSamePage(leaderPosition(groupPage))`; otherwise it waits for the
  reconcile effect (on `canUpdate`, the group position identity, the
  seeded group), which sends at most once per change, exactly as the
  repeat reconcile (C8 of #124). A page move resets `own` to
  `{ pageIndex: next, open: [] }` **before** the move is encoded.
  Previewing: toggles change a separate preview set, never `own`, never
  sent; returning from the preview drops it.
- Vice-leader and demoted leader: member rules.

`useGroupNotes` returns the `NotesView` plus `openFor(page): number[] |
null` (`null` for a book without notes) for the composer.

### 4.6 Member feedback

- **Glow**: `glowing` true for 2 s after a leader change of that note
  (timer per note, cleared on page change/unmount); CSS fades with
  `--duration-page` (0 ms under reduced motion).
- **Announcement**: a small coalescer (`src/notes/announce.ts`, injectable
  clock/timer like `repeat/announce-throttle.ts`): per note, the last
  change within 1 s wins; text "The leader opened/closed note {n}:
  {title}." through the shared `announce`. Suppressed for an open that
  shows the banner (one announcement per event; the banner's own
  announcement is used).
- **Banner** (D5): new `Banner` variant `{ row: 7, kind: 'note',
  pageIndex, noteIndex, number, title }`, info tone, `autoHides` (15 s),
  dismissible, with an action "Show". Shown on a leader **open** when the
  row is outside the viewport at that moment (`getBoundingClientRect`
  against `window.innerHeight` minus the header). A newer note banner
  replaces it; it is removed on page change, when the leader closes that
  note, or when the row enters the viewport (`IntersectionObserver` when
  available; absent in jsdom, then only the other rules apply). `banners.ts`
  gains the row, `bannerText` gains a formatted variant (`{title}` is a
  `PlainText` isolate in the visible banner, plain string in the
  announcement); `BannerSlot` gets an optional action button. "Show" =
  the marker activation path (4.2 scroll + focus).
- **Leader** sees none of these.

### 4.7 i18n (`src/i18n/en.ts`, `he.ts`)

Keys: `notesHeading`, `notesLeaderCaption`, `notesLocalTag`, `notesBack`,
`notesMarkerName` (`Note {n}: {title}`), `notesAnnounceOpen`,
`notesAnnounceClose`, `notesBanner`, `notesBannerShow`; texts exactly as
design 6 (the existing parity test covers both files).

## 5. Contracts

### 5.1 Content schema v3 additions (ADR 0038 A1, B1)

```ts
interface NoteV3 { id: string; title: string; text: string }
PageV3 = /* #183 */ & { notes?: NoteV3[] };
```

| Field | Rule | Error (`invalid-content`) |
|---|---|---|
| `notes` | array, 1-20 | `too-many` "has more than 20 notes"; `empty` for `[]`; `wrong-type` |
| `notes[i]` | strict object | `unknown-field`, `missing-field` |
| `notes[i].id` | 1-32, note-ID pattern (length first), unique per page | `invalid-value` (pattern), `invalid-value` "duplicate note \"x\"" |
| `notes[i].title` | 1-80, well formed, no bidi control, no line break | `empty`, `too-long`, `invalid-text`, `invalid-value` |
| `notes[i].text` | 1-2000, not blank, well formed, ADR 0037 grammar, no `[^id]` | `empty`, `too-long`, `invalid-text` (grammar message of #186, or "a note cannot link to another note") |
| page markers | every `[^id]` in verse `text`/`parts`/paragraph `text` names a note of the same page | `invalid-text` "note \"x\" is not in this page's notes" |

- Paths: `Page 3, note 2` for note fields (new path rendering for
  `['pages', p, 'notes', i, field]` in `parse.ts`'s path formatter);
  `Page 3, block 2` for markers.
- Order inside the v3 hook: notes structure (zod) -> duplicate IDs ->
  note text grammar and markers -> block grammar (#186) -> page markers.
- Limits added to `limits.ts` as `CONTENT_LIMITS_V3` (= V2 + the three
  note caps). Fingerprint unchanged; a new vector
  `test/fixtures/fingerprint-vector-v3-notes.json`.
- A `[1, 2]` reader refuses any v3 file (`schema-version-unsupported`),
  unchanged.

### 5.2 Group position (ADR 0038 D1)

```
v1 { "v": 1, "pageIndex": n }                                  books without repeat and notes (unchanged)
v2 { "v": 2, "pageIndex": n, "counts": [...] }                 repeat, no notes (unchanged)
v3 { "v": 3, "pageIndex": n, "notes": [i, ...] }               notes, no repeat
v3 { "v": 3, "pageIndex": n, "counts": [...], "notes": [...] } notes and repeat
```

- `encodePosition(pageIndex, counts: readonly number[] | null, notes:
  readonly number[] | null)`: v1 / v2 exactly as today when `notes ===
  null`; v3 otherwise with a fresh sorted copy, key order `v, pageIndex,
  counts?, notes`.
- `readStructure` (step 1, ignore everything on failure): plain object,
  own keys exactly `{v, pageIndex}` / `{v, pageIndex, counts}` /
  `{v, pageIndex, notes}` / `{v, pageIndex, counts, notes}` for v 1 / 2 /
  3 / 3; `counts` per ADR 0032; `notes` `Array.isArray`, length 0-20
  checked before iterating, each a safe integer 0-19, strictly increasing
  (no duplicates), result frozen.
- `decodeGroupPosition(value, pageCount, table, noteCounts)` (step 2):
  counts as today; `notes` fits when every index `< noteCounts[pageIndex]`
  (the note count of that page in the loaded book; 0 when it has none or
  the book has no notes); otherwise `notes: null` (page still followed,
  last good state kept). Returns `{ pageIndex, counts, notes }`.
  `decodePosition` (page only) accepts v3.
- Sizes: smallest v3 35 bytes; largest **1375 bytes** (page 4999, 256 x
  1000 counts, 20 notes); README floor `maxMessageBytes >= 1400`
  unchanged (now stated for books with repeat **or** notes). A book with
  notes and no repeat: at most 84 bytes.
- Every leader send of a notes book is v3 (page move with `notes: []`,
  create with the current state, preview with `[]`, repeat and note
  updates with the leader's open set for the group's page).

### 5.3 `keepFinished` and #185 (ADR 0039, PR #188)

- **Dependency recorded:** #185 makes every `position.update` without
  `keepFinished: true` clear all members' finished flags. A note
  open/close (and a repeat-count change) is a same-page update and must
  keep them.
- `apps/reader/src/group/same-page.ts`:
  `sendSamePage(position, value, page, groupPage)` assigns
  `position.updatePosition` to a local of type
  `(position: JsonValue, options?: { keepFinished?: boolean }) =>
  ActionResult<void>` (valid before and after #185, no cast) and calls it
  with `{ keepFinished: groupPage !== null && page === groupPage }`.
  Before #185: the option is dropped at run time (no server flags exist).
  After #185: it reaches the client throttle (AND merge with a pending
  page move, so a merged page move still resets).
- Callers: `useGroupRepeat` `send` and `useGroupNotes` `send`. Not
  callers: `GroupReading` page handler, `group.create`, "Bring group
  here" (they reset).
- **Merge order: none required.** Whichever of PR #188 and this stack
  lands on `main` second merges `main` in (no rebase) and resolves
  conflicts in `apps/reader/src/group/use-group-repeat.ts`,
  `group/position.ts`, `GroupReading.tsx`, i18n files, CHANGELOG and
  `docs/conventions.md`: keep `sendSamePage` as the single same-page path
  (it may call #185's `keepFinishedFor(page, groupPage)`, same boolean),
  and keep #185's `navExtra`/controls additions. A unit test asserts the
  option is passed (fake `updatePosition` records its second argument),
  so it cannot be lost in that merge.

### 5.4 No server, protocol or client-package change

The position stays opaque; no new message; page count and order are
unchanged by notes.

## 6. Files

### Create

| Path | What |
|---|---|
| `docs/decisions/0038-page-notes-in-schema-v3-and-on-the-group-position.md` | ADR (Proposed) |
| `apps/reader/src/content/notes.ts` | note table, numbering, ID -> index map |
| `apps/reader/src/notes/view.ts` | `NotesView` interface |
| `apps/reader/src/notes/state.ts` | pure group reducer (E1), leader own-set helpers |
| `apps/reader/src/notes/use-solo-notes.ts` | solo `NotesView` |
| `apps/reader/src/notes/announce.ts` | 1 s per-note announcement coalescer |
| `apps/reader/src/group/use-group-notes.ts` | group hook: decode, seed, send, reconcile, feedback |
| `apps/reader/src/group/same-page.ts` | `sendSamePage` (`keepFinished`, ADR 0038 F1) |
| `apps/reader/src/components/NoteMarker.tsx` | marker link |
| `apps/reader/src/components/NotesSection.tsx` | section + `NoteItem` + back link |
| `apps/reader/src/components/Notes.module.css` | marker, section, item, glow, tag styles (tokens only) |
| `apps/reader/content/samples/notes-mixed.json` | v3 sample, **invented** Hebrew and English text: pages with 1-3 notes, a note referenced twice, an unreferenced note, a marker in a `when` block, emphasis in note text, a `parts` verse with a marker, one page without notes, one `layout: "spread"` page |
| `apps/reader/test/content-schema-v3-notes.test.ts` | schema rules (5.1) |
| `apps/reader/test/note-table.test.ts` | numbering C1, twice-referenced, unreferenced, hidden blocks, parts |
| `apps/reader/test/notes-state.test.ts` | reducer E1 incl. reconnect diff, page reset, first state silent |
| `apps/reader/test/notes-section.test.tsx` | component, a11y, marker, back, reduced motion, RTL |
| `apps/reader/test/group-notes.test.tsx` | group hook with the fake sync client (leader/member/vice/preview/late join/reconnect, `keepFinished` argument) |
| `apps/reader/test/notes-announce.test.ts` | coalescer |
| `apps/reader/test/fixtures/fingerprint-vector-v3-notes.json` | v3 vector with notes |
| `apps/reader/e2e/notes.spec.ts` | two-client + late joiner + reconnect browser test |

### Modify

| Path | What |
|---|---|
| `apps/reader/src/content/limits.ts` | `CONTENT_LIMITS_V3` with the note caps |
| `apps/reader/src/content/schema-v3.ts` (#183) | `notes` in `pageFieldsV3`; v3 hook: note IDs, note text, cross-references; `PageV3`/`NoteV3` types |
| `apps/reader/src/content/parse.ts` | path text for `notes` paths ("Page 3, note 2"); `FIELD_NAMES` for `notes`, `title` |
| `apps/reader/src/components/InlineText.tsx` (#186) | optional `renderNote?: (node) => ReactNode` prop; default stays literal |
| `apps/reader/src/components/ContentBlock.tsx` | `PageView`: note table, marker renderer, `NotesSection`, marker ref map; pass to blocks |
| `apps/reader/src/components/VerseBlock.tsx` | pass `renderNote` to `InlineText` (text and both halves) |
| `apps/reader/src/components/ReadingScreen.tsx` | `notes?: NotesView` prop; solo default; pass to `PageView` |
| `apps/reader/src/components/group/BannerSlot.tsx` | optional action button; formatted text |
| `apps/reader/src/group/banners.ts` | row 7 `note` banner, `autoHides`, removal rules |
| `apps/reader/src/group/use-banner-slot.ts` | announce formatted banner text |
| `apps/reader/src/group/position.ts` | v3 encode/decode, `MAX_POSITION_NOTES = 20`, `noteCounts` check |
| `apps/reader/src/group/use-group-repeat.ts` | `send` via `leaderPosition` + `sendSamePage`; decode with notes |
| `apps/reader/src/group/use-preview-mode.ts` | encode via the composer (notes `[]`) |
| `apps/reader/src/group/GroupReading.tsx` | `leaderPosition(page)` composer, `useGroupNotes`, page-move reset, note banner, `notes` prop |
| `apps/reader/src/i18n/en.ts`, `he.ts` | keys (4.7) |
| `apps/reader/test/position.test.ts` | v3 cases (5.2) |
| `apps/reader/test/group-repeat.test.tsx` | repeat sends keep notes and pass `keepFinished` |
| `apps/reader/test/preview.test.tsx`, `banner-slot.test.tsx`, `banners.test.ts` | preview notes `[]`; row 7 |
| `apps/reader/test/fingerprint.node.test.ts`, `samples-fingerprint.node.test.ts`, `library-plugin.node.test.ts` (if counted) | new vector, new sample |
| `apps/reader/test/inline-text.test.tsx` | `renderNote` |
| `apps/reader/e2e/trusted-types.spec.ts` | `samples/notes-mixed` in `BOOKS` |
| `apps/reader/e2e/helpers/fixtures.ts` | `cutProxy` alias of `cutLeader` (any client on the proxied URL) |
| `apps/reader/test/readme.node.test.ts` | README mentions notes and position v3 |
| `apps/reader/README.md`, `apps/reader/CHANGELOG.md`, `docs/integration-guide.md`, `docs/conventions.md` | docs (section 8) |
| `docs/issues/184/STATE.md` | phase, PR |

## 7. Data model, Docker, compose

- No database. Content schema v3 gains `notes` (section 5.1); v1/v2 files
  and fingerprints unchanged.
- `Docker impact: none` (the sample ships in `dist/` as today).

## 8. Docs impact

- `apps/reader/README.md`: in "Content schema version 3": subsection
  **Notes** (field, limits, ID shape, marker syntax, numbering, errors,
  unreferenced notes, example with invented text). "Group position
  format": v3 rows, the notes rules, sizes (largest 1375 bytes, floor 1400
  for books with repeat or notes). "Notes in a group": leader forces, local
  override until the leader's next change of that note, late join /
  reconnect, page change resets, preview local. Authoring aid: no notes
  syntax yet (a `[^id]` is refused).
- `docs/integration-guide.md`: position example list gains v3.
- `apps/reader/CHANGELOG.md` "Unreleased": page notes; position v3.
- `docs/conventions.md` (ADR chunk): row "Page notes (#184)" -> ADR 0038;
  next free ADR number 0040 (or the next after #190's, if it took one).
- Design note: `docs/issues/184/design.md` (exists). No
  `docs/protocol.md` change.

## 9. Test plan (mapped to acceptance criteria)

Invented fixture text only (weather, trees, a walk, a kitchen), never
Hanukkah, liturgical or Sefaria text.

| AC | Unit / component | Browser (`e2e/notes.spec.ts`, `samples/notes-mixed`) |
|---|---|---|
| v3 `notes` schema, duplicates, empty, oversize, unknown marker, unreferenced allowed; v1/v2 unchanged; old reader refuses | `content-schema-v3-notes.test.ts`: every row of 5.1 at the limit and one over (20/21 notes, 80/81, 2000/2001, 32/33-char ID), line break in title, bidi control, blank text, `notes` in v2 refused (`unknown-field`), unknown page marker refused with path, marker on another page refused, unreferenced OK; `[1, 2]` parser refuses v3; fingerprint vector; v1/v2 vectors unchanged | existing specs green |
| note text emphasis, no markers inside | same file: `**a**` in note text OK, unclosed refused (#186 message), `[^x]` refused; `notes-section.test.tsx`: note text renders `<strong>`/`<em>`, an (unvalidated) marker in note text renders literally | note text shows `strong` |
| numbered marker, first appearance, twice = one number, unknown literal | `note-table.test.ts`; `notes-section.test.tsx`: superscript number, two markers same number, unknown ID literal text with no link, render never throws for an unvalidated document | marker numbers on the sample page |
| section, collapsed on first display | component: all `aria-expanded="false"`, regions hidden; no section on a page without notes; section present under `AllHiddenNotice` | page with notes: all collapsed |
| marker opens + scrolls, back, several open | component: marker click -> open, `scrollIntoView` called with `behavior: 'smooth'` (mocked), focus on title button; back -> focus marker; twice-referenced -> back to the marker used; two notes open together | marker tap: note visible in viewport, focused; back returns focus; two open |
| leader forces; member local until leader's next change of that note | `notes-state.test.ts`; `group-notes.test.tsx` (fake client): leader toggle sends v3 with `notes`, member applies, member override survives a leader change of another note, cleared by a change of the same note; tag shown/hidden; glow; announcement texts; banner when off-screen; vice follows member rules; previewing leader sends nothing | **two clients**: leader opens note 2 -> member sees it open within 5 s (report timing); member closes note 1 locally, leader opens note 3 -> member's note 1 stays as set; leader closes note 2 -> member closed |
| late join / reconnect | `notes-state.test.ts`: first state silent, reconnect diff keeps untouched overrides and clears changed ones; `group-notes.test.tsx`: `client.follow` with a v3 position applies at once, no announcement | **late joiner** opens the book, joins, sees note 2 open without leader action; **reconnect**: a member on the proxied URL (`readerUrl(true)`), opens note 1 locally, `cutProxy(8_000)`; meanwhile the leader opens note 3; after reconnect the member shows note 3 open and keeps note 1 open |
| position channel, backward compatible, no server change | `position.test.ts`: v1/v2 bytes unchanged for books without notes; v3 encode/decode; step 1 rejects (extra key, missing `notes`, `notes` not array, 21 entries, 20 index, unsorted, duplicate, `-0`/`1.5`, hole, prototype keys); step 2 ignores notes that don't fit, still follows; largest v3 = 1375 bytes (asserted); `group-repeat.test.tsx`: a repeat tap in a notes book carries the open notes; `group-notes.test.tsx`: `updatePosition` gets `{ keepFinished: true }` for note and repeat updates and **no** option for a page move | repeat + notes on one page: counts and notes both reach the member |
| per page, reset on page change | reducer and hook: leader page move sends `notes: []`; member and solo reset on page change; returning starts collapsed | leader opens note, turns page, turns back: all collapsed on both |
| accessibility | component: button `aria-expanded`/`aria-controls`, region labelled by the title, marker accessible name "Note 2: Title", Enter/Space toggle, tab order (markers before titles), focus after marker and back, polite announcements, one per event, none on late join | keyboard only: Tab to marker, Enter, focus on title, Space closes |
| reduced motion | component: `behavior: 'auto'` with `matchMedia` reduced | `page.emulateMedia({ reducedMotion: 'reduce' })`: no transition (computed duration 0s) |
| RTL/LTR, no horizontal scroll | component: Hebrew page `dir`, numbers in `<bdi dir="ltr">`, back arrow class mirrored | 320 px viewport, Hebrew and English page: `scrollWidth <= clientWidth` with notes open |
| invented fixtures, ADR, conventions, design note | review; `readme.node.test.ts` | sample in `trusted-types.spec.ts` (zero CSP violations) |
| page count and order unchanged | `notes-mixed` page count; navigation unchanged with notes open | page counter equals the file's page count |

Local checks (GitHub Actions is billing-blocked): `pnpm lint`,
`pnpm typecheck`, `pnpm test`, `pnpm build`, then
`pnpm --filter @mosherw/sync-system-reader test:e2e`; full run via
`RELEASING.md` step 2 `MODE=check` before marking ready.

## 10. Risks and edge cases

- **#185 merge**: covered by 5.3 and the argument test. If #185 changes
  the option name before merging, the second PR adapts the helper (one
  line).
- **Stack order**: needs #183's `schema-v3.ts` hook API and #186's
  `inline.ts`/`InlineText`; if their merged code differs from their plans,
  chunks 3/4 adapt and the deviation goes to STATE.
- **#190** (section repeat counter) may also extend v3 and the position;
  it must build on position v3 (add a key under a new version or extend
  v3 before release, per ADR 0038 G1) and use `leaderPosition` +
  `sendSamePage`.
- **Two reconciles** (repeat and notes) may both send after a reconnect;
  each send carries both states and the client throttle merges them, so
  members see one final state.
- **Net changes only** (ADR 0038 E): a leader open+close inside one
  throttle window may not reach members; acceptable.
- **Different book version** with "Follow anyway": notes not fitting are
  ignored as a whole; indexes may point to a different note when the
  count matches (the warning was accepted), like counts.
- **Marker in a hidden block**: counted in numbering; no back link if no
  visible marker remains.
- **Large pages**: numbering is O(text) per page and memoised.
- **Leader offline**: toggles stay local and are reconciled on reconnect
  (last write wins), like counts.
- **Focus after a leader change**: never moved for members (design F3).

## 11. Security-sensitive areas

Security-sensitive: yes

- **Untrusted content** (bundled, host-mounted, `?src`): new `notes`
  field, note text parsed by the #186 grammar, cross-reference checks
  (`schema-v3.ts`, `content/notes.ts`). Controls: strict zod, caps checked
  before patterns, IDs only in `Map`/`Set`, details quote truncated IDs
  only, no file text in element attributes (IDs from `useId()` + index;
  accessible names as text children), no `innerHTML`.
- **Peer input from the group position** (another user's reader sends it
  through the server, which does not validate it): v3 decoder in
  `group/position.ts` (exact own keys, length before iteration, integer
  and order checks, frozen copies, no partial apply, book-fit check).
- **Recovery data**: the leader's open note indexes join the position the
  client keeps in `sessionStorage` (ADR 0009/0032 exception): integers
  only.
- **Cross-feature control** with #185: `keepFinished` set only on
  same-page updates (`same-page.ts`).
- No new dependencies, no protocol, server, storage-format or secret
  changes; CSP unchanged.

## 12. Implementer model

Implementer model: opus
Reason: security-sensitive v3 extension and a peer-input decoder, an open
ADR, a cross-PR contract with #185, a state machine with reconnect rules,
and about 25 files on top of two unmerged stacked PRs.

## 13. Implementation chunks

1. `docs(adr): accept 0038 page notes in schema v3 and on the group position`
   (status Accepted with the Gate 2 choices; `docs/conventions.md` row and
   next free number)
2. `feat(reader): add page note numbering` (`content/notes.ts`,
   `note-table.test.ts`; pure)
3. `feat(reader): validate page notes in schema v3 books` (`limits.ts`,
   `schema-v3.ts`, `parse.ts` paths, schema tests, fingerprint vector) -
   needs #183 and #186 merged in
4. `feat(reader): render note markers and the notes section` (`NoteMarker`,
   `NotesSection`, CSS, `InlineText` `renderNote`, `VerseBlock`,
   `ContentBlock`, `ReadingScreen` + `use-solo-notes`, `notes/view.ts`,
   i18n, component tests)
5. `feat(reader): carry open notes on group position v3`
   (`position.ts`, `position.test.ts`)
6. `feat(reader): send same-page leader updates with keepFinished`
   (`same-page.ts`, composer in `GroupReading`, `use-group-repeat.ts`,
   `use-preview-mode.ts`, `group-repeat`/`preview` tests)
7. `feat(reader): sync note state from the group leader`
   (`notes/state.ts`, `use-group-notes.ts`, `notes/announce.ts`,
   `GroupReading` wiring, page-move reset, tests)
8. `feat(reader): show the leader-opened note banner` (`banners.ts`,
   `use-banner-slot.ts`, `BannerSlot.tsx`, tests)
9. `test(reader): cover page notes across clients in the browser`
   (`samples/notes-mixed.json`, `e2e/notes.spec.ts`, `cutProxy`,
   trusted-types `BOOKS`, sample counts/fingerprints)
10. `docs(reader): document page notes and group position v3`
    (README, CHANGELOG, integration guide, readme test)
