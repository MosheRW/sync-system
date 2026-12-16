# Architecture: #190 feat(reader): repeat counter for a whole section, not only a verse

Inputs: [`spec.md`](spec.md) (Gate 1, 2026-12-09), [`design.md`](design.md)
(D1-D6, O1-O4), [`STATE.md`](STATE.md), `docs/conventions.md`, ADRs 0004,
0028, 0032, 0036 (#183), 0037 (#186), 0038 (#184), 0039 (#185, on
`feat/185-finished-button`), the plans
[`../183/architecture.md`](../183/architecture.md),
[`../186/architecture.md`](../186/architecture.md),
[`../184/architecture.md`](../184/architecture.md) and their `security.md`,
and the downstream plan (MosheRW/sync-system-Hanukca PR #6: one page, two
counted sections, N = 7 each; the first is a heading plus 1 block, the second
a heading plus 16 numbered blocks).

Stack: **#183 (PR #189) -> #186 (PR #191) -> #184 (PR #192) -> #190 (this)**.
Merge bottom-up. This branch has `feat/184-reader-linked-notes` merged in (a
merge commit, never a rebase).

## 1. Repo layout

- Layout: **monorepo** (pnpm workspace `apps/*`, `packages/*`;
  `git submodule status` is empty; no turbo/nx). One issue, one branch, one PR.
- Touched: `apps/reader` only (`src/content`, `src/repeat`, `src/components`,
  `src/group` (types/names only), `src/i18n`, `content/samples`, tests, e2e,
  README/CHANGELOG) plus `docs/`. Checks: `pnpm lint`, `pnpm typecheck`,
  `pnpm test`, `pnpm build`, then
  `pnpm --filter @mosherw/sync-system-reader test:e2e`.
- Not touched: `apps/sync-server` (AC "no server change"), `packages/*`,
  `server/headers.ts` (CSP), Dockerfiles, compose.
- Linked issue in another repo: none needed. Downstream
  MosheRW/sync-system-Hanukca#5 already exists and waits for this one.
- **Code dependencies:** everything here builds on code that the lower PRs'
  plans create: `schema-v3.ts` and `checkV3Rules` (#183), the inline hook (#186),
  `notes.ts`, `same-page.ts` and the `leaderPosition` composer (#184).
  Implementation starts once those are implemented on their branches and
  merged into this one (merge, not rebase). Chunks 2 and 3 are mostly
  pure-module work and can start earlier against the planned APIs.

## 2. Decisions

| ADR | Topic | Recommendation |
|---|---|---|
| [0040](../../decisions/0040-counted-sections-in-schema-v3.md) (Proposed) | wrapper fields, allowed children, position encoding, name, page limits, v3 life cycle | **A1**: `{type:"section", repeat, blocks, label?, when?}` and nothing else; `label` 1-80; children inherit from the page. **B1**: any non-section child; no nested section, no verse `repeat`, no child `when`. **C1**: shared ordinals in the existing `counts`; no new position version; sizes unchanged (max 1375 bytes, floor 1400). **D1**: name = `label`, else the first non-blank heading child, else "section n" (hidden sections included). **E1**: page cap of 1000 counts wrappers + children; anchor on the wrapper. **F1**: v3 freezes with the first reader release after #190. |

Design points resolved here (design.md section 10):

- **D1 (rule)**: `::before` on the wrapper, placed in the column gutter by
  `--section-rule-offset` (see 4.2). Nothing between `.article` and `.page`
  clips overflow today (`overflow: hidden` exists only in the header). An
  e2e assertion pins this.
- **D2 (gaps)**: the wrapper is a `.page` child, so `.page > * + *` gives it the
  page gap. Its body gets the same rule (`.sectionBody > * + *`), and the
  verse-run sibling rules in `Verses.module.css` already match siblings inside
  it. The footer row uses `var(--verse-run-gap, var(--space-2))`.
- **D3 (`layout` on the wrapper)**: refused (ADR 0040 A1). Children take
  `layout` like any block.
- **D4 (children, heading name)**: ADR 0040 B1 and D1. The name comes from the
  first non-blank heading **anywhere** in the section.
- **D5 (`RepeatCounter` API)**: the prop `verseName` is renamed to `itemName`.
  New optional prop `reserveReset` (section 4.3). Verse counters pass neither
  and render exactly as today.
- **D6 (validator messages)**: section 5.1.

**One deviation from the design**, recorded in STATE: design 6.1 asks for
`aria-labelledby` on the heading when the name comes from a heading. The plan
uses `aria-label` with the same computed (truncated) name in every case. The
accessible name is the same, there is no ID plumbing into `ContentBlock`, and
a 20 000-character heading can't become a 20 000-character group name.
Gate 2 may veto this.

## 3. Approach

Nearly all of the group plumbing from #124 and #184 is reused unchanged,
because a section is just one more **counted item keyed by its top-level
`(pageIndex, blockIndex)`**:

1. **Schema (v3 only)**: `type: "section"` joins the v3 block union. The
   structure step allows `blocks` on a top-level block only. The v3 rule pass
   walks sections and their children (5.1). One shared iterator,
   `forEachBlockV3`, gives the #186 and #184 hooks the child blocks too.
2. **Repeat table** (`content/repeat.ts`): `CountedVerse` becomes
   `CountedItem` (`kind: 'verse' | 'section'`). The table walks top-level
   blocks in file order. Its keys, stride and `ordinalOf` are unchanged.
   `table.verses` is renamed `table.items`.
3. **Names** (`repeat/name.ts`): `countedName(item, t, format)` replaces the
   direct `verseName` calls in `ReadingScreen` and `useGroupRepeat`.
4. **Rendering**: `ContentBlock` dispatches `section` to a new
   `RepeatSection` (group wrapper, gutter rule, body that renders children
   through `ContentBlock`, footer row with `RepeatCounter reserveReset`).
   `visibleBlocks` is unchanged: `when` is only on the wrapper.
5. **Group**: no new code path. A section tap calls the same
   `RepeatView.onCount(pageIndex, blockIndex)`, so `useGroupRepeat` `send`
   (since #184: `sendSamePage(leaderPosition(page))`, `keepFinished: true`),
   the reconcile, offline taps, seeding, member copies, the throttled
   announcer and the Reset confirmation all apply as they are.
6. **Position**: no format change. `decodeGroupPosition` compares against
   `table.items.length` (rename only).

Rejected (briefly):

- A second counter subsystem for sections (duplicated state and sends).
- A new position key or version (ADR 0040 C2).
- A recursive zod schema (nesting is refused anyway, and a fixed two-level
  shape keeps the structure step linear).
- A boxed or tinted section (design 4.1: it breaks spread justification).

## 4. Rendering details

### 4.1 `RepeatSection` (`src/components/RepeatSection.tsx`)

```tsx
<div role="group" aria-label={name} className={s.section} data-block-index={index}
     data-section="" data-done={done ? '' : undefined}>
  <div className={s.sectionBody}>
    {section.blocks.map((child, c) => <ContentBlock key={c} doc page block={child}
        /* no index: no data-block-index; no pageIndex/repeat: children never count */
        renderNote={...} />)}
  </div>
  {info !== null ? <div className={s.sectionFooter}><RepeatCounter ... reserveReset /></div> : null}
</div>
```

- `info = repeat.countFor(pageIndex, index)`. When it is `null` (a member
  before the position is known), there is no footer (as #124: no badge until
  known).
- `name = countedName(item, t, format)` (4.4). The section's `item` comes
  from the repeat table through a new optional `RepeatView.itemAt(pageIndex,
  blockIndex)`, or from passing `table` down. The engineer picks the smaller
  diff and keeps one source.
- Children: `blockDir(doc, page, child)`, `lang = child.lang ?? page.lang`,
  and `blockLayout(doc, page, child)` (#183). The wrapper is skipped in every
  "closest wins" lookup (ADR 0040 A1). The children of a hidden section are
  never rendered (the wrapper isn't in `visibleBlocks`).
- `data-block-index` sits on the wrapper only (ADR 0040 E1). The scroll anchor
  (`navigation/use-scroll-anchor.ts`) needs no change.
- Note markers (#184) inside children use the page's marker renderer and ref
  map exactly as outside a section. `NotesSection` stays after all blocks
  (design F5).

### 4.2 CSS (`src/components/RepeatSection.module.css`, tokens only)

- `.section { position: relative; }`.
  `.section::before { content: ''; position: absolute; inset-block: 0;
  inset-inline-start: calc(-1 * var(--section-rule-offset) - var(--focus-ring) / 2);
  inline-size: var(--focus-ring); border-radius: var(--radius-pill);
  background: var(--color-text-muted); }`.
  `.section[data-done]::before { background: var(--color-accent); }`.
  `@media (forced-colors: active) { .section::before { background: CanvasText; } }`.
- `--section-rule-offset` is set next to the padding it halves, in
  `ReadingScreen.module.css`: on `.article`, `calc(var(--space-4) / 2)`; in the
  `min-width: 640px` block, `calc(var(--space-8) / 2)`; on the #183 spread
  article class, `calc(var(--spread-pad) / 2)`. These are new declarations of
  a custom property. Standard books without sections compute identical
  styles.
- `.sectionBody { display: flex; flex-direction: column; }` and
  `.sectionBody > * + * { margin-block-start: var(--page-block-gap, var(--space-4)); }`.
  The verse-run rules already win between consecutive verses (two classes).
- `.sectionFooter { display: flex; flex-wrap: wrap; justify-content: flex-end;
  margin-block-start: var(--verse-run-gap, var(--space-2)); }`. `flex-end`
  in a flex row follows `dir`, so the footer sits at the inline end. The
  footer's `dir` is the page/content direction. The cluster keeps the
  interface `dir` that `RepeatCounter` already sets.
- No colour transition (design 6.4: instant).

### 4.3 `RepeatCounter` changes

- Rename the prop `verseName` to `itemName` (every caller is updated).
- `reserveReset?: boolean`. When it is true, `mode === 'interactive'`,
  `onReset` is defined and `count === 0`, render
  `<span className={styles.resetSlot} aria-hidden="true" />` with the Reset
  button's box size and `visibility: hidden`. It is not focusable and not in
  the accessibility tree. With `count > 0` the real Reset button is shown, as
  today. Members (`readonly`) get no slot.

### 4.4 Names (`src/repeat/name.ts`)

```ts
export function countedName(item: CountedItem, t: Messages, format: Format): string;
// verse:   verseName(item.label, item.number, t, format)            (unchanged #124 text)
// section: label   -> FSI + collapse(label) + PDI
//          heading -> FSI + truncate80(collapse(item.heading)) + PDI
//          else    -> format(t.repeatSectionN, { n: item.number })
```

`verseName` moves here from `RepeatCounter.tsx` and is re-exported from there
so existing imports keep compiling. `collapse` is the existing single-line
regex. `truncate80` cuts at 80 code points and adds "…" (never inside a
surrogate pair).

### 4.5 Repeat table (`src/content/repeat.ts`)

```ts
export interface CountedItem {
  readonly ordinal: number;
  readonly kind: 'verse' | 'section';
  readonly pageIndex: number;
  readonly blockIndex: number;            // top-level index
  readonly total: number;                 // repeat
  readonly number: number;                // verse: order among the page's top-level verses (#124);
                                          // section: order among the page's sections, hidden included
  readonly label: string | undefined;
  readonly heading: string | undefined;   // section: first non-blank heading child text; verse: undefined
}
export interface RepeatTable { readonly items: readonly CountedItem[]; ordinalOf(p, b): number | undefined }
```

- `buildRepeatTable` accepts `schemaVersion >= 2` (#183 already changes the
  `=== 2` check). It walks top-level blocks only. Verses inside sections
  never have `repeat`, and they don't count toward the "verse n" numbering of
  top-level verses. This keeps #124's numbering unchanged for every existing
  book.
- `countInfo` / `RepeatView.countFor` return `{ count, total }` plus the item
  (or the caller looks it up). The `verseNumber` field is replaced by the
  item's `number`.
- Every `table.verses` user is renamed: `repeat/counts.ts`, `repeat/view.ts`,
  `repeat/use-repeat-counts.ts`, `group/position.ts`,
  `group/use-group-repeat.ts`, `ReadingScreen.tsx`, and the #184 composer if
  it reads it.

### 4.6 Shared block walk (`src/content/blocks.ts`)

```ts
/** Every block of a page in file order: top-level blocks, and a section's children right after the section. */
export function forEachPageBlock(page: PageV3,
  visit: (block: BlockV3 | ChildBlockV3, path: readonly (string | number)[], inSection: boolean) => void): void;
```

It is used by:

- the #186 inline-grammar hook (children's `text`/`parts` are rich text);
- the #184 notes cross-reference check and the note numbering in
  `content/notes.ts` (C1: a section's children are numbered in place);
- the #183 header banner's "first visible heading of the page". A heading
  inside a **visible** section counts. A hidden section's headings don't.
  Without this, the downstream page 4 would show no banner line 2.

It is O(blocks), never recursive beyond one level, and pure.

### 4.7 i18n

New key `repeatSectionN`: en `section {n}`, he `קטע {n}` (design 7). Every
other string is #124's. The existing parity test covers both files.

## 5. Contracts

### 5.1 Content schema v3 additions (ADR 0040)

Structure step (`schema-v3.ts`, zod, strict, no transforms):

- The top-level block object = #183's v3 block fields, plus `type` in
  `['paragraph','heading','verse','instruction','section']`, plus
  `blocks: z.array(childBlockSchemaV3).min(1).max(blocksPerPage).optional()`.
- The child block object = the same v3 block fields with the same `type`
  enum, plus `blocks: z.unknown().optional()`. That last field exists only so
  that step 2 can name a nested section precisely. It is never read before
  step 2 refuses it.
- `label` stays one field with the verse cap (32) in the shared shape. For a
  section, step 2 enforces 1-80 instead, so the zod `label` max becomes 80
  and the verse rule in step 2 checks `<= 32`. Alternative: keep zod at 32 for
  verses and give sections their own key. The engineer picks the variant
  that keeps v2 output byte-identical (v2 schema untouched). The v3 test pins
  the messages either way.

Rule step (`checkV3Rules`, after the flags check, in this order, first
problem wins):

| # | Rule | Code | Detail (CLI English) | Path |
|---|---|---|---|---|
| 1 | page total (top-level blocks + all children) <= 1000 | `too-many` | `has more than 1000 blocks, counting the blocks inside sections` | `Page p` |
| 2 | section fields only `type, repeat, blocks, label, when` | `unknown-field` | `unknown field "x"` | `Page p, block b` |
| 3 | section has `repeat` | `missing-field` | `missing repeat` | same |
| 4 | section has `blocks` (an empty list is caught by zod: `has no blocks`) | `missing-field` | `missing blocks` | same |
| 5 | section `label` 1-80 (well formed, no bidi control: zod) | `too-long` | `label is longer than 80 characters` | same |
| 6 | section `when` declared | `invalid-value` | `unknown flag "x"` (existing) | same |
| 7 | `blocks` on a non-section block | `unknown-field` | `unknown field "blocks"` | same |
| 8 | child `type: "section"` | `invalid-value` | `a section cannot contain another section` | `Page p, block b, inner block c` |
| 9 | child verse with `repeat` | `invalid-value` | `a verse inside a counted section cannot have its own repeat` | same |
| 10 | child with `when` | `invalid-value` | `a block inside a section cannot have its own condition; put "when" on the section` | same |
| 11 | child `blocks` present (non-section) | `unknown-field` | `unknown field "blocks"` | same |
| 12 | every v2/v3 per-type rule on the child (`checkBlockV2` with the v3 map) | as today | as today | same |
| 13 | counted items (top-level verse `repeat` + sections) <= 256 | `too-many` | `has more than 256 counted verses and sections` | the 257th item |
| 14 | #186 inline grammar and #184 note markers in children | as #186/#184 | as #186/#184 | child path |

- `section` in a v1/v2 file: refused by the v1/v2 `type` enum as today
  (`invalid-value`, `unknown block type "section"`). The v2 schema is not
  edited.
- `pathLabel` (`parse.ts`): a second `blocks, n` after a block renders as
  `inner block n+1`. `FIELD_NAMES` is unchanged (`repeat`, `blocks`,
  `label` exist).
- Implementation shape: `schema-v2.ts` exports `checkFlags` and
  `checkBlockV2(block, declared, quote, allowed)` (today's `checkBlock`, with
  its path relative to the block). v2's `checkV2Rules` keeps its own loop and
  output. `checkV3Rules` runs its own page loop (rules 1-13), then the hook
  list (#186, #184) over `forEachPageBlock`. ALLOWED_FIELDS_V3 gains
  `section -> {type, repeat, blocks, label, when}`.
- Types: `SectionBlockV3`, `ChildBlockV3`, `BlockV3` as in ADR 0040. The
  renderer's `Block` union gains `section`. TypeScript's exhaustiveness flags
  every `block.type` switch: `ContentBlock`, the table builder,
  `direction/first-strong.ts` callers, and the #183 banner helper.
- Fingerprint: unchanged algorithm. New vector
  `test/fixtures/fingerprint-vector-v3-sections.json`. The v1/v2/v3 vectors
  stay byte-identical.

### 5.2 Group position (unchanged format, ADR 0040 C1)

```
v1 { "v": 1, "pageIndex": n }                                  no counted items, no notes
v2 { "v": 2, "pageIndex": n, "counts": [...] }                 counted items (verses and/or sections), no notes
v3 { "v": 3, "pageIndex": n, ["counts": [...],] "notes": [...] }  notes (ADR 0038)
```

- `counts[k]` = count of counted item k (top-level verse with `repeat` or a
  section), in file order, hidden ones included.
- Step 2 fit: `counts.length === table.items.length` and
  `counts[k] <= items[k].total`. Otherwise the counts are ignored as a whole
  (as today).
- Sizes: unchanged. The cap is 256 items, so the largest v2 position is 1315
  bytes and the largest v3 position is **1375 bytes**. The **`maxMessageBytes`
  floor stays 1400**. The README sentence is widened to "books with `repeat`,
  counted sections or notes".
- Compatibility: released readers (`[1, 2]`) refuse v3 books
  (`schema-version-unsupported`) and v3 leader metadata
  (`unsupported-schema`), so they never decode a sections position.
  Intermediate stack builds are never released (ADR 0040 F1).

### 5.3 `keepFinished` (ADR 0039) and sends

- Section tap and Reset go through `useGroupRepeat` `send`, which #184 routes
  through `sendSamePage(position, leaderPosition(groupPage), page, groupPage)`.
  The result is `keepFinished: true` on the group's page. No new caller of
  `updatePosition`.
- Page moves, `group.create` and "Bring group here" stay unchanged (they
  reset finished flags).
- Test: the fake `updatePosition` records its second argument. A section tap
  in a book with sections and notes sends `{ keepFinished: true }` and a
  payload that holds both the counts and the open notes (5.5).
- If #185 (PR #188) is merged into the stack by the time of implementation,
  the e2e also checks that a member's finished flag survives a section tap
  (5.5). Otherwise the unit argument test covers the AC, and STATE records
  that.

### 5.4 No server, protocol or client-package change

`apps/sync-server` and `packages/*` are untouched (AC). A test/CI check isn't
needed beyond the diff, and QA verifies it with
`git diff --stat origin/feat/184-reader-linked-notes -- apps/sync-server packages`.

## 6. Files

### Create

| Path | What |
|---|---|
| `docs/decisions/0040-counted-sections-in-schema-v3.md` | ADR (Proposed, this commit) |
| `apps/reader/src/content/blocks.ts` | `forEachPageBlock` shared walk (4.6) |
| `apps/reader/src/repeat/name.ts` | `countedName`, `verseName` (moved), truncate/collapse |
| `apps/reader/src/components/RepeatSection.tsx` | wrapper, body, footer (4.1) |
| `apps/reader/src/components/RepeatSection.module.css` | rule, body gaps, footer (4.2) |
| `apps/reader/content/samples/sections-mixed.json` | v3 sample with **invented** text only (5.5) |
| `apps/reader/test/content-schema-v3-sections.test.ts` | every rule of 5.1 at the limit and one over |
| `apps/reader/test/repeat-section.test.tsx` | component: group name, rule, footer, reserved Reset slot, hidden, RTL, notes inside |
| `apps/reader/test/repeat-name.test.ts` | `countedName` fallbacks, truncation, isolates |
| `apps/reader/test/fixtures/fingerprint-vector-v3-sections.json` | fingerprint vector |
| `apps/reader/e2e/sections.spec.ts` | two clients + late joiner + offline (5.5) |

### Modify

| Path | What |
|---|---|
| `apps/reader/src/content/schema-v3.ts` (#183/#186/#184) | `section` type, structure split top/child, rules 1-13, hook walk via `forEachPageBlock`, types |
| `apps/reader/src/content/schema-v2.ts` | export `checkFlags`, `checkBlockV2` (no behaviour change) |
| `apps/reader/src/content/limits.ts` | `sectionLabelLength: 80` in `CONTENT_LIMITS_V3` |
| `apps/reader/src/content/parse.ts` | `inner block n` path label |
| `apps/reader/src/content/schema.ts` | `Block` union with `section` |
| `apps/reader/src/content/repeat.ts` | `CountedItem`, sections in the table, `items` rename |
| `apps/reader/src/content/notes.ts` (#184) | numbering and markers through `forEachPageBlock` |
| `apps/reader/src/repeat/view.ts`, `counts.ts`, `use-repeat-counts.ts` | `items` rename; `countFor` returns the item number |
| `apps/reader/src/components/RepeatCounter.tsx` | `itemName` prop, `reserveReset`, re-export `verseName` |
| `apps/reader/src/components/RepeatCounter.module.css` | `.resetSlot` |
| `apps/reader/src/components/VerseBlock.tsx` | `itemName` prop |
| `apps/reader/src/components/ContentBlock.tsx` | dispatch `section` -> `RepeatSection` |
| `apps/reader/src/components/ReadingScreen.tsx` | `countedName` in the solo announcements |
| `apps/reader/src/components/ReadingScreen.module.css` | `--section-rule-offset` on `.article` (+ 640 px, + spread) |
| `apps/reader/src/components/ReaderHeader.tsx` or the #183 banner helper | first visible heading via `forEachPageBlock` |
| `apps/reader/src/group/use-group-repeat.ts` | `countedName`; `items` rename |
| `apps/reader/src/group/position.ts` | `items` rename; doc comment (counted items) |
| `apps/reader/src/i18n/en.ts`, `he.ts` | `repeatSectionN` |
| `apps/reader/test/repeat-table.test.ts`, `repeat-counter.test.tsx`, `group-repeat.test.tsx`, `position.test.ts`, `content-block.test.tsx`, `reading-screen.test.tsx`, the #183 banner test, the #184 `note-table.test.ts`, the #186 inline-hook test | sections cases (section 9) |
| `apps/reader/test/fingerprint.node.test.ts`, `samples-fingerprint.node.test.ts`, `library-plugin.node.test.ts` (if it counts samples) | new vector and sample |
| `apps/reader/e2e/trusted-types.spec.ts` | `samples/sections-mixed` in `BOOKS` |
| `apps/reader/test/readme.node.test.ts` | README mentions sections |
| `apps/reader/README.md`, `apps/reader/CHANGELOG.md`, `docs/integration-guide.md`, `docs/conventions.md`, `docs/roadmap.md` | docs (section 8) |
| `docs/issues/190/STATE.md` | phase, PR, deviations |

About 10 product files change, plus tests and docs.

## 7. Data model, Docker, compose

- No database. Content schema v3 gains `section` blocks (5.1). v1/v2 files and
  all existing fingerprints are unchanged.
- `Docker impact: none` (the sample ships in `dist/` like the others).

## 8. Docs impact

- `apps/reader/README.md`, "Content schema version 3": a new subsection
  **Counted sections**. It covers the fields, limits, allowed children, the
  forbidden combinations with their error texts, the name rule, the hidden
  behaviour and the shared 256 cap, with an invented example (two sections,
  N = 7). "Group position format": `counts` ordinals cover counted verses and
  sections, and the 1400 floor sentence is widened. "Repeat counters":
  sections behave like verses (solo, leader, members, late joiners, offline).
  "Authoring aid": no section syntax yet.
- `docs/integration-guide.md`: one sentence on `counts` ordinals covering
  sections.
- `apps/reader/CHANGELOG.md` "Unreleased": counted sections.
- `docs/conventions.md` (ADR chunk): row "Counted sections (#190)" ->
  ADR 0040; next free ADR number 0041.
- `docs/roadmap.md` "Work after the PRD": the #190 line (stack top; the v3
  freeze moves to its release).
- No `docs/protocol.md` change.

## 9. Test plan (mapped to acceptance criteria)

All fixture text is invented ("Passage A, line one", weather, a kitchen, a
walk). Nothing is Hanukkah, liturgical or Sefaria text.

**Sample `samples/sections-mixed.json`** (v3, `flags`, one note page):

- Page 1 (en): heading; section A (heading "Passage A" + paragraph, N = 7);
  section B (heading "Passage B" + 3 labelled verses, N = 7); a counted verse
  after them (N = 3).
- Page 2 (en): a section with `label` "Morning lines" (paragraph + instruction,
  N = 2); a section with no heading and no label (N = 4, "section 2"); a
  section with `when: "extra"` (N = 5, hidden by default); a section whose
  paragraph has a `[^n1]` note marker, plus the page's `notes`.
- Page 3 (he, `layout: "spread"`): a section with a Hebrew heading + 2 verses
  (N = 7), invented Hebrew text.
- Total: 8 counted items. The ordinals are listed in the test as constants.

| AC | Unit / component | Browser (`e2e/sections.spec.ts`) |
|---|---|---|
| Section marked N times, N range | `content-schema-v3-sections.test.ts`: `repeat` 2 and 1000 accepted; 1, 1001, 2.5, `"3"`, missing -> exact code/path/detail | sample loads |
| Several sections per page, own N and count | `repeat-table.test.ts`: ordinals in file order mixing verses and sections; numbers; the verse "verse n" numbering of a v2 book unchanged | page 1: A and B badges `0/7` each; tapping A leaves B at `0/7` |
| One badge `c/N`, #124 behaviour | `repeat-section.test.tsx`: +1, stops at N, done (`aria-disabled`, `data-done`), Reset (solo immediate, focus to badge), reserved slot at 0 (hidden, not focusable, not in the a11y tree), badge position doesn't move on the first tap (same offset) | solo: 7 taps -> done; Reset -> `0/7`; badge `boundingBox` x is identical before and after the first tap |
| Accessible name, keyboard | `repeat-name.test.ts`: label > heading > "section n"; hidden sections counted in n; 81-char heading truncated; isolates; Hebrew `קטע 2`. Component: `role="group"` name; badge name "Repeat counter, Passage A: 0 of 7"; Enter/Space; tab order (markers, badge, Reset, next section) | keyboard only: Tab to A's badge, Enter -> `1/7` |
| Solo in memory, survives page turns | `reading-screen.test.tsx`: count A, turn page, come back -> kept; reload -> cleared | page turn and back keeps `3/7` |
| Group: leader-only, members and late joiners see counts, offline flushed | `group-repeat.test.tsx` (fake client): a section tap sends v3/v2 with the right `counts[k]`; a member is read-only; a late joiner's `follow` with counts shows every section's count, no announcement; offline taps are sent on `canUpdate` | **two clients**: leader taps A 3 times -> member shows `3/7` on A and `0/7` on B within 5 s (report timing); **late joiner** sees `3/7` without leader action; **offline**: `cutLeader`, leader taps B twice (pending marker), reconnect -> member shows `2/7` on B |
| `keepFinished` on section taps; finished flags survive | `group-repeat.test.tsx`: `updatePosition` second argument `{ keepFinished: true }` for a section tap and a section Reset; none for a page move | if #185 is merged into the stack: member marks finished, leader taps A -> member's finished flag stays (else recorded in STATE as covered by the unit test) |
| Shared ordinal space, cap, payload | schema test: 256 counted items (mix) accepted, 257 refused with "counted verses and sections"; `position.test.ts`: the largest v2/v3 sizes still 1315/1375 bytes (asserted); length mismatch -> counts ignored, page followed | repeat + notes on page 2: counts and an open note both reach the member |
| Schema v3, malformed sections refused | schema test: every row of 5.1 (empty `blocks`, nested section, verse `repeat` inside, child `when`, `layout`/`dir`/`text` on the wrapper, `blocks` on a paragraph, 81-char label, bidi control in label, page total 1001 counting children); `section` in v2 refused (`unknown block type`); paths "Page 2, block 3, inner block 1" | — |
| Older readers refuse; v3 without sections unaffected | `parse.test.ts`: `[1, 2]` range -> `schema-version-unsupported` for the sample; v3 vectors from #183/#186/#184 unchanged; the existing v3 samples parse to the same document | existing specs green |
| `when`, hidden, verse `repeat` interplay | component: a hidden section renders nothing, keeps its ordinal (the next section's count maps right), `AllHiddenNotice` when all hidden; schema forbids child `when`/`repeat` | toggle flag "extra": the section appears with its own count `0/5`; the other counts are unchanged |
| Layout (design 4) | component: children get spread classes on a spread page; the footer comes after the body; notes section after all sections | 320 px, en and he: `scrollWidth <= clientWidth`; the rule's computed `::before` width is 2px, it lies inside the article box and isn't clipped; done -> accent colour |
| Notes inside a section (#184) | `note-table.test.ts`: numbering descends into children; a marker in a child is cross-checked | marker in a section opens the note; "back" returns inside the section |
| Banner (#183) | banner test: page 4-like page (headings only inside sections) -> line 2 = the first visible section heading | — |
| No server change | review: `git diff --stat` shows no `apps/sync-server`, `packages/*` | — |
| Invented fixtures, docs | review; `readme.node.test.ts` | `trusted-types.spec.ts` includes the sample (zero CSP violations) |

Local checks (GitHub Actions is billing-blocked): `pnpm lint`,
`pnpm typecheck`, `pnpm test`, `pnpm build`, then
`pnpm --filter @mosherw/sync-system-reader test:e2e`. Before marking ready,
run the full check with `RELEASING.md` step 2 `MODE=check`.

## 10. Risks and edge cases

- **Stack drift**: the lower PRs aren't implemented yet. If their merged APIs
  differ from their plans (`checkV3Rules` hook list, `notes.ts`,
  `sendSamePage`, `leaderPosition`), chunks 3-6 adapt and record the
  deviation in STATE. The contract that must hold: one same-page send path
  with `keepFinished`.
- **#185 merge order**: no order is required (ADR 0038 F1). This plan adds no
  `updatePosition` call.
- **Different book version, same counted-item count**: a count may land on
  another item (accepted warning, ADR 0032).
- **Long section**: the badge sits at the end. There is no auto-scroll after a
  tap (design O2).
- **Leader handoff**: the badge shifts by one slot when the reserved slot
  appears or disappears (design 4.3, accepted).
- **`label` cap split** (verse 32 vs section 80) in one shared zod field: the
  tests pin both messages.
- **Downstream size**: section B with 17 children is far under every cap.

## 11. Security-sensitive areas

Security-sensitive: yes

- **Untrusted content** (bundled, host-mounted and `?src` books): a new
  nested structure in the v3 schema (`schema-v3.ts`, `parse.ts`). The controls
  are: a fixed two-level shape (no recursion); array caps before any walk
  (`blocks` <= 1000 in zod, page total <= 1000 in step 2); strict objects; the
  child `blocks: z.unknown()` is never read before it is refused; quoted,
  truncated details only; no file text in attributes except `aria-label`
  (React-escaped; same as the verse label today); no `innerHTML`.
- **Peer input on the group position**: the decoder's format is unchanged.
  Only the length it is compared against now includes sections
  (`group/position.ts`).
- **Cross-feature control** with #185: section counts use the existing
  same-page send (`keepFinished`), never a new path.
- No new dependencies, and no protocol, server, storage, secret or CSP
  changes.

## 12. Implementer model

Implementer model: opus
Reason: it is security-sensitive (a new nested structure in untrusted
content), an ADR is open, it is built on three unmerged stacked PRs whose
code doesn't exist yet, and it touches about 10 product files plus
cross-feature hooks (#183 banner, #184 notes, #186 grammar).

## 13. Implementation chunks

1. `docs(adr): accept 0040 counted sections in schema v3`. Status Accepted
   with the Gate 2 choices; `docs/conventions.md` row; next free number 0041.
2. `refactor(reader): share the page block walk and counted-item names`.
   `content/blocks.ts`, `repeat/name.ts`, the `verses` -> `items` rename,
   `itemName` prop. No behaviour change; all existing tests green.
3. `feat(reader): validate counted sections in schema v3 books`.
   `schema-v3.ts`, `schema-v2.ts` exports, `limits.ts`, `parse.ts` path,
   `schema.ts` types, schema tests, fingerprint vector. Needs #183/#186/#184
   merged in.
4. `feat(reader): count sections in the repeat table`. `repeat.ts` and the
   table/position tests.
5. `feat(reader): render counted sections with their counter`.
   `RepeatSection`, CSS, `ContentBlock`, `RepeatCounter reserveReset`, the
   `--section-rule-offset` declarations, i18n, component tests.
6. `feat(reader): walk section children for notes, emphasis and the banner`.
   `notes.ts`, the #186 hook, the #183 banner helper through
   `forEachPageBlock`, plus their tests.
7. `test(reader): cover counted sections in groups`. `group-repeat.test.tsx`
   section cases, the `keepFinished` argument, late joiner, offline.
8. `test(reader): cover counted sections across clients in the browser`.
   `samples/sections-mixed.json`, `e2e/sections.spec.ts`, trusted-types
   `BOOKS`, sample counts and fingerprints.
9. `docs(reader): document counted sections`. README, CHANGELOG, integration
   guide, roadmap, readme test.

## 14. Follow-ups (proposed, not in this issue)

- Section syntax for the authoring aid (#125), like the notes follow-up of
  #184.
