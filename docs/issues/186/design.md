# Design: #186 inline bold and italic in book content

Spec: [spec.md](spec.md). Stack: #183 -> #186 (this) -> #184.
Builds on #123 design 4.1-4.5 (verses), #176 design (fonts) and
[../183/design.md](../183/design.md) (hanukca layout).

Gate 1 (user, 2026-12-08): syntax in verse text, prose (paragraph), `parts`
halves and note text, not in headings, labels, titles or metadata; the
first-word highlight is computed on the plain text and wins over emphasis;
limits and fingerprint use the raw string including markers; Hebrew
"italic" is a distinct style with no slant and no new font; Latin keeps
italic; Arabic: designer decides.

## 1. Users and context
- **Author** writes `**word**` / `*word*` in the JSON (or via the authoring
  CLI) and expects the reader to show it, and the CLI to say clearly when a
  marker is broken.
- **Reader** (Hebrew, Arabic or Latin script, phone or projected screen)
  must notice the stressed words without the line becoming noisy, and must
  never see a crash or raw HTML.

## 2. Flows
### F1. Read an emphasised verse (happy path)
1. A v3 book is opened; the page renders.
2. `**x**` shows bold, `*x*` shows the script's italic style (4.2),
   `***x***` both. **Goal reached.**
### F2. Malformed text in a book
1. A string has `**` never closed, or a lone `*`.
2. The reader shows the asterisks literally, the rest renders normally; no
   error screen, no console exception. (Whether the loader also refuses
   such a v3 book is D2; if it does, the existing invalid-content screen
   applies, unchanged.)
### F3. v1/v2 book
Asterisks are always literal; nothing changes.
### F4. Author uses the CLI
1. `author` validates; for each broken marker it prints one line with the
   location and the fix (microcopy 6), exit code non-zero; the file is not
   rewritten.
2. Valid syntax passes through byte-for-byte.

## 3. Components
| Component | Change |
|---|---|
| Inline renderer (new, shared) | Turns parser tokens into React text + `<strong>`/`<em>` elements; never HTML |
| `VerseBlock` `Text` | Renders inline tokens; first-word split on plain text (4.4) |
| `ContentBlock` paragraph | Renders inline tokens |
| Headings, labels, titles, instructions, flag labels | unchanged plain text |
| `[^id]` token | Passed through to #184; until #184 lands it renders as its literal source text |

## 4. Visual design
### 4.1 Bold (all scripts)
`<strong>`: `font-weight: var(--weight-strong)` (700, a real face of the
bundled fonts for Hebrew and Latin; Arabic gets the fallback font's bold).
No colour change, so it stays distinct from the first word / label (accent
+ bold).

### 4.2 Italic, per script of the emphasised run
Checked against the font stack: the bundled Noto Serif Hebrew / Noto Sans
Hebrew ship **400 and 700 only, `font-style: normal`, for both the Hebrew and
the Latin subsets** (`server/fonts.ts` declares no italic face; Google mode
serves the same families, also without italic; mounted fonts have no style
axis). So there is no real italic face under `READER_FONTS=self|google`;
only `system` (and the fallback while fonts load) has the OS font's italic.
There is also no lighter weight than the 400 body text. Hence:

| Run script | Style | Why |
|---|---|---|
| **Hebrew** (and Yiddish) | `font-style: normal`; `color: var(--color-text-muted)`; `letter-spacing: var(--emphasis-tracking)` (0.05em) | No slant, no new font (Gate 1). A lighter weight does not exist, so the secondary colour; letter-spacing (Hebrew's traditional "spaced" emphasis) adds a non-colour cue that survives greyscale |
| **Arabic** (and other cursive RTL) | `font-style: normal`; `color: var(--color-text-muted)`; **no** letter-spacing | Slanting Arabic is not a convention and a synthesized oblique distorts the joins; letter-spacing breaks cursive joining. Colour-only is accepted here because emphasis is supplementary, not information (WCAG 1.4.1); the `<em>` element still carries the meaning |
| **Latin and other LTR** | `font-style: italic` | Real italic under `system`; with bundled/Google fonts the browser synthesizes an oblique of the Latin glyphs (Q1) |

- **Script of a run** = the script of its first strong character
  (Hebrew U+0590-05FF, U+FB1D-FB4F; Arabic U+0600-06FF, U+0750-077F,
  U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF; anything else strong = Latin
  style). A run with no strong character (digits, punctuation) takes the
  block's effective direction: RTL -> Hebrew style (Arabic style when the
  block `lang` is `ar`), LTR -> italic. Computed per run, so a Latin word
  inside a Hebrew verse gets real/oblique italic and Hebrew inside an
  English paragraph gets the Hebrew style. Not by `lang` alone, because many
  books set no `lang`.
- Hebrew/Arabic emphasis always sets `font-synthesis-style: none` so no
  font fallback can slant it.
- Bold + italic: both rules (e.g. Hebrew: 700 + muted + tracking).

### 4.3 Contrast
| Pair | Light | Dark | Need |
|---|---|---|---|
| text-muted / bg (Hebrew/Arabic italic) | 6.3:1 | 7.8:1 | 4.5:1 |
| text-muted / surface (if on a surface) | 5.8:1 | 6.9:1 | 4.5:1 |
Values from #123 design 10; no new colours.

### 4.4 Interactions
- **First-word highlight** (#123 4.3): the first word is found on the plain
  text (markers removed). On that word the first-word style wins: accent +
  700, and emphasis colour, tracking and slant are not applied. If an
  emphasis run starts inside the first word, it continues normally after
  it.
- **Label**: plain text, never emphasised; not affected.
- **Quote marks** (#123 4.4): generated glyphs stay `font-weight: normal`,
  muted, upright, even when the text starts/ends inside emphasis.
- **`parts`**: each half is parsed on its own; a run cannot cross the
  separator; an unclosed marker in one half is literal in that half only.
- **Justify** (#123 4.5, #183 4.1): unchanged; tracking only widens the
  emphasised letters, justification still uses word gaps.
- **Hanukca layout** (#183): emphasis scales with the text (`em`-relative
  tracking); word spacing unchanged.
- **Line breaks** inside a run are kept (`pre-line`).
- **Repeat counter, flags, sync**: unaffected.
- **Copy/select**: copied text is the rendered text without markers; `\*`
  copies as `*`.

## 5. States
| Case | Shows |
|---|---|
| `**x**` / `*x*` / `***x***` / nested `**a *b* c**` | bold / italic style / both / bold with an italic inner run |
| `\*` | literal `*` |
| unclosed `**`, lone `*`, `**` with nothing inside | literal asterisks, rest normal |
| HTML-like text `<b>x</b>` | literal text |
| emphasis on the first word | first-word style only on that word |
| v1/v2 book | literal asterisks everywhere |
| heading/label/title with asterisks in v3 | per D3 (shown literally if allowed) |

## 6. Microcopy (authoring CLI, English only like the CLI today)
Location prefix as the CLI's existing errors (page, block, field):
- Unclosed bold: `"**" at character {n} is never closed. Close it with "**", or write \*\* for literal asterisks.`
- Unclosed italic: `"*" at character {n} is never closed. Close it with "*", or write \* for a literal asterisk.`
- Dangling escape: `"\" at the end of the text escapes nothing. Remove it, or write \* for a literal asterisk.`
- Marker in a plain-text field (if D3 rejects): `{field} is plain text: "*" is not allowed here. Remove the emphasis.`
- Unknown note id (#184): `[^{id}] points to no note on this page. Add a note with id "{id}" or remove the marker.`
No reader-side microcopy is added.

## 7. Accessibility
- `<strong>`/`<em>` keep semantics; screen readers that voice them do so;
  nothing else is added (no extra announcements).
- Emphasis is never the only carrier of meaning in the UI; Hebrew uses
  colour + spacing, Latin slant, Arabic colour (documented exception).
- Text resize/zoom: tracking is `em`-based.
- Direction: emphasis elements are inline and inherit the block `dir`; they
  are not bidi isolates (a run must not reorder within its sentence).

## 8. Tokens
Reused: `--weight-strong`, `--color-text-muted`, `--color-accent`.
New (flagged, ADR 0002): `--emphasis-tracking: 0.05em` (Hebrew italic).

## 9. Decisions needed (architect)
- **D1.** v3 is introduced by #183 or here (per #183 D1); this issue reuses
  it.
- **D2.** Does the v3 loader reject malformed emphasis (CLI-like) or accept
  it and render literally? Design works either way; the reader never throws.
- **D3.** Headings, labels, titles, flag labels in v3: Gate 1 says no
  syntax there. Rejecting any `*` would forbid literal asterisks in them;
  suggest: treated as plain text, `*` shown literally, CLI warns.
- **D4.** Script detection helper: reuse `direction/first-strong.ts`
  extended with a script class.

## 10. Acceptance criteria mapping
| AC | Where |
|---|---|
| bold / italic / both / `\*` | 4.1, 4.2, 5 |
| DOM only, HTML literal, no CSP violation | 3, 5 |
| `[^id]` token | 3 (render in #184) |
| malformed never throws | F2, 5 |
| Hebrew distinct style; Latin/Arabic designed | 4.2, 4.3 |
| v3 only, v1/v2 literal | F3, 5 |
| older reader refuses v3 | existing error screen, unchanged |
| limits / fingerprint on raw string | no UI (D-ADR) |
| verse, prose, parts, first word, quotes, RTL | 4.4 |
| CLI errors | F4, 6 |
| sync unchanged | 4.4 |
| docs | this file |

## 11. Open questions
- **Q1. Latin italic is synthesized** with the bundled and Google fonts (no
  italic face exists; real italic only under `READER_FONTS=system`).
  Designed default: accept the browser's oblique for Latin runs. Alternative:
  give Latin the same upright muted style as Hebrew (consistent, no
  synthesis), or add italic faces in a fonts follow-up (out of scope here).
- **Q2.** Arabic emphasis is colour-only (justified in 4.2). Acceptable, or
  should Arabic italic fall back to bold?
