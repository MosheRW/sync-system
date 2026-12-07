# Design: #176 reader fonts (free Hebrew and Latin, self-hosted or Google Fonts)

Spec: `docs/issues/176/spec.md`. Builds on `docs/issues/19/design.md`
section 10 (tokens) and ADR 0002 (styling, tokens, fonts D5). The font part
of ADR 0002 is superseded by ADR 0034 (architect), which records the fonts
the user picks at Gate 2 from section 4 below.

This is a visual change only: no new screens, controls, settings or copy.

## 0. Gate 1 decisions (user)

- **Weights:** regular (400) and bold (700) only, no italic, for both
  reading text and UI.
- **Size budget:** about **300 KB total** for all bundled (self-hosted) font
  files, subset to Hebrew + Latin.
- **Hebrew marks:** niqqud (U+05B0-U+05C7) support is **required**;
  cantillation (U+0591-U+05AF) is nice-to-have. Current sample books contain
  neither.
- **Licence and delivery:** free/open (SIL OFL preferred), available both as
  self-hostable files and on Google Fonts. Self-hosted is the default;
  Google Fonts is opt-in by env variable (architect: config and CSP).

## 1. Users and context

- **Reader user** (spec stories 1-2): reads Hebrew, English or mixed books on
  a phone first, often in a group following a leader, sometimes offline.
  Wants text that looks polished and is the same on every device. Never sees
  or chooses fonts.
- **Operator** (stories 3-5): deploys the reader image; wants offline-safe
  defaults and one switch for Google delivery. Never touches design tokens.

## 2. Flows

### F1. Open the reader, self-hosted mode (default, happy path)
1. The app shell renders at once in the **fallback system stack** (today's
   look). Text is never invisible (`font-display: swap`).
2. The browser fetches only the font files whose `unicode-range` the page
   actually uses (an `en` UI with an English book downloads no Hebrew file).
3. Files arrive from the reader's own origin (milliseconds, cached after the
   first visit) and text swaps to the web font. **Goal reached.**
4. Later visits: files come from the HTTP cache; no visible swap.

### F2. Google Fonts mode (operator opt-in)
Same as F1, but the stylesheet and files come from Google. Swap may be
visible on a slow network; layout must not break (section 6).

### F3. Fonts fail to load
Blocked by a network policy, offline in Google mode, HTTP error, corrupt
file. The text stays in the fallback system stack for the session. **No
error UI, no banner, no console noise beyond the browser's own:** a font is
cosmetic and the reader is fully usable. Partial failure (for example only
the bold file fails) is acceptable: the browser synthesises bold from the
regular face.

### F4. Group reading
No change. Followers who load fonts at different times may briefly see
different line breaks; pages are content-defined (`pageIndex`), not
layout-defined, so position sync is unaffected.

### F5. Operator switches source
Set the env variable (name per architect, e.g. `READER_FONTS=google`),
restart. Invalid value: handled per ADR 0015 / reader config pattern
(architect). No user-facing copy.

## 3. Screens and components

No new screens or components. Affected by the token change only:

| Where | Font role after this issue | File |
|---|---|---|
| All UI chrome (header, library, dialogs, group panel, flags sheet, status screens, counters, join code) | UI font (`--font-ui`) | `apps/reader/src/styles/global.css` (body) |
| Reading page content blocks: paragraph, heading, verse, instruction, verse label and first word | **Reading font** (`--font-reading`, new) | `apps/reader/src/components/ReadingScreen.module.css` (`.page` / `.block`), `Verses.module.css` inherits |
| Book titles in the library and in the reading header | UI font (they are chrome, not body text) | unchanged |

## 4. Font candidates (user picks at Gate 2)

All candidates below are SIL OFL 1.1, on Google Fonts, cover Hebrew + Latin
in one family, and ship (or can be cut to) exactly 400 and 700. Size figures
are **estimates** for WOFF2 files subset to the ranges in section 5.3, two
weights, Hebrew and Latin parts together; the engineer measures the real
numbers and a check enforces the 300 KB total.

Coverage column: "documented" = the family's project states full Hebrew
mark support with mark positioning (GPOS); "verify" = expected but must be
confirmed by the coverage check in section 5.4 before ADR 0034 is accepted
on that font. A font that fails the niqqud check is **out**.

### 4.1 Reading text (`--font-reading`)

| # | Font | Style | Niqqud | Cantillation | Est. size (400+700) | Notes |
|---|---|---|---|---|---|---|
| **R1 (recommended)** | **Noto Serif Hebrew** | Book serif, moderate contrast | documented | documented | 100-140 KB | Designed for running text; generous counters, sturdy serifs that hold up at 18 px on phones; marks are well positioned, including stacked ones. Latin part matches Noto Serif. Same superfamily as U1, so metrics and colour pair cleanly. |
| R2 | Frank Ruhl Libre | Classic Hebrew book face (Frank-Rühl) | verify | likely missing | 90-120 KB | The most "traditional book" feel for Hebrew readers; higher contrast, slightly lighter colour on small low-DPI screens. Latin is an add-on companion, less refined than the Hebrew. |
| R3 | Noto Sans Hebrew (same as U1) | Sans | documented | documented | 0 extra | One family for everything: smallest and most uniform, but no distinction between chrome and book text; least "bookish". |

**Recommendation: R1, Noto Serif Hebrew.** It is the only serif option that
meets the required niqqud bar without a verification risk, also covers the
nice-to-have cantillation (so future liturgical books need no font change),
and is legible at phone sizes in both scripts. Choose R2 if the user prefers
a more traditional Hebrew look and the niqqud check passes; choose R3 if a
sans reading face is preferred or the budget gets tight.

### 4.2 UI (`--font-ui`)

| # | Font | Style | Niqqud | Cantillation | Est. size (400+700) | Notes |
|---|---|---|---|---|---|---|
| **U1 (recommended)** | **Noto Sans Hebrew** | Humanist sans | documented | documented | 90-110 KB | Neutral, very legible at 14-16 px; Latin matches Noto Sans, which many Android phones already use through today's stack, so the swap from fallback to web font is subtle there. Pairs with R1 by design. |
| U2 | Assistant | Modern sans (Hebrew by Ben Nathan, Latin from Source Sans) | verify | missing | 70-90 KB | Friendly, contemporary Israeli look; good harmony between scripts; slightly narrow Latin. |
| U3 | Alef | Simple sans (Hagilda / Mushon) | verify | missing | 60-80 KB | Ships exactly 400 and 700; small; plain, slightly dated look. |

Not recommended: **Heebo** and **Rubik** (popular, but niqqud support is absent
or unverified; book titles shown in the UI font may carry niqqud).

**Recommendation: U1, Noto Sans Hebrew.** Book titles and labels in chrome
come from content and may contain niqqud, so the UI font needs the same mark
support as the reading font; U1 is the only option where that is documented.

### 4.3 Pairings

| Pairing | Reading + UI | Est. total | Character |
|---|---|---|---|
| **A (recommended)** | R1 Noto Serif Hebrew + U1 Noto Sans Hebrew | ~190-250 KB | Book serif for text, clean sans for chrome; one superfamily, full marks, safe |
| B | R2 Frank Ruhl Libre + U2 Assistant | ~160-210 KB | More Israeli/traditional character; needs niqqud verification on both |
| C | R3 + U1 (Noto Sans Hebrew only) | ~90-110 KB | Minimal, uniform, smallest |

All fit the 300 KB budget. If pairing A measures over 300 KB, drop
`latin-ext` ranges first (section 5.3), then presentation forms
(U+FB1D-FB4F).

## 5. Tokens and typography

### 5.1 Token changes (`apps/reader/src/styles/tokens.css`)

```css
/* Fallback only: today's stack, unchanged. Used when web fonts are
   missing, blocked or still loading. */
--font-fallback:
  system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', 'Noto Sans Hebrew',
  'Noto Naskh Arabic', Arial, sans-serif;

/* Changed: web font first, then the fallback. */
--font-ui: 'Noto Sans Hebrew', var(--font-fallback);

/* New: book content on the reading page. */
--font-reading: 'Noto Serif Hebrew', var(--font-fallback);

/* Changed: 600 -> 700. Only 400 and 700 are shipped; 700 is real bold, not
   a synthesised or snapped weight, and is more distinct from 400 for the
   label and first word (#123 AC24, greyscale). */
--weight-strong: 700;
```

(Family names shown for pairing A; replace with the user's pick.)

Rules:
- **New tokens:** `--font-fallback`, `--font-reading`. **Changed values:**
  `--font-ui`, `--weight-strong`. Flagged per the ui-design skill.
- `@font-face` family names are the **same names Google Fonts uses**, so the
  tokens are identical in both delivery modes; only the stylesheet that
  declares the faces changes. A later host-mounted fonts folder can add or
  replace faces under the same or new names without touching components
  (spec AC "no hard-coded source list"; architect records it in ADR 0034).
- The fallback for the reading font is deliberately the **sans system
  stack**, not a system serif: it is today's known-good rendering of Hebrew
  and Arabic on every OS (spec AC "fallback renders Hebrew and Latin").
- Arabic stays out of scope: Arabic content keeps falling back per glyph to
  `Noto Naskh Arabic` / system fonts, with `--text-body-ar-lh` unchanged.

### 5.2 Where the tokens apply

- `body` keeps `font-family: var(--font-ui)` (global.css, no change).
- ReadingScreen `.block` (and therefore verses, instructions, content
  headings) gets `font-family: var(--font-reading)`.
- Elements that set `font: inherit` (for example `Flags.module.css`
  `.switchRow`) keep the UI font; no change.
- `.quoted::before/::after` keep `font-weight: normal`; quote glyphs
  (U+201C, U+201D, U+201E, U+00AB, U+00BB) must be in the subset.

### 5.3 Sizes and line heights

No size or line-height token changes. Reasons:
- Noto Hebrew faces are drawn to sit with their Latin at the same size, so
  `--text-body` (1.125rem, 18 px) and `--text-md` stay.
- At `--text-body-lh` 1.65 (about 30 px line at 18 px) there are about
  12 px of leading, enough for niqqud below the baseline (patah, qamats,
  hataf vowels, segol) and marks above (holam, shin/sin dots) without
  touching the next line.
- **Required visual check** (engineer, in the niqqud fixture of 5.4): a
  multi-line pointed Hebrew paragraph and a two-line pointed heading at the
  default size and at 200% zoom. If marks of adjacent lines touch or clip,
  raise only for Hebrew content: `.block:lang(he)` to 1.75 and headings to
  1.4, as new tokens `--text-body-he-lh` / `--text-xl-he-lh`, and note it in
  STATE.md "Deviations". If R2 is picked, assume this adjustment is needed
  (taller marks).

Subset ranges (per family, per weight; split into a Hebrew file and a Latin
file with matching `unicode-range` so pages only download what they use):
- **Hebrew file:** U+0591-05C7 (cantillation kept if the font has it and the
  budget allows, niqqud required), U+05D0-05EA, U+05EF-05F4,
  U+FB1D-FB4F (presentation forms, optional, drop first if over budget),
  U+200C-200F, U+25CC (dotted circle, shown for stray marks), U+20AA.
- **Latin file:** U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC,
  U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191,
  U+2193, U+2212, U+2215, U+FEFF, U+FFFD (Google's `latin` range).
  `latin-ext` only if the budget allows.
- The engineer also scans the `en` and `he` UI strings
  (`apps/reader/src/i18n`) and the generated quote glyphs for code points
  outside these ranges and adds them; missing glyphs fall back per character
  to the system stack (not broken, but inconsistent).

### 5.4 Verification fixture (for the coverage test)

A test book or fixture page containing: pointed Hebrew (every code point
U+05B0-U+05C7, including shin/sin dots with dagesh and qamats qatan), one
cantillated verse (nice-to-have), Latin with quotes and digits, and a
mixed-direction line (Hebrew with an English word and digits). Checks:
- cmap coverage of U+05B0-U+05C7 in every shipped Hebrew file (fail = font
  rejected);
- marks render attached and positioned (screenshot or manual check), no
  dotted circles on valid text;
- digits with `font-variant-numeric: tabular-nums` (RepeatCounter, group
  code and timers) stay fixed-width; if the font lacks `tnum`, note it (minor
  jiggle, not blocking).

### 5.5 Loading behaviour (visual requirements; mechanism is the architect's)

- `font-display: swap` for every face, both modes (Google: `&display=swap`).
- No `font-synthesis` override: synthesised bold is acceptable only as a
  failure fallback (F3).
- Preload at most the regular UI file(s) for the current UI language;
  never preload all files.
- Optional, nice-to-have: a metric-adjusted fallback face (`size-adjust`,
  `ascent-override`) to reduce the reflow on swap. Not required: all reader
  layouts are fluid, so the swap cannot break layout.

## 6. States

| State | What the user sees | Copy |
|---|---|---|
| Loading (first visit) | Text in the fallback stack, readable at once | none |
| Loaded | Text in the chosen fonts; one reflow at the swap, no scroll jump in the reading page (scroll position is kept per block by the existing `overflow-anchor` handling, else acceptable) | none |
| Cached (later visits) | Chosen fonts from the start | none |
| Failed / blocked / offline in Google mode | Fallback stack for the session, identical to today's reader | none (by design: cosmetic) |
| Partial (one weight failed) | Regular from the web font, bold synthesised | none |

Microcopy: **no new user-facing strings.** Operator-facing wording (env var
docs, startup error for an invalid value) follows `docs/startup-errors.md`
and is the architect's.

## 7. Light / dark, contrast, accessibility

- Colours unchanged; contrast pairs from issue 19 design section 10 still
  hold. Noto Serif/Sans 400 have a darker colour than some system faces
  (Segoe UI, SF), so perceived contrast is equal or better. No weight
  below 400 is shipped.
- 700 vs 400 is a clearer non-colour cue for verse labels and first words
  (#123 AC24) than today's 600.
- Text sizes stay in `rem`; user text-size and 200% zoom keep working.
- RTL, LTR and mixed direction: unaffected by fonts (direction comes from
  `dir` and `lang` per block); the fixture in 5.4 covers it in `en` and `he`
  UIs. U+200E/U+200F are in the subset (default-ignorable, zero width).
- Reduced motion: not affected (font swap is not an animation).

## 8. Mapping: acceptance criteria to UI

| Spec AC | Where it shows / how the design covers it |
|---|---|
| Free/open licence recorded | Section 4: all candidates SIL OFL 1.1 (architect/engineer bundle `OFL.txt` per family and list them in docs) |
| Hebrew + Latin, niqqud/cantillation | Sections 0, 4, 5.3, 5.4: niqqud required and checked by cmap test; cantillation kept when the font has it |
| Self-hosted, no third-party request | Section 5.1: same family names in both modes, faces declared by the reader's own CSS (architect) |
| Offline in default mode | F1, F3 |
| `READER_*` env variable | F5 (architect) |
| Google mode CSP | F2 (architect) |
| Self-hosted CSP unchanged, Trusted Types | No design impact (architect) |
| `font-display`, subset, size documented | Sections 5.3, 5.5; budget 300 KB (section 0) |
| Fallback renders Hebrew + Latin, no layout break | `--font-fallback` = today's stack; F3; section 6 |
| RTL/LTR/mixed in `en` and `he` UIs | Section 7, fixture 5.4 |
| ADR 0034, conventions update | Section "Decisions needed" |
| No hard-coded source list | Section 5.1 rules |
| Docs and changelog | Architect / engineer |
| Tests cover both modes and fallback | Fixture 5.4; states in section 6 |

## 9. Decisions needed (for the architect, into ADR 0034)

1. **Font choice** (user picks at Gate 2): reading font R1/R2/R3 and UI font
   U1/U2/U3, or pairing A/B/C. Recommendation: **pairing A** (Noto Serif
   Hebrew + Noto Sans Hebrew).
2. Supersede ADR 0002 fonts D5 option a; record the new tokens
   (`--font-fallback`, `--font-reading`, changed `--font-ui`,
   `--weight-strong: 700`) and update `docs/conventions.md` "Styling" row.
3. Static per-weight files vs one variable font per family (400-700): pick
   whichever is smaller after subsetting; the visual spec only requires
   exact 400 and 700.
4. Delivery mechanics: env variable, runtime vs build-time, CSP, how the
   Google stylesheet is linked under Trusted Types, and the extension point
   for a host-mounted fonts folder.

## 10. Open questions

1. Will future books use cantillation? If yes, R2/U2/U3 are ruled out and
   pairing A becomes the only fit (affects the user's pick, not the design).
2. Licence files location and the "about/licences" exposure: docs only, or
   also served with the image (e.g. `/fonts/OFL.txt`)? Architect.
