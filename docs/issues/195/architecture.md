# Architecture: #195 feat(reader): counted sections in the authoring aid

Inputs: [`spec.md`](spec.md) (Gate 1, 2026-12-09), [`STATE.md`](STATE.md),
`docs/conventions.md`, ADR 0037 (#186), ADR 0038 (#184), ADR 0040 (#190,
Proposed), the plans [`../190/architecture.md`](../190/architecture.md) and
[`../190/security.md`](../190/security.md),
[`../194/architecture.md`](../194/architecture.md) (the line-kind refactor
this plan extends), [`../186/architecture.md`](../186/architecture.md) 5.3
(the `schema` header) and [`../125/architecture.md`](../125/architecture.md)
(the aid itself).

Stack: #183 (PR #189) -> #186 (PR #191) -> #184 (PR #192) -> #190 (PR #193)
-> #194 (PR #196) -> **#195 (this)**; merge bottom-up. This branch has
`feat/194-author-notes-syntax` merged in (merge commit `1647bdb`, no rebase).
No product code of this issue may be written before the preconditions in
section 2 hold.

Gate 1 decisions (user, 2026-12-09): Q1 option A (`::: x7 @flag | Label`
opens, bare `:::` closes, `\:::` escape); Q2 a nested section is the aid's
own line-numbered error; Q3 the `schema` header per #194's plan (not added
here); Q4 a `^` note line inside a section is allowed; Q5 an empty label
after ` | ` is an error; output with no sections stays byte-identical.

## 1. Repo layout

- Layout: **monorepo** (pnpm workspace `apps/*`, `packages/*`;
  `git submodule status` empty). One issue, one branch, one PR.
- Touched: `apps/reader` only: `tools/author/*`, `test/author-*.node.test.ts`,
  `test/fixtures/author/`, `README.md`, `CHANGELOG.md`; plus `docs/issues/195`.
- Not touched: `apps/reader/src/**` (the reader's schema, limits, path
  labels and parser are used as they are), `packages/*`, `apps/sync-server`,
  Dockerfiles, compose. No linked issues in other repos.
- Checks: `pnpm lint`, `pnpm typecheck` (includes `tsconfig.tools.json`),
  `pnpm test`. No e2e change (the aid is a Node CLI).

## 2. Stack dependencies (verify before implementation)

The aid calls exactly these exports. Each must be implemented and pushed on
its branch, and merged down into this branch (merge commit, no rebase)
before chunk 1 starts. Paths are under `apps/reader/`.

| # | From | Branch / chunk | Export | State 2026-12-09 | Used for |
|---|---|---|---|---|---|
| P1 | #190 | `feat/190-reader-section-repeat`, chunk 3 `feat(reader): validate counted sections in schema v3 books` | `src/content/parse.ts`: `pathLabel` rendering a second `'blocks', c` as `inner block c+1` (`['pages',p,'blocks',b,'blocks',c]` -> `Page p+1, block b+1, inner block c+1`) | **not implemented** | source-map keys for children, so the reader's child errors land on the child's line |
| P2 | #190 | same chunk 3 | `src/content/parse.ts`: `parseContentText` accepting `type: "section"` in v3 with rules 1-13 of `../190/architecture.md` 5.1 (repeat range, label 1-80, `when` declared, empty `blocks`, page total 1000, 256 counted items, child rules) | **not implemented** | final validation of the output (AC13, AC15); the aid copies none of these limits |
| P3 | #190 | same chunk 3 | `src/content/schema-v3.ts`: types `SectionBlockV3`, `ChildBlockV3` (ADR 0040) | **not implemented** | type-only: a compile-time check in the test that `AuthoredSection` fits `SectionBlockV3` (if the names differ, use the real ones; no runtime use) |
| P4 | #183 | `feat/183-reader-hanukca-display` (limits chunk) | `src/content/limits.ts`: `CONTENT_LIMITS_V3.blocksPerPage` | **not implemented** | memory bound only: the keep-one-more cap of section 4.7 (not a validation) |
| P5 | #186 | `feat/186-reader-inline-emphasis`, **chunk 5** | `tools/author/syntax.ts`: header `schema` (`2`/`3`), `AuthoredDocument.schemaVersion: 2 \| 3`, the per-line inline check helper, the plain-field warning helper (`{field} is plain text: ...`), line-start column tracking | **not implemented** | gating sections on `schema: 3`; plain-field warning on the section label; inline checks on children (unchanged, per line) |
| P6 | #194 | `feat/194-author-notes-syntax`, chunk 1 | `tools/author/syntax.ts`: `lineKind(line, schema)` and `PageDraft` | **not implemented** | the new `'fence'` kind and the section frame on the draft |
| P7 | #194 | chunks 2-3 | `tools/author/notes.ts`: `richTexts(block)`, `checkPageNotes(draft, report)`; note lines in `PageDraft` | **not implemented** | notes inside a section (AC5); markers in children count as references |

Not used by the aid, on purpose: `CONTENT_LIMITS_V3.sectionLabelLength`,
`repeatMin`/`repeatMax`, `countedVerses`, `forEachPageBlock`
(`src/content/blocks.ts`, #190 chunk 2), the repeat table and anything under
`src/components`. The reader owns every range and cap (#125 AC2).

If P1 is not implemented as planned (another path label for children), the
source map keys follow whatever `pathLabel` produces for that path; the
engineer builds keys only through `pathLabel`, never by hand. If P5 or P6 is
dropped or changes shape, the engineer returns `BLOCKED`.

## 3. Decisions

`Decisions: none open`. No ADR: the syntax was decided at Gate 1 (Q1), the
`schema` header by ADR 0037 E1 (#186 chunk 5), the section contract by
ADR 0040 (accepted at #190's Gate 2). ADR numbers are not consumed (0041
stays free; checked on every `origin/*` branch on 2026-12-09: 0039 on
`feat/185-finished-button`, 0040 on the #190 stack, nothing higher).

### Small syntax choices (for Gate 2, not ADRs)

- **S-a, what a fence line is (schema 3).** Any body line whose trimmed text
  starts with an unescaped `:::` is a fence line. Exactly `:::` closes;
  `::: ` followed by the opening tokens opens; anything else (`::::`,
  `:::x7`, `:::text`) is an error
  `a section line is "::: x<N> [@flag] [| label]" or ":::"; write \::: for text that starts with ":::"`.
  This mirrors the existing `---` rule (`----` is an error, not a verse).
- **S-b, `:::` under schema 2 (or no header).** Only a line that is exactly
  `:::`, or that starts with `::: x` followed by a digit, gives the gating
  error (AC6)
  `sections need "schema: 3" in the header; write \::: for a verse that starts with ":::"`.
  Any other `:::` line stays a verse, as today (like #194 D-a). The `\`
  escape already works under both schemas.
- **S-c, opening tokens.** After `::: `, space-separated tokens: one `x<N>`
  (required, the existing `REPEAT_TOKEN`), at most one `@flag`, in either
  order (the block modifiers are order-free today), then optionally a token
  that is exactly `|`. The label is the rest of the line after that `|`,
  trimmed, taken literally (a later `|` is part of the label). The separator
  is never in the output.
- **S-d, nothing else on the opening line.** `!option` -> error
  `a section takes no display options; put them on the page or on its verses`
  (ADR 0040 A1); `[label]` -> error `a section's name is written after " | ", not as "[label]"`;
  any other token -> error
  `after ":::" come x<N>, an optional @flag, and an optional " | label"`.
- **S-e, no modifiers before `:::`.** `@late ::: x7` or `x7 ::: ...` under
  schema 3 is an error
  `put the section's x<N> and @flag after ":::"; write \::: for text that starts with ":::"`.
  Under schema 2 unchanged (a verse).
- **S-f, page options.** An open section counts as the page's first block,
  so an option line (`!justify`) after `:::` opens gets the existing
  `page options must come before the page's first block`. Display options on
  a child verse line (`!justify [a] text`) stay allowed (ADR 0040 B1: the
  child's own type rules apply).
- **S-g, error recovery (one error per mistake, no cascade).** A nested
  opening is reported (AC10) and pushes a *phantom* level that is not
  stored, so its own `:::` closes the phantom, not the outer section. A
  `---` inside an open section is reported once (AC9) and ends the section
  there (no extra "never closed" error). An empty section is reported once
  (AC7) and still counts as a block for the empty-page check (no second
  "page with no verses" error).
- **S-h, error order.** Line-level errors come as their line is read;
  "never closed" and "empty section" come when the section ends (its close,
  the `---`, or the end of input), each with the opening line. Lists are not
  re-sorted (as #194 D-c).

## 4. Approach

### 4.1 Structure

1. **New pure module `tools/author/sections.ts`** (no I/O, no regex beyond
   the existing anchored `REPEAT_TOKEN`, which moves here or is imported
   from `syntax.ts`):
   - `fenceKind(line, schema): 'open' | 'close' | 'malformed' | 'gated' | null`
     (S-a, S-b; `null` = not a fence line, the line is handled as today);
   - `parseSectionOpen(line): SectionOpen | { error: string }` with
     `SectionOpen = { repeat: number; when?: string; label?: string; labelColumn?: number }`
     (S-c, S-d, Q5);
   - `type AuthoredSection = { type: 'section'; repeat: number; label?: string; when?: string; blocks: AuthoredLeafBlock[] }`.
2. **`syntax.ts`** (on top of #194's `lineKind` + `PageDraft`):
   - `lineKind` gains `'fence'` (calls `fenceKind`). Under schema 2 it
     returns `'fence'` only for the `'gated'` shapes.
   - `PageDraft` gains `open: SectionFrame | null` and `phantoms: number`.
     `SectionFrame = { openLine, repeat, label?, when?, blocks, childLines, seenChildren }`.
   - While a frame is open, a `'block'` line goes through the existing
     `block()` and then the child checks (4.3) and into `frame.blocks`
     instead of `draft.blocks`. `'note'` lines go to the page's notes as
     today (Q4). `'options'` lines follow S-f.
   - On close: build the section literal (4.5), push it to `draft.blocks`,
     set its source-map entries.
   - `AuthoredBlock` becomes `AuthoredLeafBlock | AuthoredSection`
     (`AuthoredLeafBlock` = today's interface, renamed).
3. **`notes.ts`** (#194): `richTexts` recurses one level into a section's
   `blocks`, and each yielded text carries its own line (the child's line
   from `childLines`), so an unknown `[^id]` in a child is reported on the
   child's line and a marker in a child counts as a reference (ADR 0038 C1,
   ADR 0040 B1 row 14).
4. `convert.ts` and `cli.ts`: no logic change. The source map does the line
   mapping; diagnostics still go through `cleanForTerminal`.

### 4.2 Fence lines (schema 3)

```
::: x<N> [@flag] [| <label>]
<block lines, note lines, blank lines>
:::
```

| Input (trimmed) | Result |
|---|---|
| `::: x7` | open, `repeat: 7` |
| `::: x7 @late \| Passage A` | open, `repeat: 7`, `when: "late"`, `label: "Passage A"` |
| `::: @late x7` | same as above without label (S-c) |
| `:::` | close |
| `::: \| A` | error `a section needs a repeat count: "::: x<N>"` |
| `::: x7 \|` or `::: x7 \|   ` | error `a section label after "\|" is empty; write a label or remove "\|"` (Q5) |
| `::: x7 x3` / `::: x7 @a @b` | error `a section line has at most one repeat count` / `... one "@flag"` |
| `::: x07`, `::: xa` | the existing `bad repeat count` message |
| `::: @` | the existing `a flag name must follow "@"` |
| `::::`, `:::x7` | S-a error |
| `\::: text` | verse `"::: text"` (existing escape) |

- `repeat` range (2-1000), label length (1-80), bidi controls in the label
  and an undeclared `@flag` are **not** checked by the aid: the reader
  reports them on `Page p, block b`, which maps to the opening line (AC12,
  AC13).
- The label gets `checkControls` (existing warning) and #186's plain-field
  warning with field `section label` (labels are plain, ADR 0037 C1).

### 4.3 Inside an open section

| Line | Result |
|---|---|
| heading `#`, instruction `>`, verse (with `[label]`, `!option`s, ` \| ` halves) | child block, in order (AC3) |
| verse with `x<N>` | error `a verse inside a section cannot have its own repeat count; the section's x<N> counts it (section opened on line N)` (AC11) |
| any block with `@flag` | error `a block inside a section cannot have its own @flag; put the flag on the section's ":::" line (line N)` (AC11) |
| `^` note line | the page's note, as anywhere on the page (AC5, Q4) |
| `!option` line | S-f |
| `::: x...` (open) | error `a section cannot contain another section (section opened on line N); close it with ":::" first` (AC10); phantom level (S-g) |
| `:::` | closes the phantom if any, else the section |
| `---` | error `a page break inside a section: close the section with ":::" first (opened on line N)` (AC9); the section ends here (S-g) |
| end of input | error at the opening line `section is never closed with ":::"` (AC8) |

Outside a section, a `:::` close gives `":::" closes no section` (AC8).
At close, a section with no child lines seen gives, at its opening line,
`a section has no blocks; add a verse, heading or instruction before ":::"`
(AC7). A section with only note lines is empty.

Children's own errors (bad marker, empty text, emphasis grammar with column)
are reported exactly as for top-level blocks: the same `block()` and the same
#186 helper run per line.

### 4.4 Schema gating (AC6)

- `schema: 3`: 4.2 and 4.3 apply.
- `schema: 2` or no header: S-b. The gating error is reported for the
  opening and for the bare close (both lines), and nothing is opened. Every
  other `:::`-prefixed line converts as today.

### 4.5 Output (AC2, AC4)

```ts
// fixed-key literal, built at close; key order per AC2
{ type: 'section', repeat, ...(label ? { label } : {}), ...(when ? { when } : {}), blocks }
```

- Built field by field (`const s = { type, repeat }; if (label !== undefined) s.label = label; ...; s.blocks = blocks;`)
  as the existing code does for blocks (security C6 of #125: fixed keys,
  never a spread of parsed data).
- Children are today's leaf block literals; they never carry `when` or
  `repeat` (refused in 4.3), so their output is the same shape as a
  top-level block.
- A document with no fence line produces exactly #194's output (AC4); with
  `schema: 2` and no gated line, exactly today's output.
- Same input -> byte-identical JSON (no map is iterated into the output).

### 4.6 Source map (AC13)

All keys through `pathLabel` (P1), never written by hand:

| Path | Line |
|---|---|
| `['pages', p, 'blocks', b]` (the section) | the opening line |
| `['pages', p, 'blocks', b, 'blocks', c]` | the child's line |
| `['pages', p]` | the page line, as today (page total over 1000) |

The reader's section errors then land as: repeat range, label length/bidi,
undeclared `when`, wrapper fields, empty `blocks` -> opening line; child
type rules -> child line; 257th counted item -> that item's line (an opening
line or a counted verse line); 1001 blocks -> page line. `readerError`
(`convert.ts`) is unchanged: it already looks the path up exactly.

### 4.7 Bounds (security C6/C7 of #125 carried over)

- A page keeps at most `CONTENT_LIMITS_V3.blocksPerPage + 1` block elements,
  **counting wrappers and children** (the reader's E1 count), like
  `KEEP_BLOCKS`; further lines are still parsed for errors but not stored,
  so the reader still reports `too-many` on the page. The empty-section
  check uses `seenChildren`, not the kept count.
- At most one open frame per page plus an integer `phantoms` counter: no
  recursion, no stack growth with nesting depth.
- Linear scanning (`startsWith`, `indexOf`, the existing `tokens()` split);
  no new regular expression. Diagnostics stay capped at 100 per list
  ("and N more", AC14).

### 4.8 Rejected

- Forwarding the reader's nested-section / child-`repeat` / child-`when`
  errors only: the reader stops at the first problem and names a path, while
  AC10/AC11 want every mistake at once on its line. These are structural
  syntax rules (no limits are copied).
- An unbounded stack of nested frames: nesting is refused anyway; a counter
  is enough for recovery.
- Making every `:::` line an error under schema 2: would change v2 books
  whose verse text starts with `:::` (AC4).
- A regex for the opening line: the token split is simpler and linear.

## 5. Contracts

- **Input format** (new, schema 3 only): sections 4.2-4.4. Escape `\:::`.
- **Output**: content schema v3 `section` blocks per ADR 0040 A1/B1, keys
  `type`, `repeat`, `label?`, `when?`, `blocks`; validated by the reader's
  `parseContentText` (P2). No new field, limit or range in the aid.
- **CLI**: no new flag; exit codes unchanged (0 with warnings, 1 errors with
  nothing written, 2 usage/I/O) (AC14).
- No API, realtime message, group position, server or protocol change.

Data model changes: none (no database). `Docker impact: none`.

## 6. Files

### Create
| Path | What |
|---|---|
| `apps/reader/tools/author/sections.ts` | `fenceKind`, `parseSectionOpen`, `AuthoredSection`, `SectionFrame` |
| `apps/reader/test/author-sections.node.test.ts` | unit tests of `sections.ts` (every row of the 4.2 table) |
| `apps/reader/test/fixtures/author/sections-en.txt` | `schema: 3`, LTR, invented text: two sections on one page (one with heading + labelled verses, one with `@flag` and a label), a counted verse between them, a `^` note inside a section referenced from a child, a `\:::` verse |
| `apps/reader/test/fixtures/author/sections-he.txt` | `schema: 3`, `dir: rtl`, invented Hebrew text: one section with heading and two verses, a two-part verse inside |

### Modify
| Path | What |
|---|---|
| `apps/reader/tools/author/syntax.ts` | `'fence'` line kind, section frame on `PageDraft`, child checks, gating, output literal, source map, keep cap counting children, `AuthoredLeafBlock` rename |
| `apps/reader/tools/author/notes.ts` (#194) | `richTexts` recurses into section children with their lines |
| `apps/reader/test/author-syntax.node.test.ts` | every error of 4.3/4.4 with line numbers; recovery (S-g); schema 2 cases |
| `apps/reader/test/author-convert.node.test.ts` | new fixtures pass `parseContentText`; reader errors mapped (x1, x1001, 81-char label, undeclared flag, 257 counted items, 1001 blocks counting children, child text too long); every old fixture and #194's fixtures byte-identical |
| `apps/reader/test/author-cli.node.test.ts` | section error: exit 1, no file; label warning only: exit 0 |
| `apps/reader/README.md` | "Authoring aid" (section 7) |
| `apps/reader/CHANGELOG.md` | "Unreleased": counted sections in the authoring aid |

About 3 product files change (`sections.ts`, `syntax.ts`, `notes.ts`),
plus tests, fixtures and docs.

## 7. Docs impact

- `apps/reader/README.md`, "Authoring aid" -> "Format": a `:::` row in the
  body table (schema 3 only); a short "Counted sections" paragraph with a
  neutral, invented example (one page, two sections, a counted verse
  between them); what may sit inside (blocks, notes, no `x<N>` or `@flag` on
  children, no nesting, no `---`); `\:::` added to the escape list; S-b and
  S-e stated; "Errors and warnings": the new messages; the guarantee that
  input without sections converts byte-identically. Remove the "no section
  syntax yet" sentence #190 adds to that section.
- `apps/reader/CHANGELOG.md` "Unreleased".
- `docs/conventions.md`: none (no ADR, no project-wide choice).
- No real book or Sefaria text anywhere (AC17).

## 8. Risks / edge cases

- **Stack not implemented** (section 2): the biggest risk. P1-P7 are
  planned, not written; the engineer adapts to the real names and records
  deviations in STATE, and returns `BLOCKED` if P5/P6 are missing.
- **Merge conflicts in `syntax.ts`** with #186 chunk 5 and #194: this plan
  adds a kind and a frame to #194's draft and changes no note code paths
  except `richTexts`.
- A v2 verse that is exactly `:::` or starts with `::: x<digit>` now errors
  (S-b); README states it and the `\` fix.
- A verse that starts with `:::` under schema 3 needs `\:::` (S-a).
- A section on a page whose other blocks exceed the cap: children past the
  cap are not stored, the reader reports the page (4.7).
- A child heading with emphasis-like text: #186's plain-field warning as
  today (children are ordinary lines).
- Hidden section (`@flag`) with a `[^id]` in a child: counts as a reference
  (ADR 0038 C1 counts hidden blocks).
- Lone surrogates / controls in the label: passed through, the reader
  refuses; messages are cleaned for the terminal (C5).

## 9. Security

Security-sensitive: no

A local, offline CLI that turns the author's own file into JSON: no
endpoint, message handler, auth, schema field of its own, dependency,
secret or PII. The output is untrusted by the reader anyway: every file
still goes through the reader's strict v3 validation (ADR 0040, #190's S2/S6
controls) and text-only rendering. The #125 controls are carried over:
fixed-key literals and `Map` lookups (C6), linear scanning, a bounded frame
(one open section plus a counter) and capped diagnostics (C7), values passed
through unchanged (C8), terminal-cleaned messages (C5). The orchestrator may
still run the security plan review.

## 10. Implementer model

Implementer model: opus
Reason: it builds on seven stack exports that are not written yet (names
must be reconciled at implementation time), extends a parser that #186 and
#194 also change, and the recovery and gating edges (S-a, S-b, S-g) are
subtle; a failed round costs more.

## 11. Test plan (mapped to acceptance criteria)

| AC | Test |
|---|---|
| AC1 | `author-sections`: every row of the 4.2 table; `author-syntax`: `::: x7`, with `@flag`, with label, `@flag` before `x<N>` |
| AC2 | key order `type`, `repeat`, `label`, `when`, `blocks` (string compare of the JSON); no other keys; two runs byte-identical |
| AC3 | children in order (heading, labelled verses, two-part verse, instruction); two sections on a page with a counted verse and plain blocks between; `!justify` on a child verse kept |
| AC4 | every existing fixture byte-identical (no header); #194's note fixtures byte-identical; a `schema: 3` input without fences equals #194's output |
| AC5 | `^` note inside a section -> page `notes`, not in `blocks`; a marker in a child referencing it gives no warning; unknown marker in a child -> error on the child's line |
| AC6 | `schema: 2` and no header: `::: x7` and `:::` -> gating error with line; `::: text`, `::::` stay verses; `\::: x7` verse under both schemas |
| AC7 | empty section; section with only a note line; one error at the opening line, no empty-page error |
| AC8 | unclosed at end -> error at opening line; `:::` with no open section |
| AC9 | `---` inside -> one error at the `---` line naming the opening line; no "never closed" error |
| AC10 | nested open -> error; phantom close does not close the outer; the outer's real `:::` gives no extra error |
| AC11 | child `x3` verse -> error; child `@late` heading -> error; both name the opening line; S-e (`@late ::: x7`) |
| AC12 | undeclared `@flag` on a section -> the reader's `unknown flag` on the opening line (`author-convert`) |
| AC13 | `author-convert`: `x1`, `x1001`, 81-char label, bidi control in label -> opening line; 257 counted items (sections + verses) -> line of the 257th; 1001 blocks counting children -> page line; child text over the cap -> child line |
| AC14 | `author-cli`: exit 1, no file; 101+ section errors -> 100 plus "and N more errors" |
| AC15 | both new fixtures pass `parseContentText`; no limit constant other than the keep cap appears in `sections.ts` (review) |
| AC16 | RTL `sections-he.txt` and LTR `sections-en.txt`; label/`@flag`/heading+verses/counted verse mixes; each error above with its line |
| AC17 | README reviewed by QA; fixtures invented |

Local checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`.

## 12. Implementation chunks

Precondition (not a chunk): section 2 holds; merge
`origin/feat/194-author-notes-syntax` (with #194 implemented, and through it
#190 chunk 3 and #186 chunk 5) into this branch (merge commit), checks green.

1. `feat(reader): parse counted sections in the authoring aid`
   (`sections.ts`; `'fence'` kind; frame on `PageDraft`; open/close, empty,
   unclosed, `---` inside, nested with phantom, schema gating; output literal
   and source map; `author-sections` and `author-syntax` tests)
2. `feat(reader): check blocks inside sections in the authoring aid`
   (child `x<N>`/`@flag` errors, S-e, S-f, notes inside, `richTexts`
   recursion, keep cap counting children, label warnings; tests incl. AC14)
3. `test(reader): convert section fixtures through the reader`
   (`sections-en.txt`, `sections-he.txt`, `author-convert` mapped reader
   errors and byte-identical old fixtures, `author-cli`)
4. `docs(reader): document counted sections in the authoring aid`
   (README "Authoring aid", CHANGELOG)
