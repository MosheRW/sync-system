# Spec: #195 feat(reader): counted sections in the authoring aid

Issue: https://github.com/MosheRW/sync-system/issues/195

Stacked on #194 (`feat/194-author-notes-syntax`, draft PR #196) -> #193 (#190) -> #192 (#184) -> #191 (#186) -> #189 (#183); merge bottom-up. The reader code for #190 is not implemented yet; ADR 0040 (`docs/decisions/0040-counted-sections-in-schema-v3.md`, Proposed) and `docs/issues/190/spec.md` are the contract. Reference `docs/issues/194/spec.md` for the `schema` header (its Q3) and the `^` note marker and `\^` escape; this issue does not re-specify them.

## Problem / motivation

Content schema v3 (ADR 0040, #190) adds a `section` wrapper block that repeats a whole passage (several blocks) with one counter. The authoring aid (`apps/reader/tools/author`, #125) cannot write it, so authors must hand-edit the JSON.

## User stories

- As a book author, I want to mark a group of blocks as a counted section in the authoring aid, so that I get a valid schema v3 `section` block without editing JSON by hand.
- As a book author, I want a line-numbered error when a section is wrong, so that I fix my text instead of a refused book.
- As a maintainer, I want output without sections to stay byte-identical, so that existing books and fixtures do not change.

## Facts the spec relies on (ADR 0040)

- Wrapper: `{ type: "section", repeat, blocks, label?, when? }`, nothing else (A1). `repeat` integer 2-1000; `blocks` 1 or more; `label` 1-80 characters; `when` a declared flag ID.
- Children: paragraph, heading, verse, instruction. No `section` inside a section, no verse `repeat` inside, no `when` on a child (B1).
- A section lives on one page and cannot cross a page. Verses and sections share one cap of 256 counted items per file (C1, E1).
- Children inherit direction, language and display options from the page; the wrapper has no display fields (A1).
- The reader's `parseContentText` owns every length and range check (#125 AC2); the aid must not copy the limits, it maps the reader's errors back to input lines.

## Acceptance criteria

Syntax and output
- [ ] AC1: With `schema: 3`, the aid can write a section: an opening line with `repeat`, optional `label` and optional `@flag`, the blocks inside, and a closing line, using the syntax decided at Gate 1 (Q1). Syntax is consistent with the aid's existing tokens (`x<N>`, `@flag`, ` | `) and does not collide with #194's `^` and `\^`.
- [ ] AC2: Output is a schema v3 `section` block with fixed key order `type`, `repeat`, `label` (if any), `when` (if any), `blocks`; no other fields. Output is deterministic (same input gives byte-identical JSON).
- [ ] AC3: The blocks inside a section are written with the existing block syntax (`#`, `>`, `[label]` verses, paragraphs), and become the section's `blocks` in order. Several sections may sit on one page, with plain blocks and counted verses between them.
- [ ] AC4: Output of input with no sections stays byte-identical to today (and to #194's output for the same input).
- [ ] AC5: A `^` note line inside a section is allowed and belongs to the page's notes, not to the section (notes are page level, ADR 0038); see Q4.

Schema gating
- [ ] AC6: Sections need the explicit `schema: 3` header (ADR 0037 E1). With `schema: 2` or no header, an opening line gives an error with its line number saying that sections need `schema: 3`.

Errors (each with the input line number; the reader's own validation is mapped back to the line)
- [ ] AC7: A section with no blocks (empty) is an error at its opening line.
- [ ] AC8: A section opened and never closed, and a closing line with no open section, are errors.
- [ ] AC9: A page break (`---`) inside an open section is an error (a section cannot cross a page).
- [ ] AC10: A section opened inside a section is an error ("a section cannot contain another section", ADR 0040 B1).
- [ ] AC11: A verse with its own `x<N>` repeat inside a section is an error; a `@flag` on a block inside a section is an error ("put the flag on the section"); both per ADR 0040 B1.
- [ ] AC12: An undeclared `@flag` on a section is an error (same check as for blocks today).
- [ ] AC13: `repeat` outside 2-1000, a label outside 1-80 characters or a malformed label, and more than 256 counted items (verses with `repeat` and sections together) are reported through the reader's own validation, mapped to the section's opening line (or the offending line).
- [ ] AC14: Errors never produce a partial file and the exit code is non-zero, as today. Diagnostics are capped like the existing ones ("and N more").

Validation and tests
- [ ] AC15: Output of every valid fixture passes the reader's own v3 `parseContentText`; no second copy of the schema, limits or caps is written. Because the reader's section validation lands with #190, the fixture check runs against the stacked branch.
- [ ] AC16: Tests cover valid input (one section, two sections on a page, section with label, with `@flag`, with heading plus verses, mixed with a counted verse, RTL and LTR text) and each error above, including line numbers.

Docs
- [ ] AC17: The README "Authoring aid" section documents the section syntax with a neutral example, the errors, the `schema: 3` requirement and the byte-identical guarantee. No real book or Sefaria text in examples, fixtures or docs.

## Out of scope

- Reader rendering, sync and counting of sections (#190).
- Notes syntax (#194); the `schema` header is specified in #194 (Q3 there), not here.
- Nested sections (refused by ADR 0040 B1).
- Section-level `dir`, `lang`, `layout` or display options (ADR 0040 A1 rejects them for v3).
- Any change to the reader's limits or validation.
- Auto-numbering or suggesting section names.

## Open questions

Resolved at Gate 1 (user, 2026-12-09):

- Q1 (resolved): **option A**, fence lines. `::: x7 @flag | Label` opens a
  section, a bare `:::` closes it; reuses the aid's `x<N>`, `@flag` and ` | `
  tokens; a text line that starts with `:::` is written `\:::`.
- Q2 (resolved): a section opened inside a section is the aid's own
  line-numbered error (ADR 0040 B1 forbids nesting).
- Q3 (resolved): per #194's plan, the `schema` header is not added here
  (#186's aid chunk 5 adds it; the aid reads `document.schemaVersion`).
- Q4 (resolved): a `^` note line inside a section is allowed; the note
  belongs to the page.
- Q5 (resolved): an empty label after ` | ` is an error.
- Output with no sections stays byte-identical (AC4).

Original options, for the record:

Q1 (main): input syntax for opening and closing a section. All candidates are line based and use tokens the aid already has (`x<N>` for the count, `@flag` for the condition, ` | ` to separate free text). Current line-start markers: `#`, `>`, `[label]`, `@flag`, `!option`, `x<N>`, `---`, `\`, plus `^` from #194. Examples are neutral.

- Option A, fence lines (recommended):
  ```text
  ::: x7 @late | Passage A
  # Heading of the passage
  [a] First line of the passage.
  [b] Second line.
  :::
  ```
  Opening line: `:::` then `x<N>`, then optional `@flag`, then optional ` | label`. Closing line: bare `:::`. Pros: familiar fence style, one visible marker for both ends, reuses `x<N>`, `@flag` and ` | `, `:::` collides with no existing marker or with `^`. Cons: new two-line construct; the closing fence has no name, so a missing close shows only at the next `---` or the end of the file (AC8 covers it).
- Option B, named open and close:
  ```text
  section x7 @late | Passage A
  ...
  end section
  ```
  Pros: self-describing, no punctuation to learn, mismatches read clearly. Cons: a line of plain text starting with `section` or `end section` is ambiguous with a paragraph, so it needs an escape rule (`\`) and a new reserved word, unlike every other marker, which is a symbol.
- Option C, brace pair:
  ```text
  { x7 @late | Passage A
  ...
  }
  ```
  Pros: very short, obvious nesting shape. Cons: `{` and `}` are common in text lines, so the escape rule bites more often; reads as code.

Recommendation: A. Escape: a text line that must start with `:::` is written `\:::`, the same `\` line-start escape as today (under `schema: 3`).

Q2: nested sections. ADR 0040 B1 forbids a section inside a section (`invalid-value`, "a section cannot contain another section"); the aid should report the same as its own line-numbered error (AC10) rather than only forwarding the reader's error. Confirm.

Q3: the `schema` header. This issue assumes #194 (or an earlier aid change in the stack) adds `schema: 2 | 3`. If neither lands before implementation, the architect decides who adds it; this issue does not re-specify it.

Q4: a `^` note line inside a section (AC5). Assumed allowed because notes are page level and are not blocks. Alternative: refuse, to keep the section's text contiguous. Recommended: allow.

Q5: an unreferenced or empty label. `| ` with nothing after it: error (label is 1-80 characters) or treated as no label? Recommended: error, to avoid a silent difference.
