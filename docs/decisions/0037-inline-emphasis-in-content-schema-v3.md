# 0037. Inline emphasis (bold, italic) in content schema v3

- Status: Accepted (Gate 2, 2026-12-09: user chose the recommended options
  A1, B1, C1, D1, E1, F1)
- Date: 2026-12-08
- Issue: #186

## Context

Book content strings are plain text (ADR 0004, 0028). #186 lets authors mark
words bold or italic without allowing raw HTML; the Trusted Types CSP of #21
(`require-trusted-types-for 'script'`, `trusted-types 'none'`) stays as it
is.

Fixed by the user (Gate 1 and design, 2026-12-08):

- Syntax inside content strings: `**bold**`, `*italic*`, combinable
  (`***both***`, nested), `\*` for a literal asterisk. The #184 note marker
  `[^note-id]` is recognised by the **same** inline parser; #186 exposes it
  as a token and #184 renders it.
- The syntax applies to verse `text`, both halves of verse `parts`,
  paragraph `text` and (#184) note text; **not** to headings, instructions,
  verse labels, titles, flag labels or other metadata.
- Content schema **v3** only. ADR 0036 (#183) introduces v3 (= v2 +
  `layout`) and keeps it open until the first reader release after #184
  (ADR 0036 D1). This ADR adds **no field** to v3: it gives the rich-text
  fields above a meaning. v1 and v2 books render, validate and fingerprint
  exactly as before; their asterisks stay literal. Readers up to v2 refuse
  v3 files with the existing `schema-version-unsupported` error.
- Output is built with React elements and text children only: no HTML
  string, no `innerHTML`, no `dangerouslySetInnerHTML`.
- Length limits (ADR 0004, 0028) and the fingerprint use the **raw** string
  including the markers.
- The first-word highlight (#123) is computed on the plain text (markers
  removed) and wins over emphasis on that word.
- Malformed input never throws at render time; it renders literally.
- Styles: bold = weight 700 in every script. "Italic" never slants:
  Arabic (cursive) = muted colour only; every other script = upright, muted
  colour and `--emphasis-tracking` (0.05em), also under `READER_FONTS=system`.
- The authoring aid (#125) passes the syntax through and validates it.

Open for this ADR: the exact grammar (A), what a v3 loader does with
malformed markers (B), the plain-text fields (C), the note-ID shape the
shared parser accepts (D), how the authoring aid writes a v3 book (E), and
which font synthesis is switched off (F).

## Options

### A. Grammar

1. **A small, deterministic grammar (recommended).** Exactly the rules in
   "Decision" below: `*` runs of length 1, 2 or 3; a run opens when the
   next character is not whitespace and closes when the previous one is
   not; bold cannot open inside bold, italic not inside italic (depth at
   most 2); runs of 4 or more asterisks and unmatched runs are literal;
   escapes `\*`, `\\`, `\[`. One linear pass, no regular expression over the
   text, a tree at most three levels deep (strong, em, leaf). Every case
   has one answer an author can predict, and every malformed case has a
   precise position for an error message.
2. A CommonMark emphasis subset (delimiter-run algorithm with punctuation
   flanking, the "rule of 3", unbounded nesting). Familiar to markdown
   users, but its edge cases (`*a **b* c**`, punctuation next to Hebrew
   punctuation such as geresh/gershayim) are hard to explain in an error
   message, nesting depth is bounded only by the text, and a correct
   linear implementation is several times the size. Authors write short
   emphasis in verses, not markdown documents.

### B. Malformed markers in a v3 file (design D2)

"Malformed" = an opener never closed, a `\` at the end of the string, or a
run of 4 or more asterisks.

1. **Refuse the book (recommended).** The v3 validator parses every
   rich-text string and reports the first problem as `invalid-content`
   (`code: invalid-text`, the existing error screen with page and block).
   Same answer as the authoring aid; matches the strict-validation line of
   ADR 0004 C1 / 0028 (an author learns about a mistake when they open the
   file, not by spotting stray asterisks on a projected screen); every group
   member gets the same result. A literal asterisk costs one `\`. The
   renderer still renders anything it is handed literally (defence in
   depth), so the "never throws" rule holds either way.
2. Accept the book and render the broken marker literally. No book is ever
   refused for a typo, but the mistake is silent for JSON authors and
   `?src` books, and the meaning of `*` in a v3 file then depends on
   whether its partner exists somewhere later in the string.

### C. Plain-text fields in v3 (design D3)

Headings, instructions, verse labels, the title and flag labels.

1. **Plain text: asterisks shown as written, not validated (recommended).**
   They keep their v2 meaning, so `*` stays usable there (a footnote star in
   a heading, a label like `*1`). The authoring aid warns when such a field
   contains a marker that would be emphasis in a rich-text field.
2. Refuse `*` in those fields. Catches an author who expected emphasis in a
   heading, but forbids a literal asterisk in a title or label and needs an
   escape rule in fields that have no syntax.

### D. Note ID shape in `[^id]` (shared with #184, ADR 0038)

1. **The flag-ID shape (recommended):** 1-32 characters of `a-z`, `0-9`
   and `-`, starting and ending with a letter or digit (`FLAG_ID_PATTERN`,
   ADR 0028), length checked before the pattern. Anything else after `[^`
   (uppercase, spaces, a missing `]`, 33+ characters) is literal text.
   ASCII lowercase only, so an ID cannot hide bidi controls or look-alikes,
   and authors already know the shape from flags.
2. Any characters except `]`, whitespace and controls, 1-32 code points.
   Lets authors use Hebrew IDs, but IDs are never shown to readers, and
   free-form IDs bring look-alike and bidi problems into a cross-reference.

### E. How the authoring aid writes a v3 book

The aid (#125) writes v2 today; #183 keeps it that way.

1. **A header line `schema: 3` (recommended).** Without it the output is v2
   and byte-for-byte what it is today (asterisks literal; a warning points
   at `schema: 3` when a verse contains what would be emphasis). With it the
   output is `schemaVersion: 3` and every verse text and half is checked
   with the inline grammar, each problem reported with its line and column.
   Explicit, predictable, and the same switch #184 (notes) and a later
   `layout` directive need.
2. Detect it: write v3 when some verse parses to emphasis. No new header,
   but a book with one typo (`**word` never closed) silently becomes v2
   with literal asterisks, and adding one emphasis anywhere changes every
   other asterisk's meaning.
3. Always write v3. Simplest, but every re-converted book changes version
   and fingerprint, older readers (1.0.x) can no longer open the output, and
   existing literal asterisks turn into errors.

### F. Which font synthesis is switched off

Design 4.2: no slant ever. Design 4.1: Arabic bold uses the fallback font's
bold.

1. **`font-style: normal` plus `font-synthesis: weight` on emphasis elements
   (recommended).** `font-style: normal` alone already means no slant (real
   or faked); `font-synthesis: weight` additionally turns off style and
   small-caps synthesis but still lets the browser embolden a font that has
   no bold face, so Arabic bold stays visible on systems whose Arabic font
   ships one weight.
2. `font-synthesis: none`. Literally what the design note says, but on such
   a system Arabic `**bold**` would render at 400: no visible bold.

## Decision

Accepted at Gate 2 (user, 2026-12-09): **A1, B1, C1, D1, E1, F1**. ADR 0036
D1 (no reader release before the top of the stack, #190) holds for this
ADR too: v3 stays open.

### Rich-text fields (v3)

| Field                                                                    | Syntax                                                        |
| ------------------------------------------------------------------------ | ------------------------------------------------------------- |
| verse `text`                                                             | inline emphasis + note marker                                 |
| verse `parts[0]`, `parts[1]`                                             | same, each half parsed on its own (no run crosses the halves) |
| paragraph `text` (`type` absent or `"paragraph"`)                        | same                                                          |
| note text (#184, ADR 0038)                                               | same                                                          |
| heading `text`, instruction `text`, verse `label`, `title`, flag `label` | plain text (C1)                                               |

No v3 field is added, removed or retyped by this ADR. Limits are unchanged
and count the raw string (markers and backslashes included). The
fingerprint algorithm is unchanged and hashes the raw string.

### Grammar (A1)

Input: one string. Output: a list of nodes

```ts
type InlineNode =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; children: InlineNode[] } // never contains 'strong'
  | { kind: 'em'; children: InlineNode[] } // never contains 'em'
  | { kind: 'note'; id: string; source: string }; // `[^id]`, rendered by #184
```

and a list of issues `{ code: 'unclosed-bold' | 'unclosed-italic' |
'dangling-escape' | 'long-run', offset }` (UTF-16 offset of the marker;
messages show it as a 1-based code-point position). Rules, applied left to
right in one pass:

1. **Escape.** `\` followed by `*`, `\` or `[` produces that character as
   text and makes it ordinary (it never opens, closes or starts a note).
   `\` followed by any other character is a literal `\` (the next character
   is read normally). `\` as the last character is a literal `\` and the
   issue `dangling-escape`.
2. **Note marker.** `[^` + an ID (D1) + `]` is a `note` node; its `source`
   is the exact text. Anything else starting with `[` is text.
3. **Runs.** A run is a maximal sequence of unescaped `*`. It _can open_
   when a character follows it and that character is not whitespace
   (`\s`, which includes line breaks); it _can close_ when a character
   precedes it and that one is not whitespace. An escaped asterisk counts as
   a non-whitespace neighbour.
   - Length 1 means italic, 2 bold, 3 both. Length 4 or more is literal text
     and the issue `long-run`.
   - If it can close and a wanted kind is open, it closes: an open kind that
     is not wanted and sits inside the closed one is dropped (its opener
     becomes literal text, its contents stay). A run of 3 that closes only
     one open kind leaves its other asterisks as literal text.
   - Otherwise, if it can open and none of its kinds is already open, it
     opens them. A run of 3 opens both; their order is decided by the first
     closer: `***a** b*` gives em(strong(a), " b"), `***a* b**` gives
     strong(em(a), " b"), `***a***` gives strong(em(a)).
   - Otherwise it is literal text.
4. **End of string.** Every opener still open becomes literal text (its
   contents stay) and adds `unclosed-bold` or `unclosed-italic` at its
   offset.

Consequences of the rules: `****`, `** **` and `* *` are literal; `2 * 3`
is literal; intraword emphasis works (`ab*cd*ef`); `**a **b** c**` is
strong("a **b"), " c**" (bold never nests in bold); a run never crosses a
`parts` boundary. Work and memory are linear in the string length; the
open-kind stack holds at most two entries.

Plain text (for the first word and copy) = the `text` leaves in order; a
`note` node adds nothing (#184 renders it as a reference, not as words).
A tree can be split at a plain-text offset, keeping its structure on both
sides.

### Validation (B1, C1)

`checkV3Rules` (ADR 0036) gets one more hook: for each rich-text string of
the document, in document order, parse it and refuse the book on the first
issue: `invalid-content`, `code: 'invalid-text'`, path to the block, detail
`text: "**" at character 12 is never closed` (field `part 1`/`part 2` for
halves). Notes are not cross-checked in #186 (no `notes` field exists yet);
ADR 0038 adds "every `[^id]` names a note of its page". v1/v2 strings are
never parsed.

### Rendering

- `strong` node -> `<strong>`, `em` node -> `<em>`, both with fixed module
  classes; `text` -> a React text child; `note` -> its `source` as text
  until #184 replaces it. No other element, no attribute from file text.
- Styles (design 4.1-4.2): `<strong>` `font-weight: var(--weight-strong)`.
  `<em>` `font-style: normal`, `color: var(--color-text-muted)`,
  `letter-spacing: var(--emphasis-tracking)`; for an `em` whose first strong
  character is in a cursive joining script (Arabic blocks U+0600-06FF,
  U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF; also Syriac
  U+0700-074F, NKo U+07C0-07FF, Mandaic U+0840-085F, Adlam U+1E900-1E95F),
  or with no strong character in an `ar` block, `letter-spacing: normal`.
  Both elements: `font-synthesis: weight` (F1). The same in every
  `READER_FONTS` mode.
- First word: the first word of the plain text is wrapped in the existing
  first-word span; inside it emphasis keeps its element (semantics) but
  takes the first-word colour and no tracking.

### Authoring aid (E1)

Header `schema: 2 | 3` (default 2). With 3: `"schemaVersion": 3`, verse
texts and halves checked with the grammar, one error per issue with the
design microcopy, position = 1-based column in the input line; headings,
instructions and labels get a warning when they contain emphasis markers.
The line-start escape `\` of the aid is consumed as today, so a verse that
starts with a literal asterisk is written `\\*`. With 2: output unchanged.

## Consequences

- v3 books (#183 `layout` included) must write `\*` for a literal asterisk
  in rich-text fields; v3 is not released yet (ADR 0036 D1), so no existing
  v3 book changes meaning.
- A v3 string that is not well formed refuses the whole book with a
  precise path, like every other v3 rule.
- The renderer gets one shared inline component; headings and labels keep
  `PlainText`/React text and stay plain.
- #184 (ADR 0038) reuses the parser and the note-ID shape as is; it adds
  only the `notes` field, the cross-reference rule and the `note` rendering.
- No protocol, server, CSP or dependency change. #186 sends no
  `position.update`, so #185's `keepFinished` rule (ADR 0039) is unaffected.
- The authoring aid gains a `schema` header; books converted without it
  are byte-identical to today's output.
- `docs/conventions.md` gains an "Inline emphasis (#186)" row.
