# Design: #183 hadlakat-nerot ("hanukca") reading layout

Spec: [spec.md](spec.md). Stack: #183 (this) -> #186 -> #184.
Reference: MosheRW/hanukca (read-only). Each hanukca paragraph = one reader
page. Builds on the #123 design ([../123/design.md](../123/design.md))
sections 4.1-4.5 and the tokens of ADR 0002 / #176.

Gate 1 (user, 2026-12-08): **per-book opt-in**; existing books unchanged;
banner line 2 comes from an existing field; scope rows a-g.

## 1. Users and context
- **Reader / group member** reading aloud, often on a phone held in one hand,
  sometimes a tablet on a table or a projected laptop. Attention is on the
  text, not the chrome. Reads the same page for a while (repeat counts,
  communal reading), so the layout must be calm and stable.
- **Leader**: same, plus leads the page. Nothing in this issue is synced.
- **Book author**: turns the layout on for a book; existing books never
  change look.

## 2. Flows

### F1. Open an opted-in book (happy path)
1. User opens a book whose layout is "hanukca" (mechanism: architect, see
   section 9 D1).
2. The reading screen renders with the hanukca header banner (book title
   over section) and the hanukca text column (section 4). No extra step.
3. Theme is the stored choice, or the system theme when none is stored,
   from the first paint (no flash, section 6).
4. **Goal reached:** the page reads like a hanukca paragraph.

### F2. Turn the page
1. Next/previous (button, swipe, keys) as today.
2. Banner line 2 updates to the new page's section (or disappears when the
   page has none). The existing polite "Page n of N" announcement is
   unchanged; the banner is not a live region (no double announcement).

### F3. Switch theme
1. User presses the theme control in the header (on every reading page,
   section 6). Each press cycles **system -> light -> dark -> system**.
2. The page switches theme at once (no animation, no reload); focus stays
   on the control; its icon and name change and a polite status announces
   the new state (5.2).
3. The choice (including "system") is stored on the device and applies on
   every screen from the next load on (section 6). **Goal reached.**
4. Storage blocked (private mode, quota): the switch still works for this
   page view; nothing is shown (silent, like flag choices, ADR 0027).

### F4. Book that did not opt in
Today's column, spacing and verse styles are unchanged. The header keeps
its current layout but gains the theme control (5.2): the control is the one
part of #183 NOT gated by the per-book opt-in. A stored theme applies here
too (device setting).

### F5. Group
Leader and members each see the layout of the book (the book is the same
file by fingerprint). Theme is per device, never synced. Page sync, counts
and order are unchanged.

## 3. Screens and components
| Component | Status | Notes |
|---|---|---|
| `ReaderHeader` | changed: `banner` variant | Centred two-line banner, theme toggle (5.1) |
| `ThemeToggle` | new | 3-state cycle button (system/light/dark), shown in every book's header (5.2) |
| `ReadingScreen` `.article` / `.page` | changed: layout class | Column and block gap (4.4, 4.5) |
| `VerseBlock` | changed: layout class | Justify, word spacing, size, parts row (4.1-4.3, 4.6) |
| `ContentBlock` paragraph/heading | changed: size only | Same scale as verses (4.3) |
| `InstructionBlock`, `RepeatCounter`, nav bar, banner slot, group UI | reused unchanged | |

## 4. The hanukca text layout (rows a-f)
All rules apply only under one layout class on the reading column (name:
engineer, e.g. `.layoutHanukca`); without it nothing changes.

### 4.1 Row a: full-line justify, short-last-line fallback
- Verse text: `text-align: justify; text-align-last: justify;
  text-justify: inter-word; hyphens: manual`. Applies to `text` verses and to
  each half of a `parts` verse (4.6). Paragraph blocks: same. Headings and
  instruction lines: never justified (`text-align: start`).
- **Fallback (AC "very short last line"):** when the last line's natural
  width is **below 50% of the line box**, that verse's last line is set
  `text-align-last: start` (start side of the verse's own direction: right in
  RTL, left in LTR). One word on a line is always start-aligned. A one-line
  verse is its own last line, so a short one-line verse is not stretched.
  The 50% threshold is one named constant. CSS cannot see line lengths, so
  this needs a measurement after layout and on column resize/zoom/font load
  (architect, D3). Until measured (first paint), the last line renders
  `start`; it never flashes stretched-then-collapsed.
- The existing `justify` flag (ADR 0028) keeps its meaning in non-opted-in
  books. In an opted-in book, `justify: false` on a page or verse turns rows
  a off for it (closest wins, as today).

### 4.2 Row b: word spacing
`word-spacing: var(--hk-word-spacing)` = `0.5vmin` on verse and paragraph
text. Not on labels, separators, headings or instructions.

### 4.3 Row c: text size
| Viewport width | Verse, paragraph, heading size |
|---|---|
| < 430px | 100%: `--text-body` (heading `--text-xl`) |
| >= 430px | 150%: `calc(var(--text-body) * 1.5)` (heading `calc(var(--text-xl) * 1.5)`) |
- One factor token `--hk-scale` (1 / 1.5) switched by one media query
  `(min-width: 430px)`. Sizes stay in `rem`, so the user's text size and
  zoom still scale them (AC c). Instruction lines and the repeat counter keep
  their sizes (they are guidance, not text read aloud).
- Line height unchanged (`--text-body-lh` 1.65, Arabic `--text-body-ar-lh`
  1.85), unitless, so it follows the size.

### 4.4 Row d: block gap
- Between any two visible blocks: `var(--hk-block-gap)` =
  `clamp(var(--space-2), 3vh, var(--space-12))` (3vh, kept between 8px and
  48px so very short landscape phones and tall monitors stay sane).
- Verse runs (the #123 "stanza" pairs: verse+verse, instruction+verse,
  verseRow pairs) use `calc(var(--hk-block-gap) / 3)`, still viewport
  relative, so a run still reads as one stanza.
- A page with one block has no gap (nothing changes).

### 4.5 Row e: column
- `.article`: `max-inline-size: calc(var(--measure-hk) + 2 * var(--hk-pad))`,
  `padding-inline: var(--hk-pad)`, centred (`margin-inline: auto`), at every
  width (replaces the 640px padding step).
- `--measure-hk: 35.4375rem` (567px at the default 16px root; in `rem` so it
  grows with the user's text size, like `--measure-text`).
  `--hk-pad: 4vw`.
- Header inner row and nav buttons keep their current widths.
- No horizontal scroll at 320px: `overflow-wrap: break-word` stays on.

### 4.6 Row f: two-part verse
Hanukca lays a verse's halves out as flex items spread across the line.
- The verse's text span becomes a wrapping row:
  `display: flex; flex-wrap: wrap; justify-content: space-between;
  column-gap: var(--hk-word-spacing)`.
- Two items: **[A + separator]** and **[B]**. The separator (the existing
  `VERSE_SEPARATOR`, no-break space + en dash + space, muted) stays glued to
  the end of A, as in #123, so a line never starts with the dash.
- Both fit on one line: A at the start edge, B at the end edge, the gap
  between them. Too long: B wraps under A; each half's own text is
  justified per 4.1 (with the fallback).
- Label (if any) stays an inline prefix of A. Quote marks: the open quote
  hugs A and the close quote hugs B (they must not become separate flex
  items spread to the edges).
- Separator and quotes stay generated, not in text, copy or fingerprint.

```
RTL, phone, fits on one line:
| B-half words              A-half words – |
RTL, does not fit:
| A-half words words words words words – |
| B-half words words words words words   |
| B-half end                             |   <- short last line: start
```

### 4.7 Scripts
- Hebrew/RTL: `dir` per block as today; justify and word spacing work per
  line. Quote glyphs by `:lang` (#123 4.4) unchanged.
- Arabic: `text-align-last: justify` works, but browsers do not stretch with
  kashida reliably; word-gap justification only. Line height stays 1.85.
- LTR: same rules mirrored by the logical properties.

## 5. Header in the hanukca layout (row g)

### 5.1 Banner
```
>= 430px (RTL interface shown mirrored automatically by grid + logical props)
+--------------------------------------------------------------+
| 3 / 12           Book title (lg, bold)          [moon][S][G] |
|                  Section (md, muted)                         |
+--------------------------------------------------------------+
< 430px
+--------------------------------------+
| 3/12   Book title...   [moon][S][G]  |
|        Section...                    |
+--------------------------------------+
```
- Grid `minmax(max-content, 1fr) minmax(0, max-content) minmax(max-content, 1fr)`:
  start cell = page counter (start-aligned); centre = banner; end cell =
  theme toggle, Sections button (books with flags), Group button. Sides take
  their content, the banner is centred when they fit and shrinks first.
- Line 1: book `title` (`--text-lg`, `--weight-strong`), line 2: the
  section (`--text-md`, `--color-text-muted`). Both centred, each a single
  line truncated with an ellipsis in its own direction (same `bdi` technique
  as today's title).
- **Section source:** the text of the **first visible heading block on the
  current page** (Gate 1: existing field; pages have no title field). Line
  breaks collapsed, `PlainText` (React text). Absent (no heading, or all
  headings hidden by flags): line 2 is not rendered and line 1 centres
  vertically; no placeholder text. The heading still renders in the page
  body too (content unchanged).
- No book title: line 1 not rendered; line 2 alone uses the line-1 style.
  Neither: the centre cell is empty.
- Header background `--color-surface`, border as today (no hanukca gradient:
  tokens only). `min-block-size: var(--size-header)`, grows to two lines.
- Semantics: two `<p>` elements as today (not headings; the page's own
  heading stays the `h2`).

### 5.2 ThemeToggle (3-state: system / light / dark)
- **Not gated by the opt-in.** Shown in the header of every reading page of
  every book (opted-in banner header and the existing header alike). Not
  shown on the library screen (no change there beyond theme applying).
- Anatomy: one icon-only button, `--size-target` square, `--radius-md`,
  transparent; icon `--size-icon` inline SVG with `currentColor` showing the
  **current setting**: monitor (system), sun (light), moon (dark). No emoji.
- Behaviour: press cycles system -> light -> dark -> system.
- Accessible name states the setting and the result of pressing, e.g.
  en "Theme: system. Switch to light", "Theme: light. Switch to dark",
  "Theme: dark. Switch to system"; he "ערכת נושא: לפי המערכת. מעבר לבהיר",
  "ערכת נושא: בהיר. מעבר לכהה", "ערכת נושא: כהה. מעבר ללפי המערכת" (final
  wording: engineer/copy review). `title` = the same text. No `aria-pressed`
  (it is not a two-state toggle).
- State announcement: a visually hidden `role="status"` (polite) element
  updates on press with "Theme: dark" / "ערכת נושא: כהה"; not announced on
  load.
- States: default `--color-text`; hover/active `--color-surface-2`
  background (like `.navButton`); focus-visible global ring; never disabled;
  storage unavailable (works for this page view, not persisted, silent).
- Order: DOM/tab order is counter, banner, theme control, Sections, Group
  (visual order matches).

## 6. Theme behaviour
- Three settings: **system** (default for a user with no saved choice;
  follows `prefers-color-scheme` live), **light**, **dark**.
- The control (5.2) cycles the three and stores the setting. "System"
  clears or stores `system` (architect D2); either way a reload restores it.
- The setting applies app-wide (library and every book, opted-in or not) and
  persists across reloads. Users who never press the control see no change.
- No flash: the stored theme must be on `<html>` before first paint; the
  CSP allows no inline script (D4).
- Tokens: the existing dark values become reachable by an explicit
  attribute too (e.g. `:root[data-theme='dark']`, and the media block
  skips `[data-theme='light']`); with "system" no attribute is set and
  today's media query decides. `color-scheme` follows the effective theme
  so scrollbars and form controls match. No colour value changes, so every
  existing contrast check stays valid.

## 7. States
| Component | States |
|---|---|
| Banner | title+section; title only; section only; empty; long text (ellipsis); page change (text swaps, no animation) |
| ThemeToggle | system, light, dark (each with its icon and name), hover, focus-visible, storage unavailable (works, not persisted) |
| Verse (hanukca) | text; parts on one line; parts wrapped; short last line (fallback); not yet measured (start); `justify:false` override; label; first word; quoted; with repeat counter (verseRow) |
| Page | one block; several blocks (3vh gap); verse run; all blocks hidden (AllHiddenNotice unchanged) |
| Loading / error / library | unchanged; theme applies |

## 8. Accessibility
- Reading order and semantics unchanged; banner is not live; page
  announcement unchanged.
- Theme control: keyboard reachable (Enter/Space), name states current setting and next action, polite status on change, 44px target.
- Text resize to 200% and zoom: sizes in `rem`; column in `rem`; no
  horizontal scroll (AC). `vmin`/`vh` parts (word spacing, gap) are
  additive, never the only size.
- Justified text harms some readers (dyslexia): it is opt-in per book only,
  with the short-line fallback, `hyphens: manual`, and the word-spacing
  floor from the font's own space.
- Contrast: no new colour pairs (section 10).
- Reduced motion: nothing animates in this issue; page transitions keep
  their existing tokens.

## 9. Decisions needed (architect)
- **D1. Opt-in mechanism** (Gate 1): check a reader-side setting first;
  otherwise a v3 document field (e.g. `layout: "hanukca"`) that #186/#184
  reuse. Design assumption: the **chrome and column** (banner, toggle, column
  width) follow the book level only; if page/verse levels are allowed
  (closest wins like `justify`), they affect only text rows a-c and f.
- **D2.** Theme storage key and format (suggest `reader:v1:theme`,
  `"system"|"light"|"dark"` (absent = system), guarded and validated like ADR 0027) and that it is a
  device-wide setting. Update the `tokens.css` header comment ("no toggle in
  v1") and ADR 0002 / conventions.
- **D3.** Short-last-line measurement: mechanism (e.g. `Range` client rects
  of the last line under `ResizeObserver` + `document.fonts.ready`), cost on
  long pages, and that it never shifts scroll (scroll anchoring of #123 D5).
- **D4.** No-flash theme under `script-src 'self'` with Trusted Types: e.g.
  a tiny same-origin classic script in `<head>` that sets `data-theme` before
  CSS paints.
- **D5.** Whether the hanukca tokens live in `tokens.css` (preferred) or the
  module.

## 10. Tokens
Reused (`apps/reader/src/styles/tokens.css`): `--color-bg`,
`--color-surface`, `--color-surface-2`, `--color-text`,
`--color-text-muted`, `--color-accent`, `--color-border`, `--color-focus`,
`--text-body`, `--text-body-lh`, `--text-body-ar-lh`, `--text-md`,
`--text-lg`, `--text-xl`, `--weight-strong`, `--space-2..12`,
`--size-target`, `--size-icon`, `--size-header`, `--radius-md`,
`--hairline`, `--focus-ring`, `--duration-fast`, `--easing`.

New (flagged, ADR 0002: changing tokens is a design decision):
| Token | Value | Why |
|---|---|---|
| `--measure-hk` | `35.4375rem` (567px) | Row e |
| `--hk-pad` | `4vw` | Row e |
| `--hk-word-spacing` | `0.5vmin` | Row b |
| `--hk-scale` | `1`; `1.5` at `min-width: 430px` | Row c |
| `--hk-block-gap` | `clamp(var(--space-2), 3vh, var(--space-12))` | Row d |
| `--hk-last-line-min` (constant, JS) | `0.5` | Row a fallback |

Contrast: no new colour pairs. Existing pairs (#123 design 10): muted on bg
6.3:1 light / 7.8:1 dark; muted on surface (banner line 2) 5.8:1 / 6.9:1;
accent on bg 6.1:1 / 8.8:1. The explicit theme reuses the same values.

## 11. Acceptance criteria mapping
| AC | Where |
|---|---|
| (a) full justify incl. last line | 4.1 |
| (a) short last line fallback | 4.1 (50% rule), D3 |
| (b) word spacing | 4.2 |
| (c) 150% / 100% below 430px, scales with text size | 4.3 |
| (d) viewport-relative block gap | 4.4 |
| (e) ~567px column, 4vw padding, centred | 4.5 |
| (f) parts with dash, spread | 4.6 |
| (g) centred two-line banner, section from page | 5.1 |
| (g) theme control (system/light/dark, every book), persisted, no flash | 5.2, 6, D2, D4 |
| Hebrew/RTL, Arabic, LTR | 4.7, 5.1 |
| Opt-in / existing books unchanged (except the theme control, shown everywhere) | F4, 5.2, D1 |
| Phone / tablet / desktop, no h-scroll | 4.3, 4.5, 5.1, 8 |
| Tests + design note | this file; fixtures invented |
| Sync, page count/order unchanged | F5 |

## 12. Open questions
None open. Resolved by the user on 2026-12-08: Q1 theme control in every
book (not opt-in gated); Q2 "follow system" option added (3-state, default
system); Q3 banner line 2 is left out on a page with no heading.
