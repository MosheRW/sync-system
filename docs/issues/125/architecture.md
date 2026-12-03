# Architecture: #125 feat(reader): authoring aid for verse texts

Spec: [spec.md](spec.md). Gate 1 (2026-12-03): every pm recommendation
accepted (Q1-Q8); Q5 included with the orchestrator's contract below.
Stacked on #124 (branch `feat/124-repeat-counter`) and #123 (PR #130); merge
bottom-up. No design step (CLI only, no app UI).

## 1. Repo layout

- Layout: **monorepo** (pnpm workspaces `apps/*`, `packages/*`; no
  submodules, no turbo/nx). One issue, one branch, one PR.
- Touched package: `apps/reader` (`@mosherw/sync-system-reader`) only.
  Checks: `pnpm --filter @mosherw/sync-system-reader typecheck`, `... test`,
  plus root `pnpm lint`, `pnpm typecheck`, `pnpm test`.
- Not touched: `packages/*`, `apps/sync-server`, the sync payload, compose
  files, the reader image (AC16).

## 2. Dependency on #124 (repeat counter)

Contract set by the orchestrator for #124: a verse may carry an optional
attribute **`repeat`**, an integer **2-1000**, in content schema **v2**; #124
adds it to `contentSchemaV2` (`apps/reader/src/content/schema-v2.ts`) and its
limit to `CONTENT_LIMITS_V2`. This plan depends on that field:

- The converter writes `repeat` from the `xN` marker (section 4) and leaves
  the range check to the reader's parser (AC2: no second copy of limits).
- Chunk 4 (the `xN` marker) needs #124's schema change on this branch. The
  engineer merges `origin/feat/124-repeat-counter` (and
  `origin/feat/123-verse-display` if newer) first. If `repeat` is not in
  `schema-v2.ts` yet, the engineer does chunks 1-3 and 5-6, then returns
  `BLOCKED` for chunk 4 rather than guessing.
- If #124's approved plan changes the field (name, type, range, or allows it
  on non-verse blocks), this plan comes back to Gate 2.

## 3. Decisions

`Decisions: none open`. No new dependency, no shared package, no
project-wide choice. Location, run mechanism and syntax were settled at
Gate 1 (Q1-Q8, Q3 spelling delegated to this plan). Next free ADR number is
unchanged (0032; `docs/conventions.md` is not touched by this issue).

## 4. The text format ("verse text", `.txt`, UTF-8)

### Lines
- Input is UTF-8; a leading BOM is dropped. Lines end in `\n`, `\r\n` or `\r`.
  Line numbers start at 1 and count every physical line.
- Each line has its trailing spaces and tabs removed. Every text value
  (heading, instruction, verse text, each part, label, header value) is
  trimmed of spaces and tabs at both ends. Nothing else is changed: no
  escaping, no HTML or markdown, no reordering, no Unicode normalisation
  (AC5, AC8).

### Header (from line 1 to the first blank line)
| Line | Sets |
|---|---|
| `contentId: samples/verses-he` | `contentId` |
| `title: תהילים: פסוקים` | `title` (split at the first `:`, so titles may hold colons) |
| `lang: he` | document `lang` |
| `dir: rtl` | document `dir` |
| `flag: morning = בוקר` | appends `{ id, label }` to `flags`, in file order (split at the first ` = `) |
| `!quotes`, `!justify`, ... | a book-level display option (table below) |

- Keys are case-sensitive. Each key except `flag` at most once. Values are
  passed through verbatim; the reader's parser judges them (bad `dir`,
  `lang`, `contentId`, flag IDs, bidi controls in labels: AC7).
- `dir`/`lang` are never inferred (Q6). Warning (stderr, exit 0) when
  `dir: ltr` is set with a `lang` whose primary subtag is `he`, `yi`, `ar`,
  `fa` or `ur`.
- A header with no blank line after it is reported on the first line that is
  not `key: value` ("did you forget the blank line after the header?").

### Body (after the first blank line)
| Line | Result |
|---|---|
| blank | ignored |
| `---` | page break |
| only option tokens, e.g. `!justify !no-quotes` | options of the current page; must come before the page's first block |
| `# text` | `{ "type": "heading", "text" }` |
| `> text` | `{ "type": "instruction", "text" }` |
| any other text | `{ "type": "verse", "text" }` (AC4) |
| `A \| B` (space, `\|`, space) in a verse | `"parts": ["A", "B"]` instead of `text`; the separator is never written (AC4) |

Prefix modifiers, before the kind marker, separated by one space, in any
order, each at most once:

| Modifier | Sets | Allowed on |
|---|---|---|
| `@morning` | `when` | heading, instruction, verse |
| `[א]` | verse `label` (up to the first `]`) | verse |
| `x7` | verse `repeat` (`x` + 1-9 digits, no leading zero) (#124) | verse |
| `!quotes` etc. | verse display option | verse |

Example: `@evening [ו] x3 !no-justify ה' ישמרך מכל רע | ישמר את נפשך.`

Option tokens (book, page or verse level):
`!first-word` / `!no-first-word` (`firstWordEmphasis`), `!quotes` /
`!no-quotes` (`quoteMarks`), `!justify` / `!no-justify` (`justify`).

Escape: a `\` where a modifier or kind marker could start ends marker
parsing; it is removed and the rest of the line is verse text
(`\# not a heading`, `\--- dashes`, `[1] \x2 is text`). This is the only
escape and is needed only for a verse that starts with `#`, `>`, `@`, `[`,
`!`, `x<digit>`, `---` or `\`. A literal ` | ` inside a verse can't be
written (documented limitation); `|` without spaces is ordinary text, and
headings and instructions are never split.

### Output (AC3)
`JSON.stringify(document, null, 2) + "\n"`, objects built in a fixed key
order, absent values omitted (never `undefined` or `null` keys):
- document: `schemaVersion` (always `2`), `contentId`, `title`, `lang`,
  `dir`, `firstWordEmphasis`, `quoteMarks`, `justify`, `flags`, `pages`
- page: `firstWordEmphasis`, `quoteMarks`, `justify`, `blocks`
- heading / instruction: `type`, `text`, `when`
- verse: `type`, `label`, `text` | `parts`, `when`, `repeat`,
  `firstWordEmphasis`, `quoteMarks`, `justify`

Out of scope (Q7): page- or block-level `dir`/`lang`, paragraph blocks,
comments, includes, watch mode, JSON-to-text.

## 5. Approach

Three small modules in `apps/reader/tools/author/` (Q8 confirmed against the
build: compiled the same way as `server/`, with its own tsconfig):

1. **`syntax.ts`** (pure): lines -> a v2 document object plus a source map
   (`pathLabel` string -> line), and a list of syntax diagnostics. No length
   or range checks (those belong to the reader). Linear scanning with
   `startsWith`/`indexOf`; the only regexes are anchored and bounded
   (`^x([1-9][0-9]{0,8}) `). `Map`s for option and header-key lookups.
2. **`convert.ts`** (pure, reusable later by an in-app page, Q1): runs
   `syntax.ts`; if there are syntax errors, returns all of them (capped at
   100 plus "and N more") and no output. Otherwise serialises, calls the
   reader's **`parseContentText(json)`** (AC2, Q4), and on `ok: false`
   maps the typed error back to a line: the source map is keyed by the
   reader's exported `pathLabel(['pages', p, 'blocks', b])`,
   `pathLabel(['pages', p])` and `pathLabel(['flags', i])`, so the lookup
   uses the reader's own labels; a `''` path is reported as "header". The
   detail is the reader's own text, unchanged (AC7). Returns
   `{ ok: true, json, warnings } | { ok: false, errors, warnings }`.
   Imports only `../../src/content/*` (no `node:` modules, no I/O).
3. **`cli.ts`**: argument parsing (`node:util` `parseArgs`, strict), file
   I/O, exit codes. Exports `runCli(argv, io)` for tests; a tiny `main`
   guard calls it with the real process.

Run: `pnpm --filter @mosherw/sync-system-reader author <input.txt> [--out <file>|-] [--force]`.
The `author` script is `tsc -p tsconfig.tools.json && node dist-tools/tools/author/cli.js`
(pnpm appends the arguments). Relative paths resolve against `INIT_CWD`
(set by pnpm to the directory the user ran it from), falling back to
`process.cwd()`.

CLI behaviour:
- Input `-` reads stdin. Input over **1 MiB** (a tool constant, not a schema
  limit; lowered from 16 MiB in review round 2) is refused before decoding;
  stdin reading stops at the cap.
- Decoding uses `TextDecoder('utf-8', { fatal: true })`: invalid UTF-8 is an
  error, never silently replaced.
- Default output: the input path with its extension replaced by `.json`;
  stdin defaults to stdout; `--out -` writes stdout. Never writes into
  `apps/reader/content/` by itself (AC11): only the default next to the
  input or the path the author names.
- Refused: output path equal to the input path (resolved); existing output
  without `--force`; missing output directory (no `mkdir`).
- Nothing is written unless conversion fully succeeded (AC6). Without
  `--force` the file is created exclusively (`wx`); with `--force` a temp
  file in the same directory (`wx`) is renamed over the target.
- Diagnostics on stderr, `<input>:<line>: error: <message>` (or
  `<input>: error: header: ...`, `warning:` for warnings; `<stdin>` for
  stdin). Quoted file values go through the reader's `truncate`.
- Exit codes: `0` success (warnings allowed), `1` conversion errors,
  `2` usage or I/O errors.
- No network modules, no `fetch`, no `eval`, no child processes (AC10).

Alternatives rejected:
- Running the `.ts` sources directly with Node 24 type stripping (as
  `scripts/release/*.ts` do): the reader's modules import `./x.js`, which
  type stripping does not rewrite, so it would need a loader or a new
  dependency (`tsx`): an ADR for no gain.
- A JSON-schema copy or a second validator: forbidden by AC2/Q4.
- A YAML or markdown front-matter format: needs a parser dependency and
  escaping rules (AC5).
- Code in `scripts/` at the root: far from the reader modules it reuses and
  outside the reader's typecheck and tests.

## 6. Files

Create:
- `apps/reader/tools/author/syntax.ts`: line parser and source map.
- `apps/reader/tools/author/convert.ts`: `convertVerseText(text)`, validation via `parseContentText`, error mapping.
- `apps/reader/tools/author/cli.ts`: `runCli`, I/O, exit codes.
- `apps/reader/tsconfig.tools.json`: Node-only build of `tools/` (lib ES2023, `types: ["node"]`, `customConditions: []`, `rootDir: "."`, `outDir: "dist-tools"`, no declarations or source maps), mirroring `tsconfig.server.json`.
- `apps/reader/test/author-syntax.node.test.ts`: every marker, header, escape, option level, error case.
- `apps/reader/test/author-convert.node.test.ts`: reader validation, error mapping, determinism, exact bytes, fixtures, round-trip.
- `apps/reader/test/author-cli.node.test.ts`: CLI in a temp directory.
- `apps/reader/test/fixtures/author/verses-he.txt`: round-trip source (section 8).
- `apps/reader/test/fixtures/author/psalm-23-kjv.txt`: LTR (KJV Psalm 23, `lang: en`, `dir: ltr`).
- `apps/reader/test/fixtures/author/psalm-23-mixed.txt`: mixed (Hebrew book with Hebrew/KJV two-part lines).
- `apps/reader/test/fixtures/author/psalm-136-repeat.txt`: `xN` on the refrain (chunk 4).

Modify:
- `apps/reader/package.json`: `author` script; `typecheck` adds `tsc -p tsconfig.tools.json --noEmit`.
- `apps/reader/tsconfig.json`: add `tools` to `include` (typecheck with tests, ESLint project service).
- `.gitignore`, `.prettierignore`: `dist-tools`.
- `eslint.config.js`: ignore `**/dist-tools/**`.
- `apps/reader/test/boundaries.node.test.ts`: `src/` never imports `tools/`; `tools/` imports no network module (`node:http(s)`, `node:net`, `node:tls`, `node:dgram`, `node:child_process`, `undici`) and never calls `fetch`; `convert.ts`/`syntax.ts` import only `../../src/content/`.
- `apps/reader/test/readme.node.test.ts`: `## Authoring aid` in the heading list.
- `apps/reader/README.md`, `apps/reader/CHANGELOG.md` (docs chunk).

No change to `apps/reader/src/**` (the converter uses existing exports:
`parseContentText`, `pathLabel`, `truncate`), so existing behaviour, samples
and fingerprints are unchanged (AC16).

## 7. Data model, contracts, Docker

- Data model: none. The output is schema v2 as defined by ADR 0028 plus
  #124's `repeat`; no schema change in this issue.
- Contracts: the text format in section 4 (documented in the README) and the
  CLI (arguments, exit codes, diagnostic format). No API or realtime
  message.
- `Docker impact: none`: the `build` script and the image copy only `dist/`
  and `dist-server/`; `dist-tools/` is built only by `author`.

## 8. Test plan

Runner: vitest (`apps/reader/test/**`), node environment
(`// @vitest-environment node`). Fixtures are public-domain Psalms only
(Hebrew and KJV), written in the repo; nothing fetched (AC13).

| AC | Tests |
|---|---|
| AC1 | each header key; each body line kind; `---`; option tokens at book, page and verse level, `!no-` forms; modifiers in any order; `@flag` on heading, instruction and verse; escapes |
| AC2 | every fixture: `parseContentText(json).ok === true` and the parsed document `toStrictEqual(JSON.parse(json))` (nothing transformed) |
| AC3 | converting twice gives identical strings; one small input compared to an exact expected string (key order, 2-space indent, trailing `\n`); header order in the input does not change output order |
| AC4 | a plain line is `{ type: 'verse', text }` only; `A \| B` gives two parts without the separator; two separators, a missing half (`A \|`, `\| B`) are errors |
| AC5 | `<b>`, `&amp;`, `*x*`, quotes, backslashes inside text, `"`, tabs kept verbatim |
| AC6 | one test per syntax error (unknown header key, duplicate key/option, flag without ` = `, unknown option, page option after a block, empty page, trailing `---`, no blocks, unclosed or empty label, modifier with no text, label/`xN`/option on heading or instruction, bad `xN` token, missing blank line after header) asserting line number and message; several errors in one file are all reported; result has no `json` |
| AC6/AC7 | reader errors mapped to the right line: undeclared `@flag`, missing `contentId` ("header"), bad `dir`, bidi control in a label, a lone surrogate in text, a too-long instruction (built in the test from `CONTENT_LIMITS_V2.instructionLength + 1`, not a literal), `x1` and `x1001` (after #124); the detail equals the reader's |
| AC8 | `verses-he.txt` (RTL), `psalm-23-kjv.txt` (LTR), `psalm-23-mixed.txt` (mixed): every text value equals the input substring code unit for code unit; BOM and CRLF input give the same output as plain LF; he + `dir: ltr` warns, `en` + `ltr` does not |
| Round-trip | `verses-he.txt` reproduces `content/samples/verses-he.json` without its page 4 (the only page using block-level `dir`/`lang`, out of scope by Q7): `toStrictEqual` on the parsed objects |
| AC9/AC11 | CLI: default `.json` next to the input; `--out file`; `--out -` and stdin to stdout; refuses existing output without `--force`, overwrites with it; refuses output equal to input; missing input; missing output directory; unknown option; exit codes 0/1/2; on any error no output file exists |
| CLI limits | input over the cap (cap injectable through `io` for the test) refused before decoding; invalid UTF-8 refused; `INIT_CWD` used for relative paths |
| AC10 | boundaries test (section 6) |
| AC12 | `psalm-136-repeat.txt` converts with `repeat` and passes #124's parser |
| AC16 | existing sample and fingerprint tests unchanged and passing |

Manual check (README example): run `author` on the README example and
open the result with `?book=` after copying it per "Adding a bundled book".

## 9. Risks and edge cases

- **#124 shape drift**: covered in section 2; chunk 4 is isolated.
- **First-error-only from the reader**: content-rule problems (limits,
  undeclared flags) are reported one at a time, since `parseContentText`
  stops at the first. Syntax errors are all listed. Documented in the README.
- **Header/body ambiguity**: the first blank line ends the header; a verse
  like `title: ...` in the body is just a verse.
- **Marker collisions in text**: a verse starting with a marker character
  needs `\` (section 4); `x7` only counts as a modifier when followed by a
  space and more text.
- **Windows**: CRLF input, `INIT_CWD`, and rename-over-existing with
  `--force` (Node's `renameSync` replaces on Windows).
- **Huge input**: capped at 1 MiB; parsing is linear; the error list is
  capped at 100.

## 10. Security

Security-sensitive: no

Reasoning: none of the listed triggers apply. It is a local developer CLI,
not part of the built app or image, with no endpoint, message handler, auth,
schema change, secret, crypto, PII or dependency. Its input is the author's
own file; its output is validated by the reader's existing parser and is
validated again by the library build before any book ships. Hardening is
built in anyway: input size cap before decoding, strict UTF-8, linear
parsing with anchored bounded regexes and `Map` lookups, output only after
full validation, no clobbering without `--force`, exclusive temp files, no
network or child processes (enforced by a test), text only ever written as
JSON string values.

## 11. Implementer model

Implementer model: opus
Reason: a new parser with many error paths, a source map onto the reader's
error labels, a new build target, and a dependency on #124's unmerged
schema field; more than 3 files and no existing pattern for the grammar.

## 12. Docs impact

Docs impact: `apps/reader/README.md` (new `## Authoring aid` section: format
reference, example input and output from Psalms, how to run, error and
warning examples, limitations; linked from "Adding a bundled book"),
`apps/reader/CHANGELOG.md` (Unreleased entry). No ADR, no
`docs/conventions.md` change.

## 13. Implementation chunks

0. (before chunk 1) merge `origin/feat/124-repeat-counter` and, if newer,
   `origin/feat/123-verse-display` into this branch (merge commits only).
1. `build(reader): add the tools build target for the authoring aid`
   (`tsconfig.tools.json`, `author` and `typecheck` scripts, `tsconfig.json`
   include, ignores, boundaries test, a stub `cli.ts` printing usage)
2. `feat(reader): parse the verse text format` (`syntax.ts` + `author-syntax.node.test.ts`)
3. `feat(reader): convert verse text to a validated schema v2 book`
   (`convert.ts`, fixtures, round-trip, determinism, error mapping)
4. `feat(reader): add the repeat marker to the verse text format`
   (needs #124's `repeat`; `psalm-136-repeat.txt`, tests)
5. `feat(reader): add the author command line` (`cli.ts` + `author-cli.node.test.ts`)
6. `docs(reader): document the authoring aid` (README, readme test heading, CHANGELOG)
