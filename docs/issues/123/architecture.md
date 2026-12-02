# Architecture: #123 feat(reader): display verses (content schema v2)

Inputs: [`spec.md`](spec.md) (24 ACs, Gate 1 of 2026-11-30),
[`design.md`](design.md) (D1-D6, U1/U2 answered 2026-11-30),
`docs/conventions.md`, ADRs 0002, 0003, 0004, 0005, 0006, 0009.

## 1. Repo layout

- Layout: **monorepo** (pnpm workspace `apps/*`, `packages/*`; `git
  submodule status` empty; no turbo/nx). One issue, one branch, one PR.
- Touched: `apps/reader` only (default branch `main`). Checks: `pnpm lint`,
  `pnpm typecheck`, `pnpm test` (root, runs `vitest run` in the reader),
  `pnpm build`, and `pnpm --filter @mosherw/sync-system-reader test:e2e`
  after a build.
- Not touched: `packages/*` (protocol, client, react), `apps/sync-server`,
  compose files, Dockerfiles. No linked issues in other repos.

## 2. Decisions

| ADR | Topic | Recommendation |
|---|---|---|
| [0028](../../decisions/0028-content-schema-v2-verses-and-flags.md) | Content schema v2 shape, limits, fingerprint | `verse` block (`label`, `text` or `parts: [A, B]`), `instruction` block, flat booleans `firstWordEmphasis` / `quoteMarks` / `justify` at document, page and verse level, file-level `flags: [{id, label}]` + block `when: "<id>"`; fingerprint algorithm unchanged |
| [0027](../../decisions/0027-reader-flag-choices-in-local-storage.md) | Where flag choices are kept | `localStorage`, key `reader:v1:flags:<contentId>`, value `{"v":1,"on":[...]}`, guarded and validated; nothing else leaves `sessionStorage` |

Design decisions resolved in this plan (no ADR needed):

- **D1** flag storage: ADR 0027.
- **D2** shared `Dialog`: move `components/group/Dialog.tsx` to
  `components/Dialog.tsx` with its own `Dialog.module.css` (the rules only
  Dialog uses move; rules other group components still use stay in
  `group.module.css`, the close button gets its own copy of the icon-button
  rules). Group code updates its imports. Today group code is bundled
  statically, but a core reading control should not depend on `group/`.
- **D3** quote marks: CSS `::before`/`::after` with `open-quote` /
  `close-quote` and `quotes` per `:lang()` (design 4.4 table). jsdom does not
  compute generated content, so component tests assert the class and that no
  quote glyph is in the text; the e2e test asserts
  `getComputedStyle(body).quotes` per language in Chromium.
- **D4** flag labels: no per-flag `dir`/`lang` in v2 (ADR 0028 C1); labels
  shown with `PlainText` using the document's `dir` and `lang`, `singleLine`.
- **D5** scroll anchoring: manual, in all browsers. Before a flag change is
  applied, record the first rendered block whose bottom is below the sticky
  header (blocks carry `data-block-index` = their index in the file) and its
  `top`; in a `useLayoutEffect` after the change, `window.scrollBy(0, newTop
  - oldTop)`. `.page` gets `overflow-anchor: none` so the browser's own
  anchoring never double-corrects. The pure part (`anchorDelta`) is unit
  tested; the behaviour is checked in e2e.
- **D6** tokens: add `--size-switch-w: 2.75rem` and `--size-switch-h:
  1.5rem` to `tokens.css` (ADR 0002 allows new tokens; no new colours).
- **U1** (user): partly hidden pages show **no marker**.
- **U2** (user): justified verses apply at **every width**.

## 3. Approach

**Validation.** `parseContentValue` already gates on `schemaVersion` before
the schema runs. It now picks `contentSchemaV1` (unchanged, byte for byte)
for 1 and `contentSchemaV2` for 2; `SUPPORTED_SCHEMA` becomes `{1, 2}`.
`contentSchemaV2` is built from strict objects with **no `.default()` and no
`.transform()`**, so the validated value equals the file's data and the
fingerprint stays "a hash of the file" (ADR 0004 D1).

The v2 block is one `z.strictObject` holding every v2 block field as
optional, followed by a `superRefine` that applies the per-type rules
(fields allowed per `type`, exactly one of `text`/`parts` on a verse,
non-blank halves). This keeps error messages in the existing
`describeIssue` shape (`unrecognized_keys`-style "unknown field" for a
field not allowed on that type, using `code: 'custom'` with
`params: { contentCode: 'unknown-field' | 'invalid-value' | 'missing-field' }`
mapped in `describeIssue`), instead of the opaque errors a `z.union` gives.
A document-level `superRefine` checks flag-ID uniqueness and that every
`when` names a declared flag (a `Set`, never an object lookup). Errors use
the existing `InvalidContentCode` values only (AC3): no new codes, no new
`ContentError` kinds, so the status screens are unchanged.

**Types.** `ContentDocumentV1` (from `contentSchemaV1`) and
`ContentDocumentV2`; `ContentDocument = V1 | V2`. Rendering code uses the V2
types (every v2 field is optional, so a V1 document is structurally a V2
one). `metadata.schemaVersion` passes through as today.

**Rendering.** `PageView` filters blocks by the reader's on-flags (keeping
each block's index in the file as its React key and `data-block-index`),
and renders `AllHiddenNotice` when nothing is left. `ContentBlock`
dispatches `verse` to `VerseBlock`, `instruction` to `InstructionBlock`,
`paragraph`/`heading` unchanged. Display options resolve with
`effectiveOption(doc, page, block, key)` = block ?? page ?? document ??
false (next to `blockDir` in `direction/effective.ts`). Verse DOM (logical
order): `<p class="block verse [justify]" dir lang>` → optional
`<bdi class="label" dir>label</bdi>` + `" "` → `<span class="body [quoted]">`
holding `<bdi dir>A</bdi>`, the text node `" – "` in a
`<span class="separator">`, `<bdi dir>B</bdi>` (or the single text with an
optional `<span class="firstWord">`). First word: the run up to the first
whitespace of `text` (or `parts[0]`), only when the effective option is on
and there is no label. Instruction: `<p class="block instruction" dir lang>`
with a `.visually-hidden` `<span lang={uiLang} dir={uiDir}>` holding
`instructionPrefix` + `" "` (`user-select: none`), then the text.
Spacing moves from `gap` to `.page > * + * { margin-block-start:
var(--space-4) }` with `.verse + .verse` and `.instruction + .verse` at
`--space-2` (identical spacing for v1 pages; hidden blocks are not in the
DOM, so "visible neighbours" comes for free).

**Flags.** `src/flags/flag-store.ts` (ADR 0027) is the only `localStorage`
user. `useFlags(doc, store)` returns `{ declared, on: ReadonlySet<string>,
toggle(id), hideAll(), persistent }`; state starts from the store filtered
by the declared IDs. `App` creates the store from `safeLocalStorage()` (a
`safeStorage(lookup, probeKey)` generalisation of `safeSessionStorage`, which
keeps its signature) and passes it through `ReadingRoute` → `GroupReading`
(spread props) → `ReadingScreen`. `GroupReadingOn` adds `inGroup` (same
condition as the banner slot's `inGroup`). `ReadingScreen` owns the hook, the
`SectionsButton` (rendered by `ReaderHeader` in a new slot before
`endSlot`, only when the document declares flags), the `WhatToShowSheet` and
the scroll-anchor hook. The page announcement uses
`pageAnnouncementAllHidden` when the current page has no visible block.
Nothing about flags goes to `onPageChange`, the sync position or group
metadata.

Alternatives rejected: see ADR 0028 A2-A4, B2, C2-C3, D2 and ADR 0027
options 2-4. Also rejected: normalising v1 documents into v2 in the parser
(would change what is hashed) and resolving flags in the loader (flags are
UI state, and the fingerprint must cover hidden blocks, AC18).

## 4. Files

Create:

| Path | What |
|---|---|
| `docs/decisions/0028-content-schema-v2-verses-and-flags.md` | ADR (this commit) |
| `docs/decisions/0027-reader-flag-choices-in-local-storage.md` | ADR (this commit) |
| `apps/reader/src/content/schema-v2.ts` | `contentSchemaV2`, flag-ID pattern + length check, per-type `superRefine`, cross-reference check, V2 types |
| `apps/reader/src/flags/flag-store.ts` | `FlagStore` over a guarded `localStorage`: `read(contentId, declared)`, `write(contentId, on)`, strict `{v:1,on}` codec, delete when invalid or empty |
| `apps/reader/src/flags/use-flags.ts` | Hook: on-set, toggle, hideAll, `persistent` |
| `apps/reader/src/components/Dialog.tsx` | Moved from `components/group/Dialog.tsx` (`git mv`) |
| `apps/reader/src/components/Dialog.module.css` | Dialog/sheet rules moved out of `group.module.css` |
| `apps/reader/src/components/VerseBlock.tsx` | Verse rendering (design 4.1-4.5) |
| `apps/reader/src/components/InstructionBlock.tsx` | Instruction line (design 4.7) |
| `apps/reader/src/components/Verses.module.css` | Verse, label, first word, quotes per `:lang()`, separator, justify, instruction, run spacing |
| `apps/reader/src/components/SectionsButton.tsx` | Header control (design 5.1) |
| `apps/reader/src/components/WhatToShowSheet.tsx` | Sheet with `FlagSwitch` rows, Hide all, Done, group and storage lines (6.2) |
| `apps/reader/src/components/AllHiddenNotice.tsx` | In-page notice (6.3) |
| `apps/reader/src/components/Flags.module.css` | Button, sheet rows, switch, notice |
| `apps/reader/src/navigation/use-scroll-anchor.ts` | D5: capture/restore anchor; pure `anchorDelta` |
| `apps/reader/content/samples/verses-he.json` | v2 sample (AC20, section 9) |
| `apps/reader/test/fixtures/fingerprint-vector-v2.json` | v2 test vector |
| `apps/reader/test/samples-fingerprint.node.test.ts` | Pins the 5 v1 samples' fingerprints as computed on `main` (AC2) |
| `apps/reader/test/content-schema-v2.test.ts` | v2 validation (section 8) |
| `apps/reader/test/flag-store.test.ts` | Storage codec and guards |
| `apps/reader/test/verse-block.test.tsx` | Verse and instruction rendering |
| `apps/reader/test/flags.test.tsx` | Filtering, Sections button, sheet, notice, announcement |
| `apps/reader/e2e/verses.spec.ts` | e2e (AC22) |

Modify:

| Path | What changes |
|---|---|
| `apps/reader/src/content/limits.ts` | `SUPPORTED_SCHEMA` `{1, 2}`; `CONTENT_LIMITS_V2` (section 5) |
| `apps/reader/src/content/schema.ts` | Export V1 types under V1 names; `ContentDocument`/`Page`/`Block` become unions; `isWellFormedText`, `lang`, `contentId` shared with v2 |
| `apps/reader/src/content/parse.ts` | Pick schema by version; map v2 custom issues to existing codes; `pathLabel` adds "flag n"; `FIELD_NAMES` for `label`, `parts`, `when`, `flags`, `id`, the three options |
| `apps/reader/src/direction/effective.ts` | `blockDir` for a verse with `parts` uses `parts[0]`; `effectiveOption` |
| `apps/reader/src/components/ContentBlock.tsx` | Dispatch by type; `PageView` filters by flags, keys/`data-block-index` by file index, renders `AllHiddenNotice` |
| `apps/reader/src/components/ReadingScreen.module.css` | `.page` spacing by margins, `overflow-anchor: none` |
| `apps/reader/src/components/ReadingScreen.tsx` | `flagStore`, `inGroup` props; `useFlags`, sheet state, scroll anchor, all-hidden announcement |
| `apps/reader/src/components/ReaderHeader.tsx` | `sectionsSlot` before `endSlot` |
| `apps/reader/src/group/GroupReading.tsx` | Pass `inGroup`; import `Dialog` from the new path |
| `apps/reader/src/components/group/*.tsx` (ConfirmDialog, GroupSheet, MismatchViews, NowLeadingDialog, People) | `Dialog` import path only |
| `apps/reader/src/components/group/group.module.css` | Remove rules moved to `Dialog.module.css` |
| `apps/reader/src/group/session-store.ts` | `safeStorage(lookup, probeKey)`; `safeSessionStorage` delegates (same behaviour); `safeLocalStorage` |
| `apps/reader/src/app/App.tsx`, `apps/reader/src/main.tsx` | Create and pass the flag store (`flagStorage` prop, tests pass `MemoryStorage`) |
| `apps/reader/src/i18n/en.ts`, `he.ts` | Design section 7 keys |
| `apps/reader/src/styles/tokens.css` | `--size-switch-w`, `--size-switch-h` |
| `apps/reader/test/boundaries.node.test.ts` | `localStorage` referenced only in `flags/flag-store.ts` and `group/session-store.ts` (the guard) |
| `apps/reader/test/dialog.test.tsx` | Import path |
| `apps/reader/test/content-schema.test.ts`, `parse.test.ts` | v1 refuses each v2 field/value; range [1, 2]; version 3 "needs a newer app" |
| `apps/reader/test/fingerprint.node.test.ts` | v2 vector, determinism, each v2 field changes the hash |
| `apps/reader/test/library-plugin.node.test.ts` | v2 sample accepted, listed |
| `apps/reader/test/compare.test.ts` | Leader `schemaVersion: 2` is in range; 3 is `unsupported-schema` |
| `apps/reader/README.md` | Docs (section 11) |
| `apps/reader/CHANGELOG.md` | `## Unreleased` entry |
| `docs/conventions.md` | Rows for ADR 0028 and 0027 (chunk 1) |
| `docs/issues/123/design.md`, `STATE.md` | D1-D6 and U1/U2 recorded as resolved (this commit) |

## 5. Data model: content schema v2

The full shape is in ADR 0028 "Decision". Rules the engineer must keep:

- v1 path untouched: same `contentSchemaV1` object, same error messages; a v1
  file with `label`, `parts`, `when`, `flags`, any option, or
  `type: "verse"`/`"instruction"` is refused (`unknown-field` /
  `invalid-value`).
- Version gate unchanged (missing, invalid, unsupported come first);
  `schemaVersion: 3` → `schema-version-unsupported` (min 1, max 2).
- Per type: `paragraph`/`heading` allow `text, dir, lang, type, when`;
  `verse` allows `type, label, text | parts, dir, lang, when` and the three
  options; `instruction` allows `type, text, dir, lang, when`. Anything else
  is `unknown-field` with the field name.
- `verse` with neither `text` nor `parts` → `missing-field` ("missing text");
  with both → `invalid-value`; `parts` not exactly two strings →
  `wrong-type`; a blank half (only whitespace) or an empty label →
  `empty`.
- `flags` present but empty → `empty`; duplicate ID → `invalid-value`
  ("duplicate flag ..."); `when` naming an undeclared flag → `invalid-value`
  ("unknown flag ..."). Flag-ID length is checked before the regex.
- Every string (label, halves, instruction, flag label) is refused with a
  lone surrogate (`invalid-text`).

Limits (`CONTENT_LIMITS_V2`, fixed for version 2, README table):

| Limit | v2 value |
|---|---|
| Pages, blocks per page, title, `lang`, content ID | as v1 |
| Paragraph/heading `text` | 0-20000 |
| Verse `text` | 1-20000 |
| Verse `parts`, each half | 1-10000 |
| Verse `label` | 1-32 |
| Instruction `text` | 1-500 |
| `flags` entries | 1-32 |
| Flag `id` | 1-32, `^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$` |
| Flag `label` | 1-100 |

No database. Browser storage: one `localStorage` key per book with flags on
(ADR 0027), versioned `v: 1`, strict codec, invalid values deleted.

## 6. Contracts

- **Content files:** schema v2 above; v1 unchanged. Fetched (`?src`) and
  bundled files go through the same parser (ADR 0006 byte cap and origin
  allow-list unchanged).
- **Fingerprint:** algorithm unchanged; covers every v2 field including
  `flags`, `when` and hidden blocks (AC4, AC18).
- **Group metadata / sync:** `{contentId, fingerprint, schemaVersion}`
  unchanged; position payload `{v:1, pageIndex}` unchanged; no flag is ever
  sent (AC19). An app on 1.0.0 meeting a v2 leader gets `unsupported-schema`
  (block) as documented.
- **Storage key:** `reader:v1:flags:<contentId>` → `{"v":1,"on":[<flag
  id>...]}` (≤ 32 unique IDs matching the flag-ID pattern).
- No HTTP, realtime or protocol contract changes.

Docker impact: none (no new env variable, port, file or dependency; the
sample ships with the existing content directory).

Docs impact: `apps/reader/README.md` (section "Content schema" gains v2:
shape, limits, example, display rules, flags; "Schema-version policy" →
"1 to 2"; "Fingerprint" gains the v2 vector; "Reloads, phone locks and
storage" gains the `localStorage` flag key and the shared-device note),
`apps/reader/CHANGELOG.md` (`## Unreleased` entry; the version bump stays
with the release process), `docs/conventions.md` (ADR rows, chunk 1). No
change to `docs/protocol.md`, `docs/integration-guide.md`,
`docs/operator-guide.md`.

## 7. Risks and edge cases

- **v1 regression (AC2):** the v1 fingerprints are pinned by a test written
  *before* the parser changes (chunk 2), so any drift fails CI.
- **zod output drift:** a `.default()`, `.transform()` or `.catch()` in the
  v2 schema would change hashed data; the v2 fingerprint test hashes the raw
  `JSON.parse` value and the validated value and expects them equal.
- **Bidi:** labels and halves are isolates with the verse direction; the
  separator's no-break space keeps the dash with A. Mixed-direction sample
  page covers RTL page + LTR verse with numeric label, digits-only RTL label,
  LTR instruction in an RTL book, part A ending in `?`.
- **`dir: "auto"` on a two-part verse** uses `parts[0]`.
- **All blocks hidden + group:** the page exists; counter, progress, index
  unchanged; leader moves land on it normally.
- **Storage:** blocked, throwing or full storage → toggles work in memory,
  sheet shows `flagsNotSaved`; invalid stored JSON deleted; stored IDs not
  declared by the book ignored.
- **Safari scroll anchoring:** manual anchoring everywhere; e2e is Chromium
  only, so Safari is checked by hand in QA (noted in the test plan).
- **Justify on narrow phones (U2):** accepted by the user.
- **Large files:** cross-reference check is O(blocks) with a `Set`; limits
  are the v1 ones plus small per-field caps.

## 8. Security-sensitive areas

Security-sensitive: yes

- **Parsing and validating untrusted content** (`?src` fetched files and
  bundled files): new schema code in `content/schema-v2.ts` and
  `content/parse.ts`, including a new regex (flag ID; length checked first,
  bounded pattern), cross-reference checks, prototype-safe lookups (`Set`,
  own properties only; `__proto__` stays an unknown field), and error
  messages that quote file values (existing 40-character truncation).
- **Rendering external text**: labels, halves, instructions and flag labels
  rendered only as React text children / `PlainText`; quote marks from CSS
  only; no HTML sinks (ESLint rule and Trusted Types unchanged).
- **New persistent browser storage** (`localStorage`, ADR 0027): read values
  are untrusted (strict codec, deleted when invalid, filtered by declared
  IDs); the data persists after the tab closes and can reveal observance on a
  shared device (documented; "Hide all" removes it). Only one module touches
  `localStorage` (boundaries test).
- Not touched: auth, tokens, group membership, server, protocol, secrets,
  crypto (fingerprint algorithm unchanged), dependencies (none added).

Implementer model: opus
Reason: security-sensitive parsing of external files and new browser storage,
two ADRs, a new schema version and ~25 files.

## 9. Sample content (AC20)

`apps/reader/content/samples/verses-he.json`, `contentId
"samples/verses-he"`, `schemaVersion: 2`, `lang: "he"`, `dir: "rtl"`. Text:
public domain only (Hebrew Bible, traditional Hanukkah blessings and *Maoz
Tzur*, KJV Psalm 23 for English). Flags: `first-night` ("לילה ראשון"),
`friday` ("ערב שבת"). Pages:

1. Hanukkah lighting: instruction "לפני ההדלקה מברכים:", two blessings as
   verses, the *Shehecheyanu* verse with `when: "first-night"`, an
   instruction with `when: "friday"`, a page-level `quoteMarks: true`.
2. Psalm 30 (or 23) with Hebrew letter labels (`א`, `ב`, ...), two-part
   verses, `justify: true` at page level, one verse with `justify: false`.
3. *Maoz Tzur* stanza without labels, `firstWordEmphasis: true`.
4. Mixed: an LTR KJV verse with label `"1"` and parts, part A ending in
   `?`; a digits-only label on an RTL verse; an LTR instruction.
5. A page whose blocks all have `when: "first-night"` (all-hidden notice,
   one flag), and page 6 with blocks under both flags (notice with "Choose
   what to show").

## 10. Test plan

| AC | Test |
|---|---|
| AC1 | `content-schema-v2.test.ts`: minimal and full v2 files accepted; `parse.test.ts`: range [1, 2] |
| AC2 | `samples-fingerprint.node.test.ts` (5 v1 samples pinned from `main`); existing v1 vector and v1 tests unchanged; component snapshot-free checks that v1 pages render the same elements |
| AC3 | v1 + each v2 field/value refused; unknown field on each v2 level and type; malformed v2 cases (section 5) each with its code; version 3 unsupported; `compare.test.ts` leader v2/v3 |
| AC4 | `fingerprint.node.test.ts`: v2 vector, key order/whitespace, each v2 field changes the hash, raw vs validated value equal |
| AC5 | README limits table; limit tests at max and max+1 for each v2 cap |
| AC6-AC10 | `verse-block.test.tsx`: label + space, none without label, accent class, first word on/off/inherit/override/with label, `quoted` class and no glyph in `textContent`, separator text `" – "` outside both halves, justify class only on verses, closest-wins at each level |
| AC11 | instruction class, hidden prefix with interface `lang`, no options applied even when inherited |
| AC12 | `dir`/`lang` on verse, label and halves in RTL/LTR and mixed page; `auto` with parts |
| AC13 | existing ESLint HTML-sink ban; tokens only (review); contrast pairs reused (design 10) |
| AC14, AC16, AC18 | `flags.test.tsx`: hidden when off, shown when on, page count/counter/progress unchanged; fingerprint covers `when` blocks |
| AC15 | `flag-store.test.ts` (memory, throwing, invalid JSON, unknown IDs, empty removes key); `flags.test.tsx`: Sections button only with flags, sheet switch role/`aria-checked`, Hide all, Done/Esc focus return, persistence across remount, `flagsNotSaved` line |
| AC17 | notice with one flag ("Show ...") and several ("Choose what to show"), group line, `pageAnnouncementAllHidden` |
| AC19 | `flags.test.tsx` with the fake sync client: positions sent are `{v:1,pageIndex}` only; no flag in metadata |
| AC20 | `library-plugin.node.test.ts`: sample valid and listed |
| AC21 | `i18n.test.ts` (existing parity test) covers the new keys |
| AC22 | `e2e/verses.spec.ts` (Chromium): open `samples/verses-he`, see a label, a two-part line with the dash, an instruction; toggle `first-night` in the sheet and see the block appear; reload keeps it; quote glyphs via computed `quotes`; scroll anchor keeps the top block in place |
| AC23 | Docs chunk (QA checks README, CHANGELOG, ADR status, conventions) |
| AC24 | Roles and names in component tests; QA screen-reader pass; Safari scroll-anchor check by hand |

Checks per commit: `pnpm lint`, `pnpm typecheck`, `pnpm test`; `pnpm build`
and `test:e2e` before marking the PR ready.

## 11. Implementation chunks

1. `docs(adr): accept 0028 content schema v2 and 0027 flag storage`:
   ADR status Accepted with the user's choices, `docs/conventions.md` rows.
2. `test(reader): pin the v1 sample fingerprints`: values computed on the
   current code, before any parser change.
3. `feat(reader): accept content schema v2`: `limits.ts`, `schema.ts`,
   `schema-v2.ts`, `parse.ts`, `effective.ts`, with validation, fingerprint
   (v2 vector fixture), compare and parse tests.
4. `refactor(reader): move Dialog out of the group components`: `git mv`,
   CSS split, import paths, `dialog.test.tsx`.
5. `feat(reader): render verse and instruction blocks`: `VerseBlock`,
   `InstructionBlock`, `Verses.module.css`, `ContentBlock` dispatch, page
   spacing, `instructionPrefix` strings, tests.
6. `feat(reader): keep flag choices in localStorage`: `safeStorage`,
   `flag-store.ts`, `use-flags.ts`, boundaries test, store tests.
7. `feat(reader): add the sections control and what-to-show sheet`: tokens,
   `SectionsButton`, `WhatToShowSheet`, block filtering, `ReadingScreen`/
   `ReaderHeader`/`GroupReading`/`App`/`main` wiring, strings, tests.
8. `feat(reader): show a notice on pages with every block hidden`:
   `AllHiddenNotice`, announcement, scroll anchoring, tests.
9. `feat(reader): add a verse sample book`: `verses-he.json`, library test.
10. `test(reader): cover verses and flags end to end`: `e2e/verses.spec.ts`.
11. `docs(reader): document content schema v2 and flags`: README,
    CHANGELOG `## Unreleased`.
