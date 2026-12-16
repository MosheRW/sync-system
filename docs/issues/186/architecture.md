# Architecture: #186 feat(reader): bold and italic inline emphasis in book content

Inputs: [`spec.md`](spec.md) (Gate 1, 2026-12-08), [`design.md`](design.md)
(D1-D4, user decisions 2026-12-08), [`STATE.md`](STATE.md),
`docs/conventions.md`, ADRs 0002, 0004, 0028, 0034, 0036 (#183, Proposed),
and the #183 plan [`../183/architecture.md`](../183/architecture.md).

Stack: **#183 (PR #189, bottom) -> #186 (this) -> #184**; merge bottom-up.
This branch has `feat/183-reader-hanukca-display` merged in (merge commit,
no rebase).

## 1. Repo layout

- Layout: **monorepo** (pnpm workspace `apps/*`, `packages/*`;
  `git submodule status` empty; no turbo/nx). One issue, one branch, one PR.
- Touched: `apps/reader` only (`src/content`, `src/components`,
  `src/direction`, `src/styles`, `tools/author`, `content/samples`, tests,
  e2e, README/CHANGELOG) plus `docs/`. Checks: `pnpm lint`,
  `pnpm typecheck`, `pnpm test`, `pnpm build`, then
  `pnpm --filter @mosherw/sync-system-reader test:e2e`.
- Not touched: `packages/*`, `apps/sync-server`, `server/headers.ts` (CSP
  byte-identical), Dockerfiles, compose. No linked issues in other repos.
- **Code dependency on #183:** chunk 3 onward extends `src/content/schema-v3.ts`
  and `checkV3Rules` from #183's chunk 2 (ADR 0036, #183 architecture 5.2).
  Implementation of #186 starts after #183's implementation is on
  `feat/183-reader-hanukca-display` and merged into this branch (merge, not
  rebase). Chunk 2 (pure parser) does not depend on it.

## 2. Decisions

| ADR | Topic | Recommendation |
|---|---|---|
| [0037](../../decisions/0037-inline-emphasis-in-content-schema-v3.md) (Proposed) | Grammar, malformed markers in v3, plain-text fields, note-ID shape, authoring-aid opt-in, font synthesis | **A1** small deterministic grammar (runs 1-3, whitespace flanking, no same-kind nesting, escapes `\*` `\\` `\[`); **B1** a v3 book with a malformed marker is refused (`invalid-content`/`invalid-text`), renderer still literal; **C1** headings/instructions/labels/titles stay plain, `*` literal; **D1** `[^id]` uses the flag-ID shape; **E1** aid header `schema: 3`; **F1** `font-style: normal` + `font-synthesis: weight` |

Design decisions resolved here: **D1** v3 is introduced by #183 (ADR 0036
A1); #186 adds no field to it, only meaning for rich-text strings. **D2** =
ADR 0037 B. **D3** = ADR 0037 C. **D4** script detection extends
`direction/first-strong.ts` (section 4.3).

v3 life cycle: ADR 0036 D1 (no reader release between the #183 and #184
merges) is a precondition of this plan too: #186 changes what v3 strings
mean.

## 3. Approach

1. **One pure inline parser** `src/content/inline.ts` (also compiled for
   the server, like the rest of `src/content`): a single linear scan over
   char codes, no regular expression over the text (only the bounded
   note-ID pattern after a length check), returns a tree at most three levels
   deep plus a list of issues. Shared by the v3 validator, the renderer and
   the authoring aid; #184 imports it for note text.
2. **Validation**: a v3 rule hook in `checkV3Rules` parses each rich-text
   string and refuses the book on the first issue (B1).
3. **Rendering**: a new `InlineText` component turns nodes into React text
   children and `<strong>`/`<em>` elements with constant classes. Used by
   `VerseBlock` (text and each half) and `ContentBlock` (paragraph) **only
   for v3 documents**; v1/v2 keep today's code path byte for byte.
4. **First word** is split on the tree at the plain-text offset of the first
   whitespace; the first-word span wraps the left part (structure kept).
5. **Styles** in a new `Inline.module.css` from tokens; one new token
   `--emphasis-tracking`.
6. **Authoring aid**: `schema: 3` header; inline issues reported per line
   and column with the design microcopy; plain fields warn.

Rejected (briefly): a regex-based tokenizer (backtracking risk on 20 000
character strings, harder to give positions); building HTML and sanitising
it (needs `innerHTML` and a Trusted Types policy, against #21); CommonMark
emphasis (ADR 0037 A2); per-book opt-in field for emphasis in v3 (the user
fixed "v3 = syntax on"; one more field for no gain); parsing in the loader
and storing the tree in the document (the document must stay the file's own
data for the fingerprint, ADR 0004 C3).

## 4. Rendering details

### 4.1 Parser API (`src/content/inline.ts`)

```ts
export type InlineNode =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; children: InlineNode[] }   // never contains 'strong'
  | { kind: 'em'; children: InlineNode[] }       // never contains 'em'
  | { kind: 'note'; id: string; source: string };

export type InlineIssueCode = 'unclosed-bold' | 'unclosed-italic' | 'dangling-escape' | 'long-run';
export interface InlineIssue { code: InlineIssueCode; offset: number } // UTF-16 offset of the marker

export interface InlineParse { nodes: InlineNode[]; issues: InlineIssue[] }

export function parseInline(text: string): InlineParse;           // never throws, O(n)
export function plainTextOf(nodes: readonly InlineNode[]): string; // text leaves only
export function splitAtPlainOffset(nodes: readonly InlineNode[], at: number):
  [InlineNode[], InlineNode[]];                                    // structure kept on both sides
export function firstWordSplit(nodes: readonly InlineNode[]): [InlineNode[], InlineNode[]];
export function codePointPosition(text: string, offset: number): number; // 1-based, for messages
export function inlineIssueMessage(code: InlineIssueCode, position: number): string;
export const NOTE_ID_PATTERN: RegExp;   // = FLAG_ID_PATTERN (ADR 0037 D1)
export const NOTE_ID_MAX_LENGTH = 32;
```

`InlineNode` objects are built with fixed keys only; no property name comes
from the text.

### 4.2 Grammar (ADR 0037 A1, normative)

Left to right, one pass; `ws(c)` = `/\s/u` on one character (line breaks
included).

1. **Escape**: `\*`, `\\`, `\[` -> that character as ordinary text. `\` +
   other character -> literal `\`, continue at the next character. `\` at
   the end -> literal `\` + `dangling-escape`.
2. **Note**: `[^` then up to 33 characters until `]`; when the ID length is
   1-32 and matches `NOTE_ID_PATTERN` -> `note { id, source: "[^id]" }`;
   otherwise `[` is text and scanning continues after it.
3. **Run** = maximal sequence of unescaped `*`, length `L`.
   `canOpen` = next char exists and `!ws(next)`; `canClose` = previous char
   exists and `!ws(prev)` (an escaped `*` is a non-ws neighbour).
   - `L >= 4`: literal + `long-run`.
   - wanted = `L==1 ? {em} : L==2 ? {strong} : {strong, em}`.
   - `canClose` and a wanted kind open -> close it (for `L==3` every open
     wanted kind, innermost first). Open kinds above it on the stack are
     dropped (opener text becomes literal, children stay). Unused asterisks
     of the run are literal.
   - else `canOpen` and no wanted kind open -> push an opener. `L==3`
     pushes one "both" opener whose inner/outer order is fixed by the
     first closer (`**` first -> strong inside em; `*` first -> em inside
     strong; `***` -> strong(em(...))).
   - else literal.
4. **End**: every remaining opener -> literal text, children stay;
   `unclosed-bold` / `unclosed-italic` (a "both" opener reports
   `unclosed-bold`) at the opener's offset.

The stack holds at most two openers, so each run is O(1) and the parse is
O(n) in time and memory. Adjacent text leaves are merged.

Examples the unit tests pin (input -> tree):

| Input | Result |
|---|---|
| `**a**` | strong(a) |
| `*a*` | em(a) |
| `***a***` | strong(em(a)) |
| `**a *b* c**` | strong(a , em(b), c) |
| `***a** b*` | em(strong(a), " b") |
| `***a* b**` | strong(em(a), " b") |
| `\*a\*` | text `*a*` |
| `\\*a*` | text `\`, em(a) |
| `a\b` | text `a\b` (no issue) |
| `a\` | text `a\` + dangling-escape @1 |
| `**a` | text `**a` + unclosed-bold @0 |
| `*a` / `a*` / `2 * 3` / `* *` / `** **` | literal; `*a` -> unclosed-italic @0 |
| `****` / `a****b` | literal + long-run |
| `**a **b** c**` | strong("a **b"), " c**" |
| `ab*cd*ef` | ab, em(cd), ef |
| `**a *b** c*` | strong("a *b"), " c*" (the dropped `*` opener is literal; the last `*` has no opener) |
| `<b>x</b>` / `<script>alert(1)</script>` | text, unchanged |
| `x[^n1]` / `[^N]` / `[^a b]` / `\[^n1]` | text x + note(n1) / text / text / text `[^n1]` |
| `**[^n1] a**` | strong(note(n1), " a") |
| `"a\nb**c\nd**"` | a\nb, strong(c\nd) |

### 4.3 Script of an emphasis run (design 4.2, D4)

`direction/first-strong.ts` gains
`firstStrongScript(text): 'cursive' | 'other' | null`, using the same isolate
skipping as `firstStrongDirection`. `cursive` = first letter in Arabic
(U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF), Syriac
(U+0700-074F), NKo (U+07C0-07FF), Mandaic (U+0840-085F) or Adlam
(U+1E900-1E95F); any other letter -> `other`; no letter -> `null`, which
means `cursive` when the block's effective `lang` primary subtag is `ar`,
else `other`. Range tables are `const` arrays like `RTL_RANGES`. (Design
lists the Arabic blocks "and other cursive RTL"; the four extra joining
scripts make that explicit.)

Computed per `em` node on its whole plain text, before any first-word split,
so both sides of a split keep the same class.

### 4.4 `InlineText` (`src/components/InlineText.tsx`)

```tsx
<InlineText nodes={InlineNode[]} lang={string | undefined} />
```

- `text` -> string child; `strong` -> `<strong className={s.strong}>`;
  `em` -> `<em className={cls(s.em, cursive && s.emCursive)}>`; `note` ->
  `source` as a string child (#184 replaces this branch). Keys are the
  node's index. Recursion depth <= 3 by the grammar.
- No `dangerouslySetInnerHTML`, no `ref` DOM writes, no attribute value
  taken from the text (the existing ESLint and boundaries bans apply).
- `richText(text, lang)` helper in the same file: `normalise` line breaks,
  `parseInline`, return nodes (issues ignored at render: literal output,
  never throws).

### 4.5 Where it is used

| Component | v1/v2 | v3 |
|---|---|---|
| `VerseBlock` `Text` (text, part A) | today's code | `InlineText`, first word via `firstWordSplit` |
| `VerseBlock` part B | today's code | `InlineText` (no first word) |
| `ContentBlock` paragraph | today's code | `InlineText` |
| heading, instruction, label, title, flag labels, banner (#183) | plain | plain (C1) |

The switch is `doc.schemaVersion >= 3` read once in `ContentBlock` and passed
as `rich: boolean` to `VerseBlock`. `splitFirstWord` stays for v1/v2.

First word in v3: `firstWordSplit(nodes)` cuts at the first whitespace of
the plain text; the left side renders inside the existing
`<span className={styles.firstWord}>`, the right side follows. A one-word
text is all first word.

Quote marks (#123 4.4) stay `::before`/`::after` of the outer `.quoted`
span, so they are outside any `<em>`/`<strong>` and keep `font-weight:
normal`, muted, upright (test). #183's spread rules (justify, word spacing,
last-line measurement by `Range` over the target's contents) are unaffected:
`<strong>`/`<em>` are ordinary inline content of the same target.

### 4.6 Styles (`src/components/Inline.module.css`, `tokens.css`)

```css
.strong { font-weight: var(--weight-strong); }
.em {
  font-style: normal;
  color: var(--color-text-muted);
  letter-spacing: var(--emphasis-tracking);
}
.emCursive { letter-spacing: normal; }
.strong, .em { font-synthesis: weight; }   /* ADR 0037 F1 */
```

and in `Verses.module.css` (first word wins, design 4.4):
`.firstWord em, .firstWord strong { color: inherit; letter-spacing: normal; }`
(`font-weight` is already 700 there).

`tokens.css`: `--emphasis-tracking: 0.05em;` in the type section with a
comment (italic style of every non-cursive script, ADR 0037). No colour
token added; contrast pairs are the existing `--color-text-muted` ones
(6.3:1 / 7.8:1 on bg, design 4.3). The same CSS applies in every
`READER_FONTS` mode (no mode-specific rule exists or is added).

### 4.7 Copy and select

Copied text is the rendered text: markers are not in the DOM, `\*` is `*`.
Quote glyphs remain generated content (not copied), unchanged.

## 5. Contracts

### 5.1 Content schema v3 (ADR 0036 + ADR 0037)

- **No structural change**: no field added, removed or retyped; strict
  validation and every v2/v3 limit unchanged. Limits count the raw string
  (markers and backslashes included). Fingerprint algorithm unchanged; it
  hashes the raw strings.
- **New v3 rule** (hook in `checkV3Rules`, after the v2 rules): for each
  page, block in order, each rich-text string (verse `text`, `parts[0]`,
  `parts[1]`, paragraph `text`) -> `parseInline`; on the first issue:

  ```
  { kind: 'invalid-content', path: 'Page 3, block 2', code: 'invalid-text',
    detail: 'text: "**" at character 12 is never closed. Close it with "**", or write \*\* for literal asterisks.' }
  ```

  Field name `text`, `part 1`, `part 2`. Messages (`inlineIssueMessage`,
  shared with the aid; design 6):
  - `unclosed-bold`: `"**" at character {n} is never closed. Close it with "**", or write \*\* for literal asterisks.`
  - `unclosed-italic`: `"*" at character {n} is never closed. Close it with "*", or write \* for a literal asterisk.`
  - `dangling-escape`: `"\" at the end of the text escapes nothing. Remove it, or write \* for a literal asterisk.`
  - `long-run`: `"****" at character {n}: use at most three asterisks, or write \* for each literal one.`
  The detail is built from constant text and a number only (no file text
  quoted). `{n}` = 1-based code-point position in the raw string.
  `V2RuleIssue['code']` (or the v3 issue type from #183) gains
  `'invalid-text'`, an existing `InvalidContentCode`.
- **Not checked in #186**: note IDs against notes (no `notes` field yet;
  ADR 0038 adds it). A `[^id]` in v3 renders as its source text until #184.
- v1/v2 strings are never parsed; a `[1, 2]` reader refuses any v3 file as
  `schema-version-unsupported` (unchanged path).

### 5.2 Extension contract for #184 (ADR 0038)

- Import `parseInline`, `InlineNode`, `NOTE_ID_PATTERN`, `InlineText` as is.
- #184 adds note text to the rich-text field list of the v3 hook, the
  cross-reference rule, and replaces the `note` branch of `InlineText`.
- `plainTextOf`/`firstWordSplit` already treat `note` as zero-width.

### 5.3 Authoring aid (`tools/author`, #125)

- New header key `schema` (`2` or `3`; anything else: error
  `header "schema" must be 2 or 3`; default 2). `HEADER_KEYS` and the
  "use contentId, title, lang, dir, flag or schema" message updated.
  `AuthoredDocument.schemaVersion: 2 | 3`.
- `schema: 2` (or absent): output byte-identical to today. A verse text or
  half whose `parseInline` yields a `strong`/`em` node gets a warning:
  `asterisks are literal in a schema 2 book; add "schema: 3" to the header for bold and italic`.
- `schema: 3`: every verse text and half is parsed; each issue is an error
  `{line, message}` with the design microcopy, `{n}` = 1-based code-point
  column in the input line (the aid tracks where the text starts in the
  trimmed line; a half's offset adds its start). Headings, instructions and
  labels that contain a `strong`/`em` when parsed get the warning
  `{field} is plain text: "*" is shown as written, not as emphasis.`
  (field = `heading`, `instruction`, `label`). Text is never changed: the
  JSON string is the text as written.
- The line-start escape `\` is consumed as today; a verse that starts with a
  literal asterisk is written `\\*` (README example).
- Unknown note IDs: added by #184 (design 6 microcopy reserved).
- The aid's existing pass through `parseContentText` still runs (it
  accepts `[1, 3]`), so a v3 output is validated by the reader's own rules.

### 5.4 Group sync and #185

- **No protocol, API or message change.** Page count and order do not
  depend on emphasis.
- **#186 sends no `position.update`**: no new call to `updatePosition`;
  parsing and rendering are local. #185's rule (ADR 0039, PR #188: an update
  without `keepFinished` clears every member's finished flag) is therefore
  unaffected. A component test asserts the fake sync client records no
  `updatePosition` when a v3 page with emphasis renders.
- Members render the same file (same fingerprint), so they see the same
  emphasis.

## 6. Files

### Create

| Path | What |
|---|---|
| `docs/decisions/0037-inline-emphasis-in-content-schema-v3.md` | ADR (Proposed) |
| `apps/reader/src/content/inline.ts` | parser, plain text, split, messages, note-ID pattern |
| `apps/reader/src/components/InlineText.tsx` | nodes -> React elements; `richText` helper |
| `apps/reader/src/components/Inline.module.css` | `.strong`, `.em`, `.emCursive` |
| `apps/reader/content/samples/emphasis-mixed.json` | v3 sample, **invented** Hebrew, English and Arabic text (verses, a `parts` verse, paragraphs, first word on, quotes on, one `\*`, one HTML-like string, one `[^n1]`) |
| `apps/reader/test/inline-parse.test.ts` | grammar table (4.2), issues and offsets, plain text, split, fuzz + linear-time tests |
| `apps/reader/test/inline-text.test.tsx` | component output, classes, script class, first word, XSS strings literal |
| `apps/reader/test/content-schema-v3-inline.test.ts` | v3 hook: each issue refuses with path/code/detail; plain fields literal; v1/v2 unparsed; limits on raw length; `[1, 2]` refuses |
| `apps/reader/test/fixtures/fingerprint-vector-v3-inline.json` | v3 vector with markers, escapes and a note marker |
| `apps/reader/test/fixtures/author/emphasis-mixed.txt` | aid input with `schema: 3`, invented text |
| `apps/reader/e2e/emphasis.spec.ts` | browser test (section 9) |

### Modify

| Path | What |
|---|---|
| `apps/reader/src/content/schema-v3.ts` (from #183) | inline-syntax hook in `checkV3Rules`; `'invalid-text'` in the issue code union |
| `apps/reader/src/content/schema-v2.ts` | only if the issue code union lives here: add `'invalid-text'` (v2 never emits it) |
| `apps/reader/src/direction/first-strong.ts` | `firstStrongScript` + cursive ranges |
| `apps/reader/src/components/ContentBlock.tsx` | `rich` switch; paragraph via `InlineText` in v3 |
| `apps/reader/src/components/VerseBlock.tsx` | `rich` prop; `Text` and part B via `InlineText` in v3; first word on the tree |
| `apps/reader/src/components/Verses.module.css` | first-word override for `em`/`strong` |
| `apps/reader/src/styles/tokens.css` | `--emphasis-tracking: 0.05em` + comment |
| `apps/reader/tools/author/syntax.ts` | `schema` header, inline checks with columns, warnings, `schemaVersion: 2 \| 3` |
| `apps/reader/tools/author/convert.ts`, `cli.ts` | comments/usage text: v2 or v3 output |
| `apps/reader/test/direction.test.ts` | `firstStrongScript` cases |
| `apps/reader/test/verse-block.test.tsx`, `content-block.test.tsx` | v2 output unchanged with asterisks; v3 paths |
| `apps/reader/test/author-syntax.node.test.ts`, `author-convert.node.test.ts`, `author-cli.node.test.ts` | schema header, each error, column, warnings, pass-through, v2 byte-identical |
| `apps/reader/test/fingerprint.node.test.ts`, `samples-fingerprint.node.test.ts`, `library-plugin.node.test.ts` (sample counts, if counted) | new vector; new sample |
| `apps/reader/e2e/trusted-types.spec.ts` | `samples/emphasis-mixed` added to `BOOKS` |
| `apps/reader/test/readme.node.test.ts` | README mentions the emphasis section and `schema: 3` |
| `apps/reader/README.md`, `apps/reader/CHANGELOG.md`, `docs/conventions.md` | docs (section 8) |
| `docs/issues/186/STATE.md` | phase, PR |

## 7. Data model, Docker, compose

- No database. Content schema meaning change in v3 only (section 5); v1/v2
  files and fingerprints unchanged.
- `Docker impact: none` (the new sample is part of `dist/` as today).

## 8. Docs impact

- `apps/reader/README.md`, in the "Content schema version 3" section that
  #183 adds: subsection **Inline emphasis** (fields, syntax table, the
  grammar rules of ADR 0037 in author terms, escapes, malformed = refused
  with the error text, plain fields, limits and fingerprint count the raw
  string, `[^id]` reserved for notes, how it looks per script, example with
  invented text). **Authoring aid**: `schema` header, the new errors and
  warnings, `\\*` at the line start. **Trusted Types**: emphasis is built
  from elements, no policy needed.
- `apps/reader/CHANGELOG.md` "Unreleased": bold and italic in v3 books; aid
  `schema: 3`.
- `docs/conventions.md` (ADR chunk): row "Inline emphasis (#186)" ->
  ADR 0037; next free ADR number 0040 (0038 reserved for #184, 0039 is #185).
- `tokens.css` comment for `--emphasis-tracking`. Design note:
  `docs/issues/186/design.md` (exists). No `docs/protocol.md` change.

## 9. Test plan (mapped to acceptance criteria)

All fixtures and samples use **invented** text (neutral sentences about
weather, trees, a walk; Hebrew, English, Arabic), never liturgical,
Hanukkah or Sefaria text.

| AC | Unit / component | Browser (`e2e/emphasis.spec.ts`, `samples/emphasis-mixed`) |
|---|---|---|
| bold, italic, both, nested, `\*` | `inline-parse.test.ts` table (4.2); `inline-text.test.tsx`: `<strong>`, `<em>`, nesting order, `\*` -> `*` | the sample's verses show `strong`/`em` elements with the expected text |
| DOM only, HTML literal, no CSP violation | `inline-text.test.tsx`: `<script>alert(1)</script>`, `<img src=x onerror=...>`, `**<b>x</b>**` render as text (`textContent` equals the input minus markers, no `script`/`img`/`b` element in the container); boundaries test already bans `innerHTML`/`dangerouslySetInnerHTML` | a block with `<img src=x onerror="window.__xss=1">` and `<script>` text: shown literally, `window.__xss` undefined, no `img` in the article, zero CSP/Trusted Types violations (shared `guard` fixture); sample added to `trusted-types.spec.ts` `BOOKS` |
| `[^id]` token | parse table: valid/invalid IDs, escape, inside strong, 32/33 chars, length checked before the pattern; renders as source text | marker visible as text |
| malformed never throws | parse: issues + literal output; component: unclosed/lone/long-run/dangling render literal without throwing; **fuzz**: 5 000 random strings over `*\[^]a ` and Hebrew/Arabic letters, length 0-64, never throw, `plainTextOf` length <= input length, depth <= 3; **linear**: 20 000-char adversarial inputs (`*a` x10 000, `**a *b` repeated, `\\\\...`, `[^` x10 000) parse in < 50 ms each | - |
| script styles (Hebrew/Latin muted + tracking, Arabic colour only, bold 700, no slant) | `direction.test.ts` `firstStrongScript`; `inline-text.test.tsx` class per run (Hebrew, Latin, Arabic, Latin inside Arabic, digits in `ar` block) | computed styles: `strong` `font-weight` 700; Hebrew and English `em` `font-style: normal`, `color` = computed `--color-text-muted`, `letter-spacing` = 0.05 x font size (±0.5px); Arabic `em` `letter-spacing` normal/0, colour muted; `font-synthesis-style` `none` on both; repeated on a `READER_FONTS=system` server (`servers.ts` `extraEnv`) |
| v3 only; v1/v2 unchanged | `content-schema-v3-inline.test.ts`; `verse-block.test.tsx`/`content-block.test.tsx`: a v2 verse and paragraph with `**a**` render the exact text, no `strong`/`em`; existing v1/v2 fingerprint vectors and samples unchanged | existing `verses.spec.ts` and samples green |
| older reader refuses v3 | `parseContentText(v3WithEmphasis, { min: 1, max: 2 })` -> `schema-version-unsupported` | - |
| limits on the raw string | a verse text of exactly 20 000 chars incl. markers passes, 20 001 refused; a 32-char label with `*` passes (plain) | - |
| fingerprint on the raw string | new v3 vector; `**a**` vs `a` give different fingerprints; same file twice -> same | - |
| verse, prose, parts, first word, quotes, RTL | component: emphasis in text, paragraph, each half (a run cannot cross halves; unclosed in part A literal only there); first word `**ab** cd` -> first-word span contains `strong(ab)`; `a**b c**` -> first word `a`+`strong(b)`, rest `strong( c)`; quotes span wraps emphasis; `dir`/`lang` unchanged; `.firstWord em` override present | Hebrew page (rtl), English page (ltr), Arabic page: `p[dir]` unchanged, first-word span computed colour = accent even with `em` inside, quote pseudo-elements `font-weight` 400 when text starts with `**`; copy: `textContent` of the verse has no `*` markers |
| authoring aid | `author-syntax`: `schema` header values; each error message with line and column (unclosed `**`, unclosed `*`, dangling `\`, `****`), halves offset; warnings for heading/instruction/label and for schema-2 emphasis; `\\*` at line start; `author-convert`: v3 JSON passes the reader, strings byte-identical to the input text; every existing fixture converts byte-identically without `schema`; `author-cli`: exit code non-zero, file not written on errors | - |
| sync, page count/order | component test: fake sync client records no `updatePosition` while a v3 page with emphasis renders | existing group specs green |
| docs | `readme.node.test.ts` | - |

## 10. Risks and edge cases

- **Stack order**: #186 code needs #183's `schema-v3.ts`; if #183's plan
  changes the hook API, chunk 3 adapts to it (deviation noted in STATE).
- **v3 meaning change before release**: a v3 book written against #183 with
  a literal `*` is refused after #186. v3 is unreleased (ADR 0036 D1);
  #183's sample uses no asterisks (the engineer checks
  `samples/layout-mixed.json`).
- **Hebrew punctuation**: geresh/gershayim (`׳`, `״`) and maqaf are not
  whitespace, so `*ת״א*` works; `*` next to a space never opens/closes
  (documented).
- **Tracking and justify** (#183): letter-spacing widens emphasised letters
  only; justification still uses word gaps; the last-line measurement reads
  rects after styles apply, so it includes tracking.
- **Arabic fallback bold**: kept by `font-synthesis: weight` (F1).
- **Bidi**: `<strong>`/`<em>` are not isolates (design 7); a run with
  opposite-direction text follows normal bidi inside the sentence, as text
  without emphasis does.
- **Large pages**: parsing is O(n) per string and runs at render per
  visible block; 1 000 blocks x 20 000 chars is bounded by the existing
  limits; `useMemo` on `(text)` in `InlineText` callers keeps re-renders
  cheap.
- **Selection across emphasis** copies plain text in every browser; no
  `user-select` change.

## 11. Security-sensitive areas

Security-sensitive: yes

- **Untrusted input parsed and rendered**: content strings of bundled,
  host-mounted and `?src`-fetched v3 books (`src/content/inline.ts`,
  `schema-v3.ts` hook, `InlineText.tsx`, `VerseBlock.tsx`,
  `ContentBlock.tsx`). Controls: linear char-code scanner, no backtracking
  regex over the text, note-ID length checked before the anchored bounded
  pattern; tree depth <= 3; output only React text children and constant
  `strong`/`em` elements with constant classes; no attribute or URL from
  text; no `innerHTML`/`dangerouslySetInnerHTML` (existing ESLint +
  boundaries bans; React DOM innerHTML site count in `build-output` test
  unchanged at 3).
- **CSP / Trusted Types (#21)**: no CSP change, no policy; e2e asserts zero
  violations on the new sample.
- **Validator errors**: detail built from constant text and a number, no
  file text quoted.
- **Authoring aid**: parses local files; messages quote no text beyond the
  existing truncation rules.
- No new dependencies, no protocol, server, storage or secret changes.

## 12. Implementer model

Implementer model: opus
Reason: security-sensitive parser over untrusted content with exact
grammar semantics, an open ADR, a v3 extension that depends on #183's code,
and ~15 files including the authoring aid.

## 13. Implementation chunks

1. `docs(adr): accept 0037 inline emphasis in content schema v3`
   (ADR status Accepted with the Gate 2 choices; `docs/conventions.md` row,
   next free ADR 0040)
2. `feat(reader): add the inline emphasis parser`
   (`src/content/inline.ts`, `test/inline-parse.test.ts` incl. fuzz and
   linear-time tests)
3. `feat(reader): validate inline emphasis in schema v3 books`
   (`schema-v3.ts` hook, issue code, `content-schema-v3-inline.test.ts`,
   `fingerprint-vector-v3-inline.json`, `fingerprint.node.test.ts`,
   `[1, 2]` refusal test) - needs #183's schema v3 merged in
4. `feat(reader): render bold and italic in verses and paragraphs`
   (`firstStrongScript`, `InlineText.tsx`, `Inline.module.css`, tokens,
   `VerseBlock`, `ContentBlock`, `Verses.module.css`, component tests incl.
   XSS strings, v2 unchanged, no `updatePosition`)
5. `feat(reader): pass inline emphasis through the authoring aid`
   (`tools/author/*`, fixture, author tests)
6. `test(reader): cover inline emphasis in the browser`
   (`samples/emphasis-mixed.json`, `e2e/emphasis.spec.ts`, trusted-types
   `BOOKS`, sample counts/fingerprints)
7. `docs(reader): document inline emphasis in schema v3`
   (README, CHANGELOG, tokens comment, readme test)
