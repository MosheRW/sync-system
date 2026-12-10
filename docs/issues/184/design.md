# Design: #184 notes linked from the page text, leader-synced

Spec: [spec.md](spec.md). Stack: #183 -> #186 -> #184 (this).
Builds on [../186/design.md](../186/design.md) (inline parser, emphasis),
[../183/design.md](../183/design.md) (hanukca layout), #124 design (leader
state on the position) and #25 design 2.3-2.4 (banner slot).

Gate 1 (user, 2026-12-08): note text allows bold/italic, no markers inside
notes; a note referenced twice keeps one number; limits 20 notes/page, 80
chars title, 2000 chars text (architect confirms); unknown marker id renders
literally; changing page resets all notes to collapsed. Several notes may be
open; marker tap opens + scrolls; "back" returns to the marker; leader
open/close forces the state for all, members may toggle locally until the
leader's next change of that note; late joiners see the current state.

## 1. Users and context
- **Member** follows the leader on a phone; mostly listens/reads along,
  occasionally peeks at a note. Must notice when the leader opens a note,
  without being yanked away from where they are reading.
- **Leader** opens a note to read it aloud; needs to know that opening a
  note opens it for everyone.
- **Solo reader**: notes are plain local disclosures.
- **Author**: writes `[^id]` in text and a `notes` list per page.

## 2. Flows
### F1. Open a note from the text (anyone)
1. Reader taps marker "2" in a verse.
2. Note 2 expands; the view scrolls so its title sits under the sticky
   header (instant with reduced motion); focus moves to the note's title
   button. **Goal reached.**
3. Reader taps "Back to the text": the view scrolls back to that marker and
   focus returns to it. The note stays open.
- Solo / member: the change is local. Leader: it is sent to the group (F3).

### F2. Open/close from the notes section
1. Reader presses a note title (Enter/Space or tap): it toggles. Same
   local/leader rule as F1. Focus stays on the title button.

### F3. Leader opens or closes a note (member side)
1. Leader toggles note 2 (title or marker).
2. On every member screen note 2 takes the leader's state, even if the
   member had set it locally (their "Only on your screen" tag disappears).
3. The member is told (5.4): the row glows briefly; a polite announcement
   "The leader opened note 2: {title}"; if the row is out of view and it
   was opened, a banner offers "Show". The member's scroll position never
   moves by itself.
4. Member presses "Show": same as F1 step 2 (scroll + focus).

### F4. Member diverges locally
1. Member opens or closes a note on their own (F1/F2).
2. That row shows "Only on your screen" until the leader's next open/close
   of *that* note (F3 step 2) or a page change.

### F5. Page change
1. Leader (or solo reader) turns the page: every note on the new page is
   collapsed, for everyone, and every local tag is cleared. Coming back to
   a page also starts collapsed.

### F6. Late join / reconnect
1. Late join: notes take the leader's current state at once, silently
   (no glow, no banner, no announcement beyond the existing page
   announcement). On reconnect, notes the leader changed while the member
   was away take the leader's state, glow and are announced once (user
   decision 2026-12-10, "Glow + announce", #184 Q3, pinned by #206).
2. Reconnect with local changes: a note keeps the member's local state
   unless the leader changed that note while the member was away (D3).

### F7. Connection lost (member)
Notes stay as they are and remain locally toggleable; the existing
connection status is the only indicator. F6 applies on return.

### F8. Edge cases
- Unknown `[^id]` in text: shown as literal text `[^id]`, not a link.
- A note referenced twice: both markers show the same number; "back"
  returns to the marker last used to open it, else to the first visible
  marker.
- Note never referenced: listed after the referenced notes, numbered on;
  no back link.
- All markers of a note hidden by flags (`when`): the note is still listed;
  no back link.
- Every block hidden (AllHiddenNotice): the notes section still shows.

## 3. Components
| Component | Status | Notes |
|---|---|---|
| `NoteMarker` | new | Inline link in text (4.1) |
| `NotesSection` | new | After the page's blocks (4.2) |
| `NoteItem` | new | Disclosure: title button + region + back link (4.3) |
| Banner slot | reused, new lowest-priority info banner | "Leader opened a note" (5.4) |
| `LiveAnnouncer` | reused | Polite announcements |
| Inline renderer (#186) | reused | Note text emphasis; `[^id]` token -> `NoteMarker` |

## 4. Layout and anatomy

### 4.1 NoteMarker
- Superscript number after the word it follows (author writes it without a
  space): `font-size: 0.75em`, `--weight-strong`, `--color-accent`, raised
  with `position: relative; inset-block-start: -0.45em; line-height: 0` so
  lines keep their height (justified and hanukca text included).
- Digits are Western, in an LTR isolate (`<bdi dir="ltr">`), like the page
  counter.
- Hit area padded with `padding-inline: 0.15em` (an inline target in a
  sentence, WCAG 2.5.8 inline exception; still larger than the glyph).
- `user-select: none`: copying a verse does not copy the numbers.
- States: default; hover underline; focus-visible global ring;
  active (pressed) `--color-accent-hover`. No disabled state.
- Numbering: order of **first appearance in the page's blocks in file
  order**, counting hidden blocks too, so every member sees the same number
  whatever their flags (the leader can say "note 3").

### 4.2 NotesSection: placement
Default layout:
```
| ...last block of the page...             |
|                                          |  --space-8
|------------------------------------------|  hairline --color-border
| Notes                                    |  text-md, bold, muted
| Opening or closing a note here does it   |  leader in a group only,
| for everyone.                            |  text-sm, muted
| [1] Title one                          v |
| [2] Title two         Only on your screen|
|     Note text, start-aligned...          |
|     <- Back to the text                  |
| [3] Title three                        v |
```
- Inside the reading column (`.article`), after `.page`'s blocks, part of
  the page frame (it animates with the page), same measure.
- **Hanukca layout (#183):** same place, inside the ~567px column; gap
  above = `var(--hk-block-gap)` instead of `--space-8`; note titles and
  text are **not** scaled by `--hk-scale`, not justified and get no
  `--hk-word-spacing` (they are explanation, not text read aloud).
- No section when the page has no notes.
- Section heading: `h2` "Notes", `--text-md`, `--weight-strong`,
  `--color-text-muted`; `section` labelled by it.

### 4.3 NoteItem (disclosure)
- Title row = one `<button aria-expanded aria-controls>` inside an `h3`,
  full column width, `min-block-size: var(--size-target)`,
  `padding-block: var(--space-2)`, `--radius-md`. Content: number (accent,
  bold, LTR isolate) + title (`PlainText`, `--text-md`, bold, the page's
  `dir`/`lang`) + chevron at the inline end (down closed, up open; no
  mirroring needed).
- "Only on your screen" tag (members only, 4.4): `--text-sm`, muted, on the
  title row's inline end before the chevron; wraps under the title when
  narrow. Linked to the button by `aria-describedby`.
- Region (`role="region"`, `aria-labelledby` = the title button): note text
  with #186 emphasis, `--text-body` / `--text-body-lh`, `text-align: start`,
  `white-space: pre-line`, `padding-inline-start` aligned with the title
  text; then the back link.
- Back link: `--text-sm`, accent, arrow icon pointing to the inline start
  (mirrored in RTL), text "Back to the text", min target height
  `--size-target`. Omitted when there is no visible marker.
- Expand/collapse: height animation `--duration-fast` `--easing`;
  `prefers-reduced-motion` -> instant (tokens already go to 0ms).
- States: closed; open; hover (`--color-surface-2`); focus-visible ring;
  leader-changed glow (4.4); local tag. No disabled state (members may
  always toggle).
- Scroll target: the title button with `scroll-margin-block-start` = sticky
  header + banner height (`--header-block-size`) + `--space-4`.

### 4.4 How a member sees leader changes (subtle, accessible)
- **Glow:** the row's background shows `--color-accent-subtle` for 2 s,
  then returns to transparent over `--duration-page` (instant with reduced
  motion; colour change only, no movement). Applies to open and close.
- **Announcement** (polite, existing `LiveAnnouncer`): "The leader opened
  note {n}: {title}." / "The leader closed note {n}: {title}." Rapid toggles
  of the same note within 1 s announce only the final state.
- **Off-screen open:** if the note row is not in the viewport when the
  leader opens it, the banner slot shows an info notice (lowest priority,
  auto-hide 15 s like other info banners, dismissible): "The leader opened a
  note: {title}" with a "Show" button. Its `role="status"` replaces the
  separate announcement for that event (one announcement per event). A newer
  leader open replaces it; it goes on page change, when the note comes into
  view, or when the leader closes that note.
- **Leader** sees none of these; instead the caption under "Notes"
  (leader in a group only).
- **Divergence:** "Only on your screen" tag while a member's local state
  differs from the leader's.

## 5. States summary
| Component | States |
|---|---|
| NoteMarker | default, hover, focus, active; unknown id (literal text) |
| NotesSection | absent (no notes); solo; member; leader (caption); all blocks hidden |
| NoteItem | closed, open, focus, hover, glow, local tag, no back link |
| Banner | shown, auto-hidden, dismissed, replaced, removed on page change |
| Group | live; reconnecting (unchanged status UI); late join (silent apply) |

## 6. Microcopy
| Key | en | he |
|---|---|---|
| section heading | Notes | הערות |
| leader caption | Opening or closing a note here does it for everyone. | פתיחה או סגירה של הערה כאן חלה על כולם. |
| local tag | Only on your screen | רק אצלך |
| back link | Back to the text | חזרה לטקסט |
| marker accessible name | Note {n}: {title} | הערה {n}: {title} |
| announce open | The leader opened note {n}: {title}. | המוביל פתח את הערה {n}: {title}. |
| announce close | The leader closed note {n}: {title}. | המוביל סגר את הערה {n}: {title}. |
| banner | The leader opened a note: {title} | המוביל פתח הערה: {title} |
| banner action | Show | הצגה |
Titles inside strings are `PlainText` isolates (content direction).

## 7. Accessibility
- Disclosure pattern: button with `aria-expanded` + `aria-controls`;
  region labelled by the title; Enter/Space toggle (native button).
- Marker: a link with accessible name "Note {n}: {title}"; activating it
  opens the note, scrolls, focuses the title button.
- Tab order: markers in text order, then (after the page's other controls
  in the column) note title buttons in number order; back link after the
  open note's text.
- Back link returns focus to the marker (F1, F8 rule).
- Announcements polite; one per event (4.4); none on late join.
- Reduced motion: expand/collapse and scroll instant (`behavior: 'auto'`).
- Not colour alone: chevron direction shows state; the local tag is text;
  the glow is supplementary to the announcement.
- RTL/LTR: logical properties; back arrow mirrored; numbers in LTR isolates;
  no horizontal scroll at 320px (titles wrap).
- Touch: title rows and back link >= 44px high.

## 8. Tokens
Reused: `--color-accent`, `--color-accent-hover`, `--color-accent-subtle`,
`--color-text-muted`, `--color-surface-2`, `--color-border`,
`--text-sm`, `--text-md`, `--text-body`, `--text-body-lh`,
`--weight-strong`, `--space-2/4/8`, `--size-target`, `--radius-md`,
`--hairline`, `--duration-fast`, `--duration-page`, `--easing`,
`--header-block-size`, and from #183 `--hk-block-gap`. No new tokens.
Contrast (existing, #123 design 10): accent/bg 6.1:1 light, 8.8:1 dark;
muted/bg 6.3:1 / 7.8:1. New pairs on the glow (computed, WCAG relative
luminance): muted on accent-subtle 5.5:1 light / 6.1:1 dark; accent on
accent-subtle 5.3:1 / 6.9:1; all >= 4.5:1.

## 9. Decisions needed (architect)
- **D1.** Position-state encoding of open notes (per ADR 0032 pattern;
  books without notes keep today's bytes).
- **D2.** Marker `href`: a fragment link for semantics without changing
  the app's URL/history (prevent default, or no hash routing impact).
- **D3.** Reconnect rule: compare the leader's state with the last leader
  state the member saw; apply only notes the leader changed meanwhile.
- **D4.** Leader preview mode (#25): are note toggles while previewing
  local only? Design assumption: yes (nothing is sent while previewing).
- **D5.** Banner slot: new lowest-priority info row with an action button
  (NoticeBar currently has only Dismiss).

## 10. Acceptance criteria mapping
| AC | Where |
|---|---|
| v3 `notes`, validation, older readers refuse | data (architect); F8 literal unknown id |
| Note text emphasis, no markers inside | 4.3 (#186 renderer); markers in note text literal |
| Numbered marker, unknown id literal | 4.1, F8 |
| Section, collapsed on first display | 4.2, F5 |
| Marker opens + scrolls; back; several open | F1, 4.3 |
| Leader applies to all; local until next leader change | F3, F4, 4.4 |
| Late join / reconnect | F6, D3 |
| Position channel, backward compatible | D1 |
| Per page, reset on page change | F5 |
| Accessibility | 7 |
| Reduced motion | 4.3, 7 |
| RTL/LTR, no h-scroll | 4.1, 7 |
| Tests, ADR, docs | this file |
| Page count/order unchanged | F5 |

## 11. Open questions
- none blocking. Defaults chosen here that the user may want to revisit:
  the off-screen "Show" banner (4.4) and numbering that counts markers in
  flag-hidden blocks (4.1).
