# Spec: #125 feat(reader): authoring aid for verse texts

Issue: https://github.com/MosheRW/sync-system/issues/125

Stacked on #124 (branch `feat/124-repeat-counter`), which is stacked on #123 (PR #130); merge bottom-up.

## Problem / motivation

Authoring a schema v2 verse book (#123, ADR 0026) means hand-writing nested JSON: pages, blocks, `parts`, `label`, `when`, flags. That is slow and error-prone for people who just have text. This adds an authoring aid: write or paste verse text in a simple plain-text format and get a valid schema v2 file, without writing JSON.

## User stories

- As a content author, I want to paste verses one per line with a few simple markers, so that I get a valid v2 book without writing JSON.
- As an author, I want clear line-numbered errors when my text is not valid, so that I can fix it quickly.
- As a maintainer, I want the aid to reuse the reader's v2 validation, so that its output can never be a file the reader refuses.

## Acceptance criteria

Format and conversion
- [ ] AC1: A documented plain-text format converts to a schema v2 JSON document. Header lines set `contentId`, `title`, `lang`, `dir`. One verse per line. Page-break markers create pages. Markers cover: heading, instruction, verse label, two-part line (`parts`), `when` flag, flag declaration, and the display options (`firstWordEmphasis`, `quoteMarks`, `justify`) at book and page level (and block level where the format allows).
- [ ] AC2: The output is accepted by the reader's own v2 parser (`parseContentText`). A test converts each fixture and asserts `ok: true`. No second copy of the schema or limits is written.
- [ ] AC3: Output is deterministic: same input gives byte-identical JSON (stable key order, 2-space indent, trailing newline), so diffs are reviewable.
- [ ] AC4: A verse line without markers becomes a `verse` block with `text` only. The two-part marker produces `parts` with exactly two non-blank halves, and the dash is never written into the text.
- [ ] AC5: Plain text is taken literally: no escaping rules are needed for ordinary punctuation, and no HTML or markdown is interpreted. Text is only ever written as JSON string values.

Errors
- [ ] AC6: Invalid input never produces a partial file. Every problem is reported with its input line number and a short reason (unknown marker, undeclared flag in `when`, bad `parts`, missing `contentId`, a limit exceeded, validator error mapped back to a line when possible). Exit code is non-zero on any error.
- [ ] AC7: Input that parses but fails the reader's validation (limits, bidi control characters in labels, lone surrogates) is reported using the reader's typed error, not silently altered.

Direction and encoding
- [ ] AC8: Input and output are UTF-8 (BOM tolerated on input). Hebrew (RTL), English (LTR) and mixed-direction input convert with `dir`/`lang` taken from headers or markers and no characters reordered or dropped. Tests include an RTL, an LTR and a mixed fixture.

Delivery
- [ ] AC9: Form and output channel are as decided at Gate 1 (Q1, Q2). Recommended: a repo CLI that reads a text file (or stdin) and writes a `.json` file or stdout.
- [ ] AC10: The tool never makes a network request and has no dependency on any external text source or fetching tool.
- [ ] AC11: The aid does not write into `apps/reader/content/` by itself; the author follows the existing "Adding a bundled book" steps.

Repeat counter (#124)
- [ ] AC12: Decided at Gate 1 (Q5). If included, a marker sets the #124 repeat attribute on a verse or section, and the output is validated by the #124 parser.

Content, tests, docs
- [ ] AC13: Fixtures and the example input in the docs are public-domain Psalms only (Hebrew, and optionally public-domain KJV English); nothing is taken from an external source at build or run time.
- [ ] AC14: Unit tests cover every marker, every error case in AC6, determinism (AC3), v2 round-trip via the reader parser (AC2), and the three direction fixtures (AC8). CI checks (lint, typecheck, test) pass.
- [ ] AC15: Docs: reader README gains an "Authoring aid" section (format reference, example input and output, how to run, how errors look), linked from "Adding a bundled book"; reader `CHANGELOG.md` entry; an ADR only if a project-wide choice is made (for example a new dependency or shared package).
- [ ] AC16: Existing reader behaviour, bundled samples and fingerprints are unchanged; no change to `packages/protocol`, the server or the sync payload.

## Out of scope

- Fetching, downloading or importing texts from any external source, and any Sefaria tooling.
- Hanukkah or other non-public-domain texts in samples, fixtures or docs.
- Converting v1 files to v2, and reverse conversion (JSON to text).
- Hosting, user accounts, or storing authored drafts.
- Hebrew-calendar or date logic, automatic verse numbering, and changing the v2 schema itself.
- A rich visual (WYSIWYG) editor.
- A release or version bump (the release process owns that).

## Open questions (each with a recommended answer)

- Q1 Form: CLI script in repo, an in-app page, or both? Recommended: **CLI only for v1** (e.g. `pnpm --filter @mosherw/sync-system-reader author <in.txt>`), with the converter as a pure function module so an in-app page can reuse it later. Authors of bundled books already work in the repo; a page adds UI, i18n, accessibility and a new public surface.
- Q2 Output: file or copy-to-clipboard? Recommended: **write to a file (`--out`) or stdout**; no clipboard. Default output path next to the input with `.json`.
- Q3 Input syntax? Recommended: line-based. `key: value` header lines at the top (`contentId`, `title`, `lang`, `dir`, `flag: first-night = First night`), then body. A line is a verse by default. Prefix markers: `# ` heading, `> ` instruction, `[label] ` verse label, ` | ` between the halves of a two-part line, `@flag ` for `when`, `---` page break, directive lines `!justify` / `!quotes` / `!first-word` (and `!no-...`) applying to the current page (before the first page break: the whole book). Exact spelling is the architect's call.
- Q4 Validation: reuse the reader's v2 parser? Recommended: **yes, mandatory** (AC2, AC7); the converter builds the object and calls the validator, with no schema copy.
- Q5 Repeat counter (#124): include? Recommended: **include only if #124's attribute is a single optional field per verse/section** (one marker, e.g. `x3 `); otherwise defer to a follow-up. Decide once #124's shape is known.
- Q6 RTL/LTR: Recommended: `dir` and `lang` set in the header (per-block `dir:` marker only if trivial); the converter never infers or reorders, and warns if `lang: he` has `dir: ltr`.
- Q7 Scope of v1: Recommended: everything in AC1 except per-block `dir`/`lang` overrides; no interactive or watch mode, no import of existing JSON.
- Q8 Where does the code live? Recommended: `apps/reader/tools/` reusing the reader's content modules via relative import; the architect confirms against the build and tsconfig layout.
