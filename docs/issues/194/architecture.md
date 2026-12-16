# Architecture: #194 feat(reader): notes syntax in the authoring aid

Inputs: [`spec.md`](spec.md) (Gate 1, 2026-12-09), [`STATE.md`](STATE.md),
`docs/conventions.md`, ADR 0037 (#186), ADR 0038 (#184), ADR 0040 (#190),
and the plans [`../186/architecture.md`](../186/architecture.md),
[`../184/architecture.md`](../184/architecture.md),
[`../190/architecture.md`](../190/architecture.md),
[`../125/architecture.md`](../125/architecture.md) (the aid itself).

Stack: #183 (PR #189) -> #186 (PR #191) -> #184 (PR #192) -> #190 (PR #193)
-> **#194 (this, PR #196)** -> #195 (next); merge bottom-up. No product code of this
issue may be written before the preconditions in section 2 hold.

Gate 1 decisions (user, 2026-12-09): Q1 option A (`^<id> <title> | <text>`,
one line per note, anywhere on its page, file order; `\^` for a literal
leading `^`, needed under `schema: 3` only); Q2 an unreferenced note is a
warning; Q3 architect decides (section 3); Q4 v3 output without notes is
unchanged and output with no v3 features stays byte-identical.

## 1. Repo layout

- Layout: **monorepo** (pnpm workspace `apps/*`, `packages/*`;
  `git submodule status` empty). One issue, one branch, one PR.
- Touched: `apps/reader` only: `tools/author/*`, `test/author-*.node.test.ts`,
  `test/fixtures/author/`, `README.md`, `CHANGELOG.md`; plus `docs/issues/194`.
- Not touched: `apps/reader/src/**` (the reader's schema, limits, parser and
  renderer are used as they are), `packages/*`, `apps/sync-server`,
  Dockerfiles, compose. No linked issues in other repos.
- Checks: `pnpm lint`, `pnpm typecheck` (includes `tsconfig.tools.json`),
  `pnpm test`. No e2e change (the aid is a Node CLI).

## 2. Stack dependencies (check before implementation)

The aid calls these stack-A exports. All must be implemented, pushed, and
merged into `feat/190-reader-section-repeat` and then into this branch
(merge commit, no rebase) before chunk 1 starts.

| From | Branch / chunk | Export (path under `apps/reader/`) | State 2026-12-09 | Used for |
|---|---|---|---|---|
| #186 | `feat/186-reader-inline-emphasis`, chunk 2 (`eb21525`) | `src/content/inline.ts`: `parseInline`, `InlineNode` (with `kind: 'note'`, `id`) | pushed | finding `[^id]` markers in verse text, halves, note text, titles |
| #186 | chunk 2 | `src/content/inline.ts`: `inlineIssueMessage`, `codePointPosition` | pushed | (through the #186 aid helper) grammar errors in note text |
| #183/#186 | `8e65528`, `22e327e` | `src/content/parse.ts`: `parseContentText` accepting schema `[1, 3]` | pushed | final validation of the output (AC13) |
| #186 | **chunk 5** `feat(reader): pass inline emphasis through the authoring aid` | `tools/author/syntax.ts`: header key `schema` (`2`/`3`, default 2), `AuthoredDocument.schemaVersion: 2 \| 3`, the per-line inline check helper (reports `parseInline` issues with a 1-based column, and the plain-field warning `{field} is plain text: ...`), the line-start column tracking | **not implemented** | gating notes on `schema: 3`; checking note text and title |
| #184 | `feat/184-reader-linked-notes`, schema chunk | `src/content/schema-v3.ts`: `notes` in `pageFieldsV3`, the v3 hook rules (note fields, duplicate IDs, note text grammar, no marker in a note, page markers) | **not implemented** | `parseContentText` must accept and check `notes` |
| #184 | same chunk | `src/content/limits.ts`: `CONTENT_LIMITS_V3.notesPerPage` | **not implemented** | the keep-one-more cap (section 4.6) |
| #184 | same chunk | `src/content/parse.ts`: `pathLabel` rendering `['pages', p, 'notes', i]` as `Page p+1, note i+1` | **not implemented** | mapping the reader's note errors back to the note's line |
| #190 | `feat/190-reader-section-repeat` | nothing used by #194 | not implemented | only the merge base |

If #186's chunk 5 is dropped or changes the helper's shape, the engineer
returns `BLOCKED` (the plan then needs the header, section 3).

## 3. Decisions

`Decisions: none open`. No ADR: the note syntax was decided at Gate 1 (Q1),
the `schema` header by ADR 0037 E1, the notes contract by ADR 0038. ADR
numbers are not consumed (0041 stays free).

- **Q3 (the `schema` header): #194 does not add it.** #186's plan adds it in
  its chunk 5 (`../186/architecture.md` 5.3, 13) and the stack merges
  bottom-up, so it is always present under #194. #194 only reads
  `document.schemaVersion`. This is precondition 4 of section 2.
- **Q4:** a document without notes is built exactly as before #194 (no
  `notes` key, same key order); `schema: 2` input is unchanged except for the
  one new error of section 4.3 (a line in the exact note shape).

Small syntax choices made in this plan (shown at Gate 2, not ADRs):

- **D-a, `^` under schema 2.** Only a line that is a *well-formed* note
  declaration (section 4.2) is an error (AC6); any other line starting with
  `^` stays a verse, as today. So no v2 book changes except one that has a
  verse literally shaped `^word title | text`, which now needs `\^`.
- **D-b, `[^` in modifier position under schema 3.** `[^w1] text` would be
  read as the label `^w1` (the existing rule: a verse that starts with `[`
  needs `\`). Under `schema: 3` a label whose value starts with `^` is an
  error pointing at the escape; under `schema: 2` unchanged.
- **D-c, where page-level checks are reported.** Marker/note cross-checks
  run when a page ends, so their errors follow the page's line-level errors
  in the list (each still carries its own line). The list is not re-sorted,
  so existing error order is unchanged.

## 4. Approach

### 4.1 Structure (extendable for #195)

1. **Refactor first (no behavior change):** `Parser.body()` dispatches each
   trimmed body line through one function `lineKind(line, schema)` returning
   `'blank' | 'break' | 'options' | 'note' | 'block'`, and keeps the current
   page in a `PageDraft` object (`blocks`, `notes`, `options`, `firstLine`,
   `noteLines`). #195 adds a `'fence'` kind and a section stack to the draft
   without touching the note code. Under schema 2 `lineKind` never returns
   `'note'`.
2. **New pure module `tools/author/notes.ts`** (no I/O, `Map`s only):
   - `parseNoteLine(line): NoteLine | NoteLineError` (section 4.2);
   - `richTexts(block): { text: string; column: number }[]` (verse `text`,
     or `parts[0]` then `parts[1]`; headings and instructions return none).
     #195 extends it to recurse into section children;
   - `checkPageNotes(draft, report)`: duplicate IDs, unknown markers,
     unreferenced notes (section 4.4).
3. `syntax.ts` calls them; `convert.ts` and `cli.ts` need no logic change
   (the source map does the line mapping; diagnostics already go through
   `cleanForTerminal`).

### 4.2 Note line (schema 3)

A body line whose first character (after trimming) is an unescaped `^`:

```
^<id> <title> | <text>
```

- `<id>`: the characters after `^` up to the first space (not empty).
  Not shape-checked by the aid: the reader checks the note-ID shape (ADR
  0037 D1) and the error maps back to this line (AC9, AC13).
- After the space: trimmed; split at the **first** ` | `. `<title>` = the
  trimmed left side, `<text>` = the trimmed right side; both must be
  non-empty. A later ` | ` is part of the text. The separator is never in
  the output (AC5). Title and text are otherwise taken literally.
- Malformed (`^` alone, `^ x`, no space after the id, no ` | `, empty title
  or text): error
  `a note is written "^<id> <title> | <text>"; write \^ for a verse that starts with "^"`.
- No modifiers: a `^` reached after `@flag`, `[label]`, `x<N>` or `!option`
  is an error `a note line takes no modifiers (@flag, [label], x<N>, !option); write \^ for verse text that starts with "^"`.
- A literal leading `^` in a verse is `\^...` (the existing line-start
  escape; nothing new is consumed).
- Text: checked with #186's inline helper as a rich-text field (column =
  where the text starts in the input line), so unclosed `**` etc. are errors
  with a column. A `[^x]` node in the text is an error (AC8):
  `a note cannot link to another note: remove [^x]`.
- Title: plain text (ADR 0038 A1). #186's plain-field warning with field
  `note title`; a `[^x]` in a title gets the warning
  `note title is plain text: [^x] is shown as written, not as a note link`.
- Both get the existing `checkControls` warning.

### 4.3 Schema gating (AC6)

- `schema: 3`: section 4.2 applies.
- `schema: 2` or no header: a line is still a verse, unless `parseNoteLine`
  accepts it as a well-formed note; then error
  `notes need "schema: 3" in the header; write \^ for a verse that starts with "^"`.
  `[^id]` in verse text: unchanged (plain text; the reader decides). D-a.

### 4.4 Page placement and cross-checks

- A note belongs to the page it is written in, anywhere among the page's
  blocks; notes are kept in file order. Page option lines must still come
  before the page's first block (message unchanged); a note before them is
  fine, since options apply to blocks only.
- **Outside a page body** (AC9): a page that has notes but no block (notes
  only between two `---`, after a trailing `---`, or a body of notes only)
  gives, on its first note line,
  `notes must be on a page with at least one verse, heading or instruction`
  (instead of the existing empty-page error for that page, so one error,
  not two).
- At page end, `checkPageNotes`:
  - duplicate ID on the page (`Map` id -> first line):
    `note "w1" is declared twice on this page (first on line 12)` at the
    second line (AC9);
  - every `note` node in `richTexts` of each block, in order, whose id is not
    declared on this page: error on the block's line with the design
    microcopy (#186 design 6):
    `[^w3] points to no note on this page. Add a note with id "w3" or remove the marker.`
    (AC7; same id twice on one line is reported once per line);
  - every declared note no marker references: **warning** on its line
    (Q2, AC10):
    `note "w2" is not referenced on this page; check its id or add [^w2] to a verse`.
  - IDs in messages go through the existing `quoted()`/`truncate`. Marker
    IDs come from `parseInline` and already have the note-ID shape.
- The same ID on another page is a different note (AC2).

### 4.5 Output (AC3, AC4)

```ts
export interface AuthoredNote { id: string; title: string; text: string }
export interface AuthoredPage { firstWordEmphasis?; quoteMarks?; justify?; blocks; notes?: AuthoredNote[] }
```

- Page key order: display options, `blocks`, then `notes` (only when the
  page has at least one note; never `notes: []`). Note key order `id`,
  `title`, `text`; built as fixed-key literals.
- `schemaVersion` comes from #186 (`3` whenever notes are possible).
- Same input -> byte-identical JSON (no maps iterated into the output).
- Source map: `pathLabel(['pages', p, 'notes', i])` -> the note's line, so
  the reader's note errors (ID shape, title/text length, bidi in the title,
  21+ notes) land on the line (AC9). Marker errors from the reader map to
  the block line as today.

### 4.6 Bounds (security C6/C7 of #125 carried over)

- At most `CONTENT_LIMITS_V3.notesPerPage + 1` notes are kept per page (the
  reader then reports `too-many` on the page), like `KEEP_BLOCKS`; further
  note lines are still parsed for errors but not stored.
- Linear scanning only: `indexOf`/`startsWith`, no new regular expression;
  `parseInline` is linear (ADR 0037). All lookups keyed by file text are
  `Map`s (`__proto__` as an ID is an ordinary key). Diagnostics stay capped
  at 100 per list ("and N more", AC12).

### 4.7 Rejected

- Letting the reader report unknown markers alone: one error per run, and
  its path names the block, not the marker id with the microcopy (AC7 wants
  every error at once). The rule is one `Map` lookup over `parseInline`
  output, not a copy of the schema.
- Making every `^` line an error under schema 2: would change existing v2
  books that start a verse with `^` (AC4).
- A regex for the note line: `indexOf` is simpler and bounded.

## 5. Contracts

- **Input format** (new, schema 3 only): section 4.2 / 4.3. Escape `\^`.
- **Output**: content schema v3 per ADR 0038 A1 (`PageV3.notes`), validated
  by the reader's `parseContentText`; no new field, limit or ID shape in the
  aid (AC13).
- **CLI**: no new flag, exit codes unchanged (0 with warnings, 1 errors,
  nothing written; 2 usage/I/O) (AC11).
- No API, realtime message, group position, server or protocol change.

Data model changes: none (no database). `Docker impact: none`.

## 6. Files

### Create
| Path | What |
|---|---|
| `apps/reader/tools/author/notes.ts` | `parseNoteLine`, `richTexts`, `checkPageNotes`, `AuthoredNote` |
| `apps/reader/test/author-notes.node.test.ts` | unit tests of `notes.ts` |
| `apps/reader/test/fixtures/author/notes-he.txt` | `schema: 3`, RTL, invented text: two pages, same id on both, marker twice, one unreferenced note, emphasis in a note |
| `apps/reader/test/fixtures/author/notes-en.txt` | `schema: 3`, LTR, invented text, a two-part verse with a marker in each half, `\^` verse |

### Modify
| Path | What |
|---|---|
| `apps/reader/tools/author/syntax.ts` | chunk 1: `lineKind` + `PageDraft` refactor; chunk 2: note lines, gating, `AuthoredPage.notes`, source map, outside-page error, D-b label rule; chunk 3: page-end checks |
| `apps/reader/test/author-syntax.node.test.ts` | every error/warning with line numbers; v2 cases |
| `apps/reader/test/author-convert.node.test.ts` | new fixtures pass `parseContentText`; reader note errors mapped to note lines; every old fixture byte-identical |
| `apps/reader/test/author-cli.node.test.ts` | marker error: exit 1, no file; unreferenced note: exit 0, warning on stderr |
| `apps/reader/README.md` | "Authoring aid" (section 8) |
| `apps/reader/CHANGELOG.md` | "Unreleased": notes in the authoring aid |

## 7. Docs impact

- `apps/reader/README.md`, "Authoring aid" -> "Format": a `^` row in the
  body table (schema 3 only), a short "Notes" paragraph with a neutral,
  invented example (one page, two markers, two notes), where notes may sit,
  `\^` added to the escape list (schema 3), the `[^` label rule; "Errors and
  warnings": the new messages (unknown marker, duplicate, note in note,
  outside a page, schema gating, unreferenced warning); the guarantee that
  input without `schema: 3` features converts byte-identically. Remove the
  "#184: authoring aid has no notes syntax yet" sentence #184 adds.
- `apps/reader/CHANGELOG.md` "Unreleased".
- `docs/conventions.md`: none (no ADR, no project-wide choice).
- No real book or Sefaria text anywhere (AC15).

## 8. Risks / edge cases

- **Stack not implemented** (section 2): the biggest risk. #186 chunk 5's
  helper name and column tracking are planned, not written; the engineer
  adapts to the real names, and returns `BLOCKED` if the header is missing.
- Merge conflicts in `syntax.ts` with #186 chunk 5 and later with #195:
  chunk 1 (pure refactor) lands first to keep them small.
- A v2 verse in the exact note shape now errors (D-a); README states it.
- `[^w1] text` under schema 3 errors instead of becoming a label (D-b).
- Long notes: up to 2000 characters on one line; the input cap (1 MiB) and
  the reader's limit bound it.
- Same marker twice on one line, marker in both halves, marker in a hidden
  (`@flag`) verse: all count as references (ADR 0038 C1 counts hidden
  blocks).
- Notes on a page that exceeds the reader's block cap: notes still mapped.
- Lone surrogates / controls in id or title: passed through, the reader
  refuses; messages are cleaned for the terminal (C5).

## 9. Security

Security-sensitive: no

The change is a local, offline CLI that turns the author's own file into
JSON; it adds no endpoint, message handler, auth, schema field, dependency,
secret or PII. The output is not trusted by anything: every file still goes
through the reader's strict v3 validation (ADR 0038 B1) and React-text
rendering. The #125 controls are carried over: `Map` lookups and fixed-key
literals (C6), linear scanning and capped diagnostics (C7), values passed
through unchanged (C8), terminal-cleaned messages (C5). The orchestrator
may still run the security plan review (it did for #125).

## 10. Implementer model

Implementer model: opus
Reason: it builds on three stack PRs whose aid/notes code is not written
yet (names must be reconciled at implementation time), touches a 580-line
parser shared with #186 and #195, and has ~8 files; the parser has subtle
gating/escape edges.

## 11. Test plan (mapped to acceptance criteria)

| AC | Test |
|---|---|
| AC1 | `author-syntax`: `[^w1]` in verse text and in each half passes through byte-for-byte under `schema: 3` |
| AC2 | one note, several notes, notes before/between/after blocks, same id on two pages |
| AC3 | key order (`blocks` then `notes`; `id`, `title`, `text`); file order; two runs byte-identical |
| AC4 | every existing fixture converts byte-identically (no header); a `schema: 3` input without notes gives the same JSON as #186's aid (snapshot from a fixture); no `notes` key on pages without notes |
| AC5 | the first `\|` with spaces splits, a later one stays in the text; `^`/id/separator not in output; asterisks/backslashes kept raw |
| AC6 | `schema: 2` and no header: well-formed note line -> error with line; `^abc`, `^ x | y`, `^w1 x` stay verses; `[^w1]` in a v2 verse unchanged, no new diagnostic |
| AC7 | unknown marker -> error naming the id on the block's line; marker for a note of another page -> error |
| AC8 | `[^x]` in note text -> error on the note's line |
| AC9 | duplicate id (both lines in the message), malformed note lines (each shape), modifiers before `^`, notes on a page with no blocks / after a trailing `---` / between two `---`; via `author-convert`: bad ID shape, 81-char title, 2001-char text, 21 notes -> reader error on the note's line |
| AC10 | unreferenced note -> warning with line, exit 0, output written |
| AC11 | `author-cli`: errors -> exit 1, no file; warnings only -> exit 0 |
| AC12 | 101+ marker errors -> 100 plus "and N more errors"; same for warnings |
| AC13 | both new fixtures pass `parseContentText`; no limit/ID constant defined under `tools/` (a test greps `notes.ts` for none, or review) |
| AC14 | RTL (`notes-he.txt`) and LTR (`notes-en.txt`) fixtures; `\^` verse; D-b label error; emphasis error in note text with column; title plain-field warnings |
| AC15 | README reviewed by QA; fixtures invented |

## 12. Implementation chunks

Precondition (not a chunk): section 2 holds; `git merge origin/feat/190-reader-section-repeat`
into this branch (merge commit), checks green.

1. `refactor(reader): dispatch authoring aid lines by kind`
   (`syntax.ts` `lineKind` + `PageDraft`; no behavior change, existing tests green)
2. `feat(reader): parse page notes in the authoring aid`
   (`notes.ts` `parseNoteLine`/`richTexts`, `syntax.ts` note lines, schema
   gating, D-b, outside-page error, `notes` output, source map, keep cap;
   `author-notes`/`author-syntax` tests)
3. `feat(reader): check note markers in the authoring aid`
   (`checkPageNotes`: duplicates, unknown markers, note-in-note, title
   warnings, unreferenced warning; tests incl. AC12)
4. `test(reader): convert note fixtures through the reader`
   (`notes-he.txt`, `notes-en.txt`, `author-convert`, `author-cli`)
5. `docs(reader): document notes in the authoring aid`
   (README "Authoring aid", CHANGELOG)
