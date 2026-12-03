# Design: #123 reading app verses (content schema v2)

Inputs: [`spec.md`](spec.md) (24 ACs, Gate 1 decisions of 2026-11-30),
item 7 design ([#19](../19/design.md)), 8a ([#24](../24/design.md)),
8b ([#25](../25/design.md)), `apps/reader/src/styles/tokens.css`,
`apps/reader/src/components/*`, `docs/conventions.md` (ADR 0002 tokens +
CSS Modules + logical properties, ADR 0003 `en`/`he` interface, ADR 0004
schema v1).

This design adds no new screen. It adds three block kinds to the reading
page (verse, instruction, and conditional blocks), one header control
(**Sections**), one sheet (**What to show**) and one in-page notice (the
all-hidden page). Field names below (`label`, `parts`, `firstWord`, …) are
placeholders for the architect's schema ADR; only the behaviour is fixed
here.

## 1. Users and context

| User | Goal | Context |
|---|---|---|
| Reader of a verse book (alone) | Read a psalm, prayer or poem as a printed book shows it: labels, refrain split, short instructions | Phone, often held in one hand, sometimes in a dim room or a synagogue; reads for minutes at a time; may be offline after load |
| Member of a group | Stay on the leader's page; see the parts that apply tonight | Same, plus the leader turns pages; the member doesn't control the page |
| Leader of a group | Lead the reading; see the parts that apply tonight | Same, plus codes and people on screen |
| Content author | Write one book that serves every night (conditional blocks) and reads well in both directions | Writes JSON; checks the result in the reader |

Frequency: a flag is set once per occasion (for example once on the first
night) and then left alone. Discovering that flags exist matters more than
toggling speed.

## 2. Flows

### F1. Read a verse page (happy path)
1. The reader opens a v2 book (library, link, or group join). Same entry and
   loading states as item 7; no new status screen.
2. The page shows its blocks: headings, paragraphs, verses, instructions.
   Conditional blocks whose flag is off are not rendered (no gap, no marker).
3. The reader scrolls and turns pages exactly as in item 7 (buttons, keys,
   swipe). **(goal)**

### F2. Turn a flag on (reader alone)
1. The header shows **Sections** (only for books that declare flags, 5.1).
2. The reader taps it. The **What to show** sheet opens (6.2), focus on its
   title.
3. The reader turns on "First night". The switch flips at once; the page
   behind the sheet updates at once (no Save step). **(goal)**
4. The reader taps **Done**, Close or presses Esc. Focus returns to
   **Sections**. The block the reader was looking at stays where it was
   (scroll anchoring, 4.6); new blocks above it push nothing off screen.
5. The choice is remembered on this device for this book: a reload, a new
   tab, or opening the book tomorrow shows the flag still on (AC15).
   Turning it off is the same path. **Hide all** turns every flag off.

Branches:
- 2a. Storage is unavailable (blocked or private mode): the sheet shows the
  storage line (7.2); toggles still work until the page is closed.
- 2b. A remembered flag the book no longer declares is ignored silently.
- 2c. The book declares a flag no block uses: it is still listed (the
  author's list is the source of truth).

### F3. Land on a page whose blocks are all hidden (AC17)
1. The reader turns to (or is moved by the leader to) a page where every
   block is conditional and every flag involved is off.
2. The page shows the **all-hidden notice** (6.3) in the reading column. The
   page counter and progress are unchanged: the page exists.
3. The notice names the flags that would show the page and offers one
   action: **Show "First night"** when one flag is involved (turns it on
   directly, the page fills in, **goal**), or **Choose what to show** when
   several are (opens the sheet, F2 step 2).
4. Or the reader just turns the page; nothing else is required.

### F4. In a group (leader or member) (AC15, AC19)
- Same control, same sheet, same behaviour for leader and member. Flags are
  never sent, never shown to others, and never change the page index.
- The sheet adds one line while in a group: "This choice isn't shared with
  the group." (7.2).
- The all-hidden notice adds one line while in a group: "The group may be
  reading a part you've hidden." (7.3), because the leader may have the flag
  on.
- A leader move that lands a following member on an all-hidden page behaves
  as F3 (announcement in 8.2).
- While the sheet is open the group keeps working behind it exactly as with
  the Group sheet (8a): a following member's page can change under the sheet;
  the sheet stays open.

### F5. Cancel / back
- Close (X), Esc, **Done** and a tap on the backdrop all close the sheet.
  There is nothing to cancel: every toggle already applied. Undo is toggling
  again, or **Hide all**.

## 3. Screens and components

| Component | New / reused / changed | Purpose |
|---|---|---|
| `ReadingScreen` | changed | Passes visible blocks to `PageView`; hosts the sheet |
| `ReaderHeader` | changed | New `SectionsButton` before the Group button (5.1) |
| `PageView` | changed | Filters conditional blocks; gap rule for verse runs (4.5); renders `AllHiddenNotice` when nothing is visible |
| `ContentBlock` | changed | Dispatches to `VerseBlock` and `InstructionBlock`; `paragraph` and `heading` unchanged |
| `VerseBlock` | new | Label, first-word emphasis, quote marks, two-part line, justify (4.1-4.4) |
| `InstructionBlock` | new | Instruction line (4.7) |
| `SectionsButton` | new | Header control, shows how many flags are on (5.1) |
| `WhatToShowSheet` | new | Uses the existing `Dialog` (`variant="sheet"`, `components/group/Dialog.tsx`) |
| `FlagSwitch` | new | One row: flag label + switch (6.2) |
| `AllHiddenNotice` | new | In-page notice; `StatusScreen` look at a compact size (6.3) |
| `PlainText` | reused | Flag labels in interface chrome (isolated, document `dir`/`lang`) |
| `LiveAnnouncer` | reused | Page announcement gains the all-hidden suffix (8.2) |

## 4. The reading page: block kinds

All blocks keep item 7's rules: one element per block, explicit effective
`dir`, `lang` when known, `text-align: start` unless justified, `white-space:
pre-line`, text only as React children (AC13).

### 4.1 Verse anatomy

```
LTR verse, with label:          [12] The LORD is my shepherd; I shall not want.
LTR verse, first-word emphasis: [Blessed] is the man who walks not…
LTR verse, quote marks:         “The LORD is my shepherd; I shall not want.”
LTR two-part verse:             [3] He restores my soul – he leads me in paths…
                                    (wraps here, dash stays at the end of A)

RTL verse, with label:          .אשרי האיש אשר לא הלך בעצת רשעים [א]
RTL first-word emphasis:        .הלך בעצת רשעים אשר לא האיש [אשרי]
RTL quote marks:                ”ה' רעי לא אחסר„
RTL two-part verse:             ינחני במעגלי צדק – נפשי ישובב [ג]
```
`[x]` marks text in the accent colour and strong weight. In RTL the label
and the first part are on the right (the verse's start side); the dash sits
between the halves in both directions.

Order of parts in the logical (DOM) order:
`label · space · open-mark · A · separator · B · close-mark`, where every part
except A is optional.

### 4.2 Label (AC6, AC12)
- Free text from the file, shown first, in `--color-accent` and
  `--weight-strong`. Weight is the non-colour cue (AC24): the label reads as
  distinct in greyscale and for colour-blind readers.
- Followed by one ordinary space (a real character, so copy-paste gives
  "12 The LORD…", and screen readers pause). No punctuation is added; an
  author who wants "א." or "(12)" writes it in the label.
- The label is its own bidi isolate with the verse's effective direction, so
  a numeric label ("12") in an RTL verse stays at the start and doesn't
  attach to a following English word.
- No label, no space, nothing reserved: no hanging gutter. A gutter would
  break with long free-text labels and with mixed directions on one page.
- Label line breaks collapse to spaces (single line, like titles).

### 4.3 First-word emphasis (AC7)
- Only when the effective option is on **and** the verse has no label.
- The first word of the verse text (of part A for a two-part verse): the run
  of characters up to the first whitespace. A one-word verse is fully
  emphasised. Leading punctuation stays inside the emphasised run.
- Same look as the label: `--color-accent` + `--weight-strong`.
- Purely visual: no extra element role, no announcement change.

### 4.4 Quote marks (AC8) and two-part line (AC9)
**Quote marks**
- Around the whole verse text (A, separator and B), never around the label.
- Generated by CSS (`::before`/`::after` with `open-quote`/`close-quote`), so
  they're not in the text, not copied, and not in the fingerprint. Colour
  `--color-text-muted`, regular weight.
- Glyphs by the verse's effective `lang`, set with the CSS `quotes` property
  so tests can assert them:

| `lang` | Open | Close | Note |
|---|---|---|---|
| `he`, `yi` | „ (U+201E) | ” (U+201D) | traditional Hebrew printing |
| `ar` | « (U+00AB) | » (U+00BB) | mirrored by bidi in RTL |
| anything else, or no `lang` | “ (U+201C) | ” (U+201D) | |

**Two-part line**
- Rendered `A – B`: halves in their own bidi isolates (verse direction), the
  separator between them is the text `U+00A0 U+2013 U+0020` (no-break
  space, en dash, space). The no-break space keeps the dash on the same line
  as the end of A; a narrow screen wraps after the dash, so the dash is never
  lost or alone at a line start.
- The separator is a real text node (copy gives "A – B"; screen readers
  pause or read "dash"), styled `--color-text-muted`. It's not inside either
  half's element.
- Long halves wrap normally inside the line (no column alignment, no
  hanging indent). Line breaks inside a half follow item 7's pre-line rule.

### 4.5 Justified text (AC10) and verse spacing
- When the effective option is on: `text-align: justify`,
  `text-align-last: start`, `text-justify: inter-word`, `hyphens: manual`.
  Works the same in RTL and LTR (the last line aligns to the verse's start
  side).
- Applies to verse blocks only, at every width. Instructions, headings and
  paragraphs are never justified.
- **Verse runs**: consecutive verse blocks are separated by `--space-2`
  instead of the usual `--space-4`, so a psalm reads as one stanza. Any other
  pair of neighbours keeps `--space-4`. A hidden conditional block doesn't
  count as a neighbour (spacing is decided on the visible list).

### 4.6 Conditional blocks (AC14, AC16, AC18)
- A block whose flag is off is not rendered at all: no placeholder, no gap,
  no marker (see open question U1).
- Applies to any block kind (paragraph, heading, verse, instruction).
- Toggling a flag never changes the page count, the page counter, the
  progress bar or the page index.
- **Scroll anchoring**: when blocks appear or disappear on the current page,
  the first block visible at the top of the viewport stays in place. The
  browser's `overflow-anchor` does this in Chromium and Firefox; Safari needs
  the app to restore it (architect's choice of method).

### 4.7 Instruction line (AC11)
```
LTR:  ┃ Before lighting, say:
RTL:                       :לפני ההדלקה אומרים ┃
```
- `--text-md` / `--text-md-lh` (smaller than the `--text-body` verse text),
  `--color-text-muted`, regular weight, `text-align: start`.
- A bar on the inline-start side: `border-inline-start: var(--space-1) solid
  var(--color-border)` with `padding-inline-start: var(--space-3)`. The bar
  is decorative (the size, colour and screen-reader prefix carry the meaning).
- No italics (Hebrew and Arabic have no true italic; a synthetic slant reads
  badly). No label, emphasis, quote marks or justification, whatever the
  inherited options say.
- Screen readers: a visually hidden prefix "Instruction:" in the
  **interface** language, in its own element with the interface `lang`, so
  the right voice reads it: "Instruction: Before lighting, say:". The prefix
  is `user-select: none`.
- Spacing: `--space-4` before and `--space-2` after when followed by a verse
  (it introduces what follows).

### 4.8 Mixed directions on one page (AC12)
- Every v2 element is inside its block's isolate; labels, quote marks and
  the dash follow the block's effective direction. An LTR verse in an RTL
  page has its label on the left; the quote glyphs come from its own `lang`.
- Sample content should include: an RTL page with an LTR two-part verse with
  a numeric label; an RTL label that is digits only; an LTR instruction in an
  RTL book; a verse whose part A ends in punctuation (`?`) to prove the dash
  stays between halves.

## 5. Header control

### 5.1 SectionsButton
```
Phone (< 640 px), en UI, member:
+------------------------------------------+
| [Title of the book…] 3 / 12 [≡1] [● Foll…|   wraps per 8a 4.1 when tight
+------------------------------------------+

>= 640 px, en UI:
| [Title of the book…]         3 / 12   [≡ Sections · 1]  [● Following] |
```
- Shown only when the book declares at least one flag. Otherwise nothing is
  rendered (no disabled button).
- Placed after the counter and before the Group button (Tab order: title,
  counter, Sections, Group). Present without sync too.
- Anatomy: icon (`≡` with a check, 20 px, `--size-icon` box) + label
  "Sections" + count "· 1" when one or more flags are on.
- < 640 px: icon only plus the count when > 0 (the count is a visible number,
  not a coloured dot). Accessible name always carries the full text.
- Same button style as the Group pill: `--radius-pill`, min height
  `--size-target`, `--space-3` inline padding, `--text-sm` / 600,
  `--color-text` on transparent.
- States: default; hover and active `--color-surface-2`; focus-visible
  `--focus-ring` `--color-focus` outline with 2 px offset. While its sheet is
  open: `aria-expanded="true"` (and `aria-haspopup="dialog"`).
- Accessible name: "Sections" or "Sections, 1 shown" (7.1).
- Header wrapping: title truncates first; counter, Sections and Group never
  truncate; when they don't fit, they wrap to the second row at the inline
  end (8a 4.1 rule, unchanged).

## 6. Components: specs and states

### 6.1 Verse and instruction blocks
| State | Behaviour |
|---|---|
| Default | as section 4 |
| Option off at every level | plain verse text, `text-align: start` |
| Label present + emphasis on | label shown, no emphasis (AC7) |
| Two-part, one half empty | not possible: the schema refuses it (architect); no UI state |
| Text selected | browser default; label, halves and dash selectable; quote marks not |
| 200 % zoom | wraps; nothing clipped; dash rule holds |

### 6.2 WhatToShowSheet
```
Phone (bottom sheet):                         >= 640 px: centred dialog,
+------------------------------------------+  same content, --measure-sheet
| What to show                          ✕  |
+------------------------------------------+
| Turn on the parts that apply now. Only   |
| this device changes.                     |
| This choice isn't shared with the group. |   (in a group only)
|                                          |
| First night                  Shown  [●━] |   FlagSwitch, on
| ---------------------------------------- |
| Shabbat                     Hidden  [━○] |   FlagSwitch, off
| ---------------------------------------- |
| These choices can't be saved on this     |   (storage unavailable only)
| device. They reset when you close it.    |
+------------------------------------------+
| [Hide all]                       [Done]  |   sticky footer
+------------------------------------------+
```
- Shell: existing `Dialog`, `variant="sheet"` (8a 4.4: bottom sheet < 640 px,
  dialog >= 640 px, Close X, Esc, backdrop, focus to the title on open, back
  to **Sections** on close).
- Intro and group lines: `--text-md`, `--color-text-muted`.
- Rows in the order the file declares; a `<ul>`, each row min height
  `--size-row`, hairline `--color-border` separators. Long labels wrap (never
  truncated); the switch stays at the row's inline end, top-aligned.
- Footer: **Done** (primary, `--color-accent`) at the inline end. **Hide all**
  (text button) at the inline start, shown only when at least one flag is on.
- Empty state: none (the button doesn't exist for books without flags).

**FlagSwitch** (one row)
- The whole row is the hit area; the control is a `<button role="switch"
  aria-checked>` whose accessible name is the flag label (content text, own
  isolate with the document's `dir` and `lang`).
- Visible state word before the track: "Shown" / "Hidden" (`--text-sm`,
  `--color-text-muted`, `aria-hidden="true"`, since `aria-checked` already
  says it). State is shown by the word, the thumb position and the fill:
  never colour alone.
- Track `--size-switch-w` x `--size-switch-h` (new, section 10),
  `--radius-pill`.

| State | Track | Thumb | Word |
|---|---|---|---|
| Off | `--color-bg` fill, `--hairline` `--color-text-muted` border | `--color-text-muted`, at inline start | Hidden |
| On | `--color-accent` fill | `--color-on-accent`, at inline end | Shown |
| Hover | row background `--color-surface` | | |
| Focus-visible | focus ring around the track (and row background) | | |
| Pressed | row `--color-surface-2` | | |

Thumb slides `--duration-fast` with `--easing`; instant with reduced motion.
In RTL the thumb's "on" side is the inline end (left); logical properties
only. Keyboard: Tab to each switch, Space or Enter toggles.

### 6.3 AllHiddenNotice (AC17)
```
+------------------------------------------+
| [Title…]               4 / 12  [≡1] [●…] |
+------------------------------------------+
|                                          |
|               (eye-off icon)             |
|     Nothing to show on this page         |  h2, --text-lg / 600
|  This page is only for: First night.     |  --text-md, muted
|  The group may be reading a part you've  |  (in a group only)
|  hidden.                                 |
|                                          |
|        [ Show "First night" ]            |  primary; or "Choose what to show"
|                                          |
+------------------------------------------+
| [====------------------------]           |
| [ ‹ Previous ]            [ Next › ]     |
+------------------------------------------+
```
- Lives inside the article in place of the blocks (not a full-screen
  `StatusScreen`): same visual recipe as `StatusScreen` (centred column,
  `--measure-status`, icon `--size-icon` `--color-text-muted`, heading
  `--text-lg`/600, body `--text-md` muted, `--space-4` gaps,
  `--space-12` top padding). Interface direction and language; flag labels
  are isolated with the document's `dir`/`lang` and joined with ", ".
- Flags listed: those used by this page's blocks, in the file's declared
  order.
- Action: exactly one flag involved → **Show "<label>"** turns it on directly
  (the page fills in; focus moves to the article so a screen reader starts
  at the first block). Several flags → **Choose what to show** opens the
  sheet (focus returns to the article when it closes, since the notice is
  gone if something got turned on, else to the button).
- Never takes focus on its own (a page turn keeps focus on the nav button,
  item 7); the page announcement carries the news (8.2).
- Overlays (jump prompt, keep-alive) and the banner slot work on this page as
  on any other.

## 7. Microcopy (en and he)

Style as earlier issues: short, says what to do; Hebrew uses nominal forms
for actions ("פתיחת קבוצה" style) and avoids gendered verbs. `{label}` and
`{labels}` are content text in their own isolate.

### 7.1 Header
| Key | en | he |
|---|---|---|
| `sectionsButton` | Sections | קטעים |
| `sectionsButtonOn` (visible count, >= 640 px) | Sections · {n} | קטעים · {n} |
| `sectionsButtonName` (accessible name, n > 0) | Sections, {n} shown | קטעים, מוצגים: {n} |

### 7.2 Sheet
| Key | en | he |
|---|---|---|
| `whatToShowTitle` | What to show | מה להציג |
| `whatToShowIntro` | Turn on the parts that apply now. Only this device changes. | אפשר להציג את החלקים שמתאימים עכשיו. השינוי חל רק על המכשיר הזה. |
| `whatToShowGroup` | This choice isn't shared with the group. | הבחירה הזו לא משותפת עם הקבוצה. |
| `flagShown` | Shown | מוצג |
| `flagHidden` | Hidden | מוסתר |
| `hideAll` | Hide all | הסתרת הכול |
| `done` | Done | סיום |
| `flagsNotSaved` | These choices can't be saved on this device. They reset when you close it. | אי אפשר לשמור את הבחירות במכשיר הזה. הן יתאפסו כשהדף ייסגר. |
| (close) | reuse `close`: Close | reuse `close`: סגירה |

### 7.3 All-hidden notice and announcement
| Key | en | he |
|---|---|---|
| `allHiddenHeading` | Nothing to show on this page | אין מה להציג בעמוד הזה |
| `allHiddenBody` | This page is only for: {labels}. | העמוד הזה מיועד רק עבור: {labels}. |
| `allHiddenGroup` | The group may be reading a part you've hidden. | ייתכן שהקבוצה קוראת חלק שמוסתר אצלך. |
| `allHiddenShowOne` | Show "{label}" | הצגת "{label}" |
| `allHiddenChoose` | Choose what to show | בחירה מה להציג |
| `pageAnnouncementAllHidden` | Page {n} of {total}. Nothing to show on this page. | עמוד {n} מתוך {total}. אין מה להציג בעמוד הזה. |

### 7.4 Screen-reader only
| Key | en | he |
|---|---|---|
| `instructionPrefix` | Instruction: | הוראה: |

The quote marks around `{label}` in `allHiddenShowOne` are interface
punctuation: `"` in both languages (the label is inside an isolate, so the
marks land on the correct sides).

## 8. Accessibility

### 8.1 Reading order and semantics (AC24)
- Verse: one `<p>` (no list semantics; a psalm isn't a list). Read as
  "12 The LORD is my shepherd…": label, pause (space), text. With a Hebrew
  `lang`, "א" is read by the Hebrew voice.
- Two-part: "A – B" read in order with a pause at the dash (real text). Each
  half carries the block's `lang`.
- Quote marks are CSS-generated and some screen readers skip them; that's
  acceptable (display only, AC8).
- Instruction: hidden prefix in the interface language (4.7), so it's told
  apart from verse text without relying on colour, size or the bar.
- Emphasis and label colour are additions: weight distinguishes them too;
  nothing is lost in greyscale (AC24).

### 8.2 Announcements
- Page turn to an all-hidden page: the polite region says
  `pageAnnouncementAllHidden` instead of `pageAnnouncement` (both for the
  reader's own turn and a leader move).
- Toggling a switch: no extra announcement (`aria-checked` is announced by
  the switch itself). The page changes behind a modal; nothing is read.
- Turning a flag on from the notice: focus moves to the article (6.3); no
  live message.

### 8.3 Focus and keyboard
| Element | Takes focus on appear | Focus on close |
|---|---|---|
| WhatToShowSheet | yes: its title | **Sections** button (from header); the article or notice button (from the notice, 6.3) |
| AllHiddenNotice | no | n/a |

- Arrow-key page turns are off while the sheet is open (8a rule, modal).
- Targets >= 44 x 44 px (button, rows, notice action).
- Reduced motion: no sheet slide, no thumb slide.
- 200 % zoom: header wraps (5.1), sheet scrolls with a sticky footer, verse
  lines wrap with the dash rule intact.

## 9. RTL and bidi (AC12)
| Element | Direction |
|---|---|
| Verse, its label, halves, quote marks | the block's effective `dir` |
| Instruction text | the block's effective `dir`; its hidden prefix: interface `dir`/`lang` |
| Sections button, sheet, notice | interface `dir` |
| Flag labels (sheet rows, notice body, notice button) | document `dir` and `lang`, isolated (`PlainText`) |
| Count in the button | number in its own isolate |

## 10. Visual design: tokens

### Reused (`apps/reader/src/styles/tokens.css`)
`--color-accent` (label, first word, switch on, Done), `--color-text`,
`--color-text-muted` (instruction, separator, quote marks, switch off,
notice body), `--color-on-accent`, `--color-bg`, `--color-surface`,
`--color-surface-2`, `--color-border`, `--color-focus`; `--text-body`,
`--text-md`, `--text-sm`, `--text-lg` with line heights; `--weight-strong`;
`--space-1` to `--space-12`; `--radius-pill`; `--hairline`, `--focus-ring`;
`--size-target`, `--size-icon`, `--size-row`, `--measure-status`,
`--measure-sheet`; `--duration-fast`, `--duration-sheet`, `--easing`.
Components: `Dialog` (`components/group/Dialog.tsx`), `PlainText`,
`LiveAnnouncer`, the `StatusScreen` visual recipe, the GroupButton pill
style.

### Added (flagged: changing tokens is a design decision, ADR 0002)
| Token | Value | Use |
|---|---|---|
| `--size-switch-w` | 2.75rem | switch track width |
| `--size-switch-h` | 1.5rem | switch track height; the thumb is a circle of `calc(var(--size-switch-h) - 2 * var(--space-1))` inset by `--space-1` |

No new colours.

### Contrast (existing values, WCAG relative luminance)
| Pair | Light | Dark | Need |
|---|---|---|---|
| accent / bg (label, first word: text) | 6.1:1 | 8.8:1 | 4.5:1 |
| text-muted / bg (instruction, dash, marks, notice body) | 6.3:1 | 7.8:1 | 4.5:1 |
| text-muted / surface (state word on a hovered row) | 5.8:1 | 6.9:1 | 4.5:1 |
| accent / bg (switch on track, UI) | 6.1:1 | 8.8:1 | 3:1 |
| text-muted / bg (switch off border and thumb, UI) | 6.3:1 | 7.8:1 | 3:1 |
| on-accent / accent (thumb on) | 6.1:1 | 8.8:1 | 3:1 |

The instruction bar (`--color-border`) is decorative and needs no contrast.

## 11. Acceptance criteria mapping

| AC | Where it shows up |
|---|---|
| AC1-AC5 | No UI change; "needs a newer app" screen unchanged (item 7 8) |
| AC6 | 4.1, 4.2 label |
| AC7 | 4.3 first-word emphasis |
| AC8 | 4.4 quote marks (glyph table) |
| AC9 | 4.4 two-part line, separator and wrap rule |
| AC10 | 4.5 justify |
| AC11 | 4.7 instruction line, 8.1 prefix |
| AC12 | 4.1, 4.2, 4.8, 9 |
| AC13 | 10 (tokens only), 6.2/6.3 (labels as text) |
| AC14 | 4.6 hidden blocks; 6.2 sheet lists declared flags with labels |
| AC15 | 5.1 Sections button, 6.2 sheet and switch, F2 step 5 persistence |
| AC16 | 4.6 counter/progress/index unchanged |
| AC17 | 6.3 notice, 7.3 strings, 8.2 announcement |
| AC18 | no UI (fingerprint) |
| AC19 | F4, 7.2 group line |
| AC20 | 4.8 sample content list |
| AC21 | 7 |
| AC22 | testable hooks: glyph table 4.4, separator text 4.4, prefix 4.7, switch role 6.2 |
| AC23 | n/a |
| AC24 | 4.2, 6.2 (state word), 8 |

## 12. Decisions needed (for the architect)

- **D1. Flag storage.** "Remembered on this device" means across reloads
  and tabs, so `localStorage` keyed by content ID (not ADR 0009's per-tab
  `sessionStorage`). Needs a short ADR or a note extending 0009; also what
  happens when storage throws (the sheet's `flagsNotSaved` line).
- **D2. Shared `Dialog`.** `Dialog` lives in `components/group/`; the sheet
  needs it without sync. Move it to `components/` or import across; it must
  work when the group code isn't loaded.
- **D3. Quote marks via CSS `quotes`** keyed by `:lang()` (4.4), not inserted
  text. Confirm it's testable in jsdom (else assert the class and test glyphs
  in e2e).
- **D4. Flag labels.** The design shows them with the document's `dir` and
  `lang`. If the schema lets a label carry its own `lang`/`dir`, use that.
- **D5. Scroll anchoring** on Safari (4.6).
- **D6. Two new tokens** `--size-switch-w`, `--size-switch-h` (10).
- No design-system foundation decision: ADR 0002 already covers it.

Resolved by the architect (2026-11-30, see
[`architecture.md`](architecture.md) section 2): D1 by ADR 0027
(`localStorage`, proposed); D2 `Dialog` moves to `components/Dialog.tsx`;
D3 CSS `quotes` (class asserted in jsdom, glyphs in e2e); D4 labels use the
document's `dir`/`lang` (no per-flag fields in v2); D5 manual scroll
anchoring in every browser; D6 both tokens added.

## 13. Open questions (for the user; defaults applied if unanswered)

- **U1. Partly hidden pages show no marker.** A page with some blocks
  hidden looks like a normal page (as a printed book that omits them).
  Alternative: a one-line muted marker "Hidden: First night" where the block
  would be. Default: no marker.
- **U2. Justify on phones.** Justified verses apply at every width when the
  author opts in, which can leave wide gaps on narrow phones. Alternative:
  justify only from 640 px. Default: every width (the author chose it).

Resolved by the user on 2026-11-30: **U1** no marker on partly hidden
pages; **U2** justified verses at every width (both design defaults).
