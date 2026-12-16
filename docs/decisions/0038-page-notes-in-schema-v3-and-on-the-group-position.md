# 0038. Page notes in content schema v3, and their open state on the group position

- Status: Accepted (Gate 2, 2026-12-09: user chose the recommended options
  A1, B1, C1, D1, E1, F1, G1)
- Date: 2026-12-08
- Issue: #184

## Context

#184 adds a collapsible notes section to a page, linked from footnote-style
markers in the text, whose open/closed state follows the group leader.

Fixed by the user (Gate 1 and design, 2026-12-08):

- Each page gets an optional `notes` list; a note has `id`, `title`, `text`.
- Note `text` accepts the #186 inline emphasis (ADR 0037) but **no**
  `[^id]` marker inside a note (no links between notes).
- The marker `[^note-id]` is already tokenised by the #186 parser
  (`src/content/inline.ts`, ADR 0037 A1/D1: the flag-ID shape, 1-32 of
  `a-z0-9-`). It renders as a small superscript number in order of first
  appearance on the page; a note referenced twice keeps one number. An
  unknown ID renders as literal text and never throws.
- Limits proposed at Gate 1: 20 notes per page, 80-character titles,
  2000-character text (to be confirmed here).
- Notes start collapsed; several may be open; a marker tap opens and
  scrolls; "back" returns to the marker.
- Leader open/close forces the state for every member; a member may toggle
  locally until the leader's **next** open/close of **that** note. Late
  joiners and reconnects get the current state at once. Changing page
  resets every note to collapsed.
- The state travels on the leader position like the repeat counts
  (ADR 0032); no server change.

Constraints from earlier decisions:

- ADR 0004 C1 / 0028: strict validation, a new field needs a schema
  version; the fingerprint hashes the file as is.
- ADR 0036 (#183): v3 = v2 + `layout`, open until the first reader release
  after the stack's top; ADR 0037 (#186) gives v3 rich-text fields a
  meaning and reserved `[^id]` for this ADR.
- ADR 0032: the group position is opaque to the server (size and depth
  checked against `maxMessageBytes`, default 4096); its version is chosen
  by the book (B1); a reader accepts only the versions and exact keys it
  knows and ignores anything else as a whole; ordinals are tied to the
  exact book. Today's floor: `maxMessageBytes >= 1400` for counted books
  (largest v2 position 1315 bytes).
- ADR 0039 (#185, PR #188, being implemented): `position.update` gains
  `keepFinished`; an accepted update **without** `keepFinished: true`
  clears every member's "finished" flag. A note open/close is a same-page
  update, so it must set it.

Open for this ADR: the field shape and limits (A), what the v3 validator
does with a bad cross-reference (B), numbering (C), the wire encoding and
compatibility (D), the member override rule (E), how `keepFinished` is set
before and after #185 merges (F), and the v3 life cycle with #190 on top of
the stack (G).

## Options

### A. Field shape and limits

1. **Per-page `notes`: 1-20 strict objects `{ id, title, text }`
   (recommended).** `id` uses the note-ID shape of ADR 0037 D1 (= flag-ID
   shape, length checked before the pattern) and is unique on its page.
   `title`: 1-80 characters, plain text with the short-label rules of
   ADR 0028 (well formed, no bidi control characters) and no line break
   (it is a one-line button label and appears in the banner and the
   announcement). `text`: 1-2000 characters (not blank), well formed, a
   rich-text field (ADR 0037 grammar), markers not allowed. An empty
   `notes: []` is refused like every other empty v2 list (`flags`).
   Limits, checked against the existing caps: 20 notes keeps the open-set
   on the position at most 20 entries (D1, 60 bytes); 80 characters wraps
   to at most two lines at 320 px in the title button (design 4.3) and is
   below the 100 of a flag label; 2000 characters is a short paragraph,
   one tenth of a block text (ADR 0004, 20 000), so 20 open notes stay
   readable under the page. The whole file stays bounded by
   `READER_SRC_MAX_BYTES` (default 5 MiB) as today.
2. Larger caps (50 notes, 200 / 10 000 characters). Room for scholarly
   apparatus, but a 50-entry open-set and long titles in banners and
   buttons; no request asks for it. Raising a cap later needs a new schema
   version once v3 is released.
3. Book-level `notes` referenced from any page. Rejected at Gate 1 (notes
   shared across pages are out of scope) and makes "reset on page change"
   ambiguous.

### B. Bad references in a v3 file

"Bad" = a `[^id]` in a page's rich text that names no note of **that**
page, or a `[^id]` inside a note's `text`.

1. **Refuse the book (recommended)**, consistent with ADR 0037 B1: the v3
   rule hook reports the first problem as `invalid-content`,
   `code: 'invalid-text'`, with the path to the block or note and a detail
   built from constant text and the quoted, truncated ID
   (`note "x" is not in this page's notes`,
   `a note cannot link to another note`). The renderer still shows an
   unknown marker as literal text (defence in depth), so "never throws"
   holds either way. A note that is never referenced is **allowed**
   (listed after the referenced ones, design F8); not an error, because a
   flag can hide every marker of a note and an author may list a general
   note.
2. Accept and render literally. No book is refused for a typo, but the
   mistake is silent for JSON and `?src` authors, and B would then differ
   from ADR 0037 B for the same kind of text error.

### C. Numbering

1. **First appearance in the page's blocks in file order, counting blocks
   a flag hides; then never-referenced notes in list order (recommended,
   design 4.1).** Every member sees the same numbers whatever their flag
   choices, so the leader can say "note 3".
2. Visible blocks only. Numbers have no gaps on each screen, but two
   members with different flags see different numbers for the same note,
   and numbers change when a flag is toggled.

### D. Wire encoding and compatibility

1. **Group position v3 with the page's open notes as a sorted index list,
   chosen by the book (recommended).**

   ```
   v1 { "v": 1, "pageIndex": <int> }                              no repeat, no notes (unchanged)
   v2 { "v": 2, "pageIndex": <int>, "counts": [...] }             repeat, no notes (unchanged)
   v3 { "v": 3, "pageIndex": <int>, "notes": [<int>...] }         notes, no repeat
   v3 { "v": 3, "pageIndex": <int>, "counts": [...], "notes": [...] }  notes and repeat
   ```

   `notes` lists the zero-based indexes, in the page's `notes` array, of
   the notes the leader has open on `pageIndex`: strictly increasing
   integers 0-19, 0 to 20 entries (`[]` = all collapsed, also for a page
   without notes). A book with at least one note on any page always sends
   v3; a book without notes sends exactly today's v1/v2 bytes. Indexes
   (not IDs) follow ADR 0032 A1: no string from the wire is used as a
   key, and the size is bounded. Largest v3 position: page 4999, 256 counts
   of 1000 and 20 open notes = **1375 bytes**, under the existing 1400
   floor, so no operator change.

2. A bitmask integer `"open": 0..1048575`. 44 bytes smaller at most, but
   unreadable in logs and docs, and a 21st note later would need a new
   encoding.
3. Note IDs as strings. Readable, but up to 20 x 35 bytes (pushes the
   largest position to about 2000 bytes, above the documented 1400
   floor), and strings from the wire need pattern and duplicate checks.
4. A separate `notes` key added to v1/v2 without a version bump. Today's
   readers ignore any position with an extra key, and it breaks the rule
   that a format change bumps `v` (ADR 0032 B4).

   Compatibility of D1: released readers (1.x) refuse v3 books and v3
   leader metadata before following, so they never meet a v3 position.
   Builds with #183/#186 but not #184 are never released (G). A new reader
   following a **different version** of the book ("Follow anyway")
   decodes v3 by structure, follows the page, and ignores `notes` that do
   not fit its own page (an index >= that page's note count): never partly
   applied, like counts.

### E. Member override rule

1. **Per-note local override, cleared when the leader's state of that note
   changes (recommended).** A member keeps the last leader open-set seen
   for the group's page (per group, kept across a reconnect) and a map of
   local overrides for the page on screen. Shown state = the override if
   any, else the leader's state when the screen shows the group's page,
   else collapsed. When a new leader open-set arrives for the same page,
   every note whose leader state differs from the previous one loses its
   override. A page change on screen clears every override. A first state
   (join, or no previous state known) clears nothing. This one diff rule
   gives F3, F4, F6 and design D3 ("apply only notes the leader changed
   while you were away") without any extra message.
2. Any leader change clears every override. Simpler, but a leader opening
   note 3 closes the note 1 the member was reading: contrary to Gate 1
   ("until the leader's next open/close **of that note**").
3. No local state for members. Contrary to Gate 1.

   Limit of every option on the opaque position: the member sees net
   changes. If the leader opens and closes a note within one client
   throttle window, the merged update may carry no change and the member
   is not told. Accepted; documented.

### F. `keepFinished` (ADR 0039) before and after #185 merges

1. **One reader helper for every same-page leader update, typed with the
   optional options parameter (recommended).** In
   `apps/reader/src/group/same-page.ts`:

   ```ts
   type UpdateWithOptions = (
     position: JsonValue,
     options?: { keepFinished?: boolean },
   ) => ActionResult<void>;
   export function sendSamePage(
     position: Position,
     value: JsonObject,
     page: number,
     groupPage: number | null,
   ) {
     const update: UpdateWithOptions = position.updatePosition; // assignable before and after #185
     return update(value, { keepFinished: groupPage !== null && page === groupPage });
   }
   ```

   TypeScript accepts a one-parameter function where a function with an
   optional second parameter is expected, so this compiles against today's
   `usePosition()` (the option is dropped at run time, and a server
   without #185 has no flags to keep) and against #185's
   `updatePosition(position, options?)` (the option goes through the
   client throttle's AND merge). Repeat-count sends (ADR 0032) and note
   sends both use it; page moves, `group.create` and "Bring group here"
   never do (they must reset). No order between the PRs is required;
   whichever lands second merges `main` and resolves the expected small
   conflicts in `apps/reader/src/group/*` by keeping this helper (or
   #185's `keepFinishedFor`, which computes the same boolean).

2. Require #185 to merge first and call
   `updatePosition(value, { keepFinished: true })` directly. Simpler code,
   but blocks the stack on an unrelated PR.

### G. v3 life cycle

1. **Extend ADR 0036 D1 to the top of the stack (recommended):** no reader
   release (no `reader-v*` tag, no image) between the #183 merge and the
   merge of the stack's last PR (#190, section repeat counter, which may
   add to v3 too). v3's shape, limits and position v3 freeze with that
   release.
2. Freeze v3 at the #184 merge (as ADR 0036 D1 says today); #190 would
   need v4 if it changes the schema.

## Decision

Accepted at Gate 2 (user, 2026-12-09): **A1, B1, C1, D1, E1, F1, G1**.
v3 (content and group position) freezes with the first reader release
after the top of the stack (#190) merges (G1).

Content (v3, extends ADR 0036 and ADR 0037):

```ts
interface NoteV3 {
  id: string;
  title: string;
  text: string;
}
type PageV3 = PageV3Layout & { notes?: NoteV3[] }; // PageV3Layout: ADR 0036; 1-20 notes, IDs unique per page
```

- New limits (`CONTENT_LIMITS_V3`): `notesPerPage: 20`,
  `noteTitleLength: 80`, `noteTextLength: 2000`; note ID length = `flagIdLength` (32).
- Rich-text fields of ADR 0037 gain note `text`, parsed with the same
  grammar; a `note` node inside it is refused (B1).
- Cross-reference: every `note` node in a page's verse `text`, `parts`
  and paragraph `text` names a note of that page (B1). Unreferenced notes
  are allowed.
- Numbering C1; a note's number and ID never leave the device except as
  its index on the position (D1).
- Fingerprint algorithm unchanged; it hashes the raw file.

Group position: D1 as above. Structure rules (first step, anything else
ignores the whole position): exactly the own keys of its version (v3: `v`,
`pageIndex`, `notes`, and `counts` when present); `notes` a real array of
0-20 integers, each 0-19, strictly increasing. Book rules (second step):
`counts` as ADR 0032 (absent or not fitting: counts ignored); `notes` fits
when every index is below the note count of `pageIndex`'s page; if not,
the page is still followed and the notes are ignored as a whole (the last
good state stays). A v1/v2 position for a notes book moves the page and
leaves note state as it was.

Member rule E1. Leader: its own open-set (tagged with its page) is the
truth; it is seeded from the group position on becoming leader, reset to
`[]` on every page move, sent with every leader position, and sent by a
reconcile effect after offline toggles. A previewing leader's toggles are
local (design D4).

`keepFinished`: F1. Order between #185 and this stack: none required.

## Consequences

- No server, protocol, client-package or CSP change. `maxMessageBytes`
  floor stays 1400.
- Books without notes, and every group on them, send and accept exactly
  today's positions.
- Repeat-count sends move to the shared same-page helper; page moves keep
  resetting #185 flags.
- The leader's open-set is part of the recovery position the sync client
  keeps in `sessionStorage` (ADR 0009, same exception as ADR 0032): note
  indexes only, no text.
- An author must keep every marker matched with a note of its page; a
  typo refuses the book with a precise path.
- The authoring aid (#125) gets no notes syntax in #184: a `[^id]` in a
  `schema: 3` aid input is refused by the reader's own validation pass
  (unknown note). A notes syntax for the aid is a follow-up.
- `docs/conventions.md`, the reader README (schema v3 notes, position v3,
  group behaviour) and `docs/integration-guide.md` describe the result.
