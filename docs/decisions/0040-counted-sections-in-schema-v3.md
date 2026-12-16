# 0040. Counted sections in content schema v3, and their counts on the group position

- Status: Accepted (Gate 2, 2026-12-09: user chose the recommended options
  A1 (label 1-80), B1, C1, D1, E1, F1)
- Date: 2026-12-09
- Issue: #190

## Context

#190 adds a repeat counter for a whole passage (several blocks), not only for
one verse (#124, ADR 0032). Driving case (downstream book): one page with two
passages A and B, each recited 7 times, A in full 7 times, then B.

Fixed by the user at Gate 1 (2026-12-09):

- A counted section is a **wrapper block**: `type: "section"` with `repeat`
  and its own `blocks`. It can't cross a page.
- A verse with its own `repeat` inside a counted section is a validator
  error.
- `when` only on the wrapper. A hidden section shows no badge but keeps its
  ordinal slot.
- One badge at the end of the section (design 4.2). Its name is the optional
  `label`, else the section's first heading, else "section n".
- Verse and section counts share **one ordinal space** and one `counts` array,
  in document order, and **one cap of 256** counted items (ADR 0032).
- Badge behaviour, solo and group, leader-only counting, late joiners and
  offline taps all work as in #124.
- Same content schema v3 as #183/#186/#184 (ADR 0036 D1, ADR 0038 G1). No v4,
  no server change.

Constraints from earlier decisions:

- ADR 0004 C1 / 0028: strict validation in two steps (structure, then rules on
  the typed document). The fingerprint hashes the file as is. A new field
  needs a schema version, and v3 is still open (G1).
- ADR 0032: the position version is chosen by the book. `counts[k]` is keyed by
  ordinal. Decoding has two steps (structure, then fit against the loaded book,
  never partly applied). Largest v2 position: 1315 bytes.
- ADR 0038: position v3 adds `notes`. Largest position 1375 bytes. The
  `maxMessageBytes` floor is 1400. Every same-page leader update goes through
  `group/same-page.ts` `sendSamePage()` (F1).
- ADR 0039 (#185): any `position.update` without `keepFinished: true` clears
  every member's "finished" flag. A count change is a same-page update.

Open for this ADR: the exact wrapper fields (A), what may sit inside a section
(B), how section counts travel on the position (C), the section's name (D),
how the wrapper interacts with layout and the page limits (E), and the v3 life
cycle (F).

## Options

### A. Wrapper fields

1. **`{ type: "section", repeat, blocks, label?, when? }`, nothing else
   (recommended).** `repeat` is required, an integer 2-1000 (the verse
   range). `blocks` has 1 or more entries (E1 caps the total). `label` is
   1-80 characters with the short-label rules of ADR 0028: well formed, no
   bidi control characters, line breaks collapsed in the name. `when` is a
   declared flag ID, as on any block. Every other field (`text`, `parts`,
   `dir`, `lang`, `layout`, `justify`, `firstWordEmphasis`, `quoteMarks`) is
   refused as an unknown field. The children inherit direction, language,
   layout and display options from the page, as if the wrapper weren't there
   (design D3).
   Pros: the wrapper only groups and counts, so there is no new inheritance
   level and nothing changes in the "closest wins" helpers.
   Cons: an author can't set `dir`/`layout` once for a whole section and has
   to put it on each child or on the page.
2. The wrapper also takes `dir`, `lang`, `layout` and the display options as a
   new inheritance level between page and block. Handy for authors, but every
   effective-value helper (`blockDir`, `blockLayout`, `effectiveJustify`, the
   #184 numbering walk) would gain a level, and no request asks for it. Fields
   can be added in v4 if needed.
3. A start marker plus a range (`repeatFrom`/`repeatCount`). Rejected at
   Gate 1: overlaps and ranges that cross pages would have to be validated,
   and the range doesn't show in the file.

`label` length: 80 (recommended, the same as a #184 note title, room for a
passage name) or 32 (the verse `label` cap). The label is never shown on
screen and never sent, so the cap only bounds the accessible name.

### B. What may sit inside a section

1. **Any non-section block type (paragraph, heading, verse, instruction),
   with these rules (recommended):**
   - no `section` inside a section: `invalid-value`, "a section cannot
     contain another section";
   - no verse `repeat` inside: `invalid-value`, "a verse inside a counted
     section cannot have its own repeat" (Gate 1);
   - no `when` on a child: `invalid-value`, "a block inside a section cannot
     have its own condition; put \"when\" on the section" (Gate 1);
   - every other v2/v3 rule for the child's type applies unchanged (fields per
     type, text lengths, `layout` (#183), inline grammar (#186), note markers
     (#184)).
     The downstream page (heading + 1 text block, heading + 16 numbered blocks)
     fits.
2. Verses only. Too narrow: the downstream passages start with a heading,
   and design D4 names headings as a name source.

### C. Section counts on the group position

1. **Shared ordinals in the existing `counts` array, no new position version
   (recommended; Gate 1 "one shared ordinal space").** `counts[k]` is the
   count of the k-th **counted item**: a top-level verse with `repeat` or a
   top-level `section`, pages in order, blocks in order, over the whole
   validated file, whatever a flag hides. A book with counted items and no
   notes sends v2, and a book with notes sends v3 (ADR 0032 B1, ADR 0038 D1).
   Both are unchanged on the wire. Both kinds are always top-level blocks (B1
   forbids verse `repeat` inside a section), so the existing
   `(pageIndex, blockIndex)` key and `REPEAT_KEY_STRIDE` stay valid.
   Decoding is unchanged: the length must equal the book's counted-item count,
   and every `counts[k] <= N(k)`.
   Who can meet such a position: released readers (1.x, `[1, 2]`) refuse v3
   books and v3 leader metadata, so they never follow a sections book. Builds
   with #183/#186/#184 but without #190 are never released (F1). A new
   reader that follows a **different version** of the book ("Follow anyway")
   gets the existing length/`N` check. A count can land on another item when
   the totals match, and the user has already accepted that warning
   (ADR 0032).
   Sizes: unchanged. The cap stays 256 counted items, so the largest v2
   position is still **1315 bytes** and the largest v3 position (with 20 open
   notes) is still **1375 bytes**. The **`maxMessageBytes` floor stays 1400**
   for books with `repeat`, sections or notes. No operator change.
2. A separate `sections: [...]` key under a new position version v4. Clearer
   on the wire, but it adds a decoder branch and a version for no gain, takes
   a second cap, and pushes the largest payload to about 2650 bytes (two full
   arrays). That raises the documented floor. Gate 1 already chose one
   space.

### D. The section's name (accessible name and announcements)

1. **`label`, else the first heading child whose text isn't blank, at any
   position in the section, else "section n" (recommended; design D4).**
   - The heading text is plain (ADR 0037 C1: headings take no emphasis or
     markers), with line breaks collapsed to spaces and truncated to 80
     characters with "…" for the name string.
   - `n` is the section's 1-based order among the `section` blocks of its
     page in the file, **hidden ones included**, so every member sees the
     same number whatever their flags (like #184 note numbers).
   - The name is in a bidi isolate (FSI/PDI), like the verse label.
   - New i18n key `repeatSectionN`: en "section {n}", he "קטע {n}"
     (design O1).
2. The heading only when it is the section's first block. Stricter, but a
   section that opens with an instruction line would lose its natural name.

### E. Layout and page limits

1. **Recommended:**
   - The page's block count, **counting every wrapper and every child**, is at
     most `blocksPerPage` (1000), so a page renders at most 1000 block
     elements, as before (`too-many`, "has more than 1000 blocks, counting the
     blocks inside sections"). A section's `blocks` array is also capped
     at 1000 in the structure step, so zod never walks a longer list.
   - Error paths: `Page 3, block 2, inner block 1` for a child field
     (`['pages', 2, 'blocks', 1, 'blocks', 0, ...]`).
   - The scroll anchor (`data-block-index`) is on the wrapper only. Children
     never toggle (no `when`), so anchoring the wrapper keeps everything inside
     it still.
2. A separate per-section cap (for example 100 children) and the page cap on
   top-level blocks only. That allows up to 1000 x 100 rendered blocks per
   page, which loosens the bound ADR 0004 set.

### F. v3 life cycle

1. **v3 freezes with the first reader release after #190 merges
   (recommended; this is ADR 0038 G1 with #190 as the top of the stack).** No
   `reader-v*` tag and no image between the #183 merge and the #190 merge.
   v3's shape, limits and position semantics (including "`counts` covers
   sections") freeze with that release.
2. Release before #190 and put sections in v4. That needs a second bump and a
   second refusal path for one feature.

## Decision

Accepted at Gate 2 (user, 2026-12-09): **A1 (label 1-80), B1, C1, D1, E1,
F1.** v3 (content and group position, including "`counts` covers sections")
freezes with the first reader release after #190 merges (F1). The section
group is named with `aria-label` (the same computed, truncated name as the
badge) instead of `aria-labelledby` on the heading; the user accepted this
deviation from design 6.1. Design defaults O1-O4 are kept: fallback
"section n" / "קטע n", no jump back after a tap, a boundary line in the
gutter, and a reserved Reset slot for sections only.

Content (v3, extends ADR 0036, 0037, 0038):

```ts
type ChildBlockV3 =
  | Omit<TextBlockV3, 'when'> // paragraph, heading
  | Omit<VerseBlockV3, 'when' | 'repeat'>
  | Omit<InstructionBlockV3, 'when'>;
interface SectionBlockV3 {
  type: 'section';
  repeat: number; // integer 2-1000
  blocks: ChildBlockV3[]; // 1+, page total (wrappers + children) <= 1000
  label?: string; // 1-80, short-label rules
  when?: string; // declared flag ID
}
type BlockV3 = TextBlockV3 | VerseBlockV3 | InstructionBlockV3 | SectionBlockV3;
```

- New limits in `CONTENT_LIMITS_V3`: `sectionLabelLength: 80`. The existing
  `countedVerses: 256` is the shared cap for counted items (message in v3:
  "has more than 256 counted verses and sections"). `repeatMin`/`repeatMax`
  apply to sections.
- Fingerprint algorithm unchanged (it hashes the raw file).

Group position: the shape is unchanged (v1/v2/v3 as ADR 0038 D1). `counts`
ordinals cover counted items (C1). Largest payload 1375 bytes, floor 1400.

Same-page sends: a section tap or Reset is a count change and goes through
the existing `useGroupRepeat` `send`. Since #184 that is
`sendSamePage(leaderPosition(groupPage))`, so it carries
`keepFinished: true` (ADR 0039) and the leader's open notes. No new send
path.

## Consequences

- No server, protocol, client-package, CSP or operator change.
- Every v1/v2 book, and every v3 book without sections, validates, renders,
  fingerprints and syncs byte for byte as before.
- Code that walks a page's blocks (the #186 inline-grammar hook, the #184
  note numbering and cross-reference, the #183 header banner's "first visible
  heading", the repeat table) goes into section children through one shared
  iterator.
- The authoring aid (#125) gets no section syntax here. A follow-up issue is
  proposed.
- `docs/conventions.md`, the reader README (schema v3 "Counted sections",
  position notes), `docs/integration-guide.md` and the CHANGELOG describe the
  result. The next free ADR number becomes 0041.
