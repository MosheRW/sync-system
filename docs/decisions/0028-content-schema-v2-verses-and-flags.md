# 0028. Content schema v2: verses, instructions, display options and flags

- Status: Accepted
- Date: 2026-11-30
- Issue: #123

## Context

#123 adds verse display to the reading app: verse labels, first-word
emphasis, quote marks, two-part lines, justified text, instruction lines and
blocks shown only when a hand-toggled flag is on. ADR 0004 (accepted) makes
the schema version the only extension mechanism (C1: strict, any new field
means a new version) and versions the fingerprint algorithm with the schema.

Fixed by Gate 1 (spec.md): v1 files load, render and fingerprint exactly as
before (AC2); validation stays strict and uses the existing typed errors
(AC3); emphasis, quote marks and justify are opt-in at book, page and block
level, closest level wins, like `dir`/`lang` (Q4); a verse is a block type
next to `paragraph` and `heading`; the separator is always a dash and is not
in the text (Q5, AC9); labels are free text (Q6); conditions apply to blocks
only (Q1), are named flags declared by the file with a label (AC14), and are
covered by the fingerprint whether shown or not (AC18). Page count and order
never depend on a flag (AC16), so the sync protocol is unchanged (AC19).

Open for this ADR: the field shape of verses, two-part lines, instructions,
display options and conditions; the v2 limits; whether the fingerprint
algorithm changes.

## Options

### A. Verse and two-part line shape

1. **A `verse` block type with `text` or a two-element `parts` array, and an
   optional `label` (recommended).** `{ "type": "verse", "label": "א",
"text": "..." }` or `{ "type": "verse", "parts": ["A", "B"] }`. Exactly
   one of `text` and `parts`. The separator is never in the file, so it can
   not drift and is not in either half (AC9). Each half is plain text.
2. A separator marker inside `text` (for example `" | "` or `"–"`).
   Rejected: the separator would be part of the text (AC9), authors would
   have to escape real pipes, and the fingerprint would depend on the
   marker spelling.
3. A generic inline-runs model (`runs: [{ text, style }]`) that could also
   express labels and emphasis. Rejected: far larger than the need, opens the
   door to author-chosen styling (ADR 0004 A3 rejected visual hints), and is
   a bigger validation surface for fetched files.
4. A stanza block holding a `verses` array. Rejected: two levels of
   "block", harder error paths ("Page 3, block 2, verse 4"), and verse-run
   spacing is already reachable with consecutive verse blocks (design 4.5).

### B. Display options (emphasis, quote marks, justify)

1. **Three optional booleans, flat, at document, page and verse-block
   level: `firstWordEmphasis`, `quoteMarks`, `justify` (recommended).** Same
   placement and closest-wins rule as `dir` and `lang` (Q4). `false` at a
   lower level switches off an inherited `true`. On blocks they are allowed
   on `verse` blocks only (they do nothing elsewhere, so strict validation
   refuses them on `paragraph`, `heading` and `instruction`).
2. One nested `display: { ... }` object per level. Rejected: one more level
   in every path and error message, and an empty `{}` is a second spelling of
   "nothing set" with a different fingerprint.

### C. Conditions

1. **A file-level `flags` list (`[{ "id": "first-night", "label": "First
night" }]`) and an optional `when: "<flag id>"` on any block
   (recommended).** One flag per block, shown when that flag is on. A `when`
   that names an undeclared flag is invalid; a declared flag no block uses is
   valid (design F2 2c). Flag IDs are lowercase `a-z`, `0-9` and `-`, 1-32
   characters, starting and ending with a letter or digit, unique in the
   file. Labels are shown with the document's `dir` and `lang` (design D4):
   no per-flag `dir`/`lang` in v2.
2. Boolean expressions (`when: { "all": [...], "not": ... }`). Rejected for
   now: no spec need, harder for authors and readers to reason about, and
   negation would make "flag off" show content, which the design's
   all-hidden notice does not cover. A later version can add it.
3. Flags declared per page. Rejected: the reader's choice is per book
   (design F2), and page-level declarations duplicate labels.

### D. Fingerprint

1. **Unchanged algorithm (recommended):** SHA-256 over RFC 8785 canonical
   JSON of the whole validated file, as in ADR 0004 D1. The v2 schema uses
   no zod defaults or transforms, so the validated value is the file's own
   data and every v2 field (including `flags`, `when` and conditional
   blocks) is covered. The canonicaliser already serialises booleans. v1
   files go through the unchanged v1 schema, so their fingerprints are
   identical. A v2 test vector is added next to the v1 one.
2. Hash only shown content. Rejected by AC18: members with different flags
   would get different fingerprints for the same book.

## Decision

Accepted at Gate 2 (2026-11-30): A1, B1, C1, D1 as recommended. Schema v2 (TypeScript notation, `?` = optional;
limits fixed for version 2):

```ts
interface ContentDocumentV2 {
  schemaVersion: 2; // supported range becomes [1, 2]
  contentId: string; // ADR 0004 B1, unchanged
  title?: string; // 1-200, as v1
  lang?: string; // as v1
  dir?: 'ltr' | 'rtl';
  firstWordEmphasis?: boolean;
  quoteMarks?: boolean;
  justify?: boolean;
  flags?: Flag[]; // 1-32 when present; IDs unique
  pages: Page[]; // 1-5000
}
interface Flag {
  id: string; // ^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$, 1-32, length checked before the regex
  label: string; // 1-100, shown on one line
}
interface Page {
  dir?: 'ltr' | 'rtl';
  lang?: string;
  firstWordEmphasis?: boolean;
  quoteMarks?: boolean;
  justify?: boolean;
  blocks: Block[]; // 1-1000
}
type Block = TextBlock | VerseBlock | InstructionBlock;
interface Common {
  dir?: 'ltr' | 'rtl' | 'auto';
  lang?: string;
  when?: string; // a declared flag ID
}
interface TextBlock extends Common {
  type?: 'paragraph' | 'heading'; // default 'paragraph'
  text: string; // 0-20000, as v1
}
interface VerseBlock extends Common {
  type: 'verse';
  label?: string; // 1-32
  text?: string; // 1-20000; exactly one of text and parts
  parts?: [string, string]; // each 1-10000 and not only whitespace
  firstWordEmphasis?: boolean;
  quoteMarks?: boolean;
  justify?: boolean;
}
interface InstructionBlock extends Common {
  type: 'instruction';
  text: string; // 1-500
}
```

Every string is refused if it holds a lone surrogate (as v1). The short
single-line fields, verse `label` and flag `label`, also refuse bidi
control characters (U+061C, U+200E, U+200F, U+202A-U+202E,
U+2066-U+2069) as `invalid-text` (Gate 2, security L4); body text keeps
them. `when` is a string of at most 32 characters, checked before the flag
lookup. Fields not
allowed for a block's `type` are refused as unknown fields. `dir: "auto"` on
a verse takes the first strong character of `text`, or of `parts[0]`.

## Consequences

- Apps on 1.0.0 refuse v2 files and v2 leader metadata with "needs a newer
  app" / `unsupported-schema` (AC3); no protocol change.
- v1 files are unchanged byte for byte in meaning and fingerprint; a v1 file
  using any v2 field or value is refused (strict v1 schema untouched).
- Renderers must treat options as display only: quote marks and the dash are
  never in the text, so copy, search and the fingerprint see only the file's
  strings.
- Negated or combined conditions, per-flag `dir`/`lang`, page-level
  conditions and automatic numbering need a later schema version.
- `docs/conventions.md` gains a "Content schema v2" row; the reader README
  documents the v2 shape, limits, an example and a v2 test vector.
