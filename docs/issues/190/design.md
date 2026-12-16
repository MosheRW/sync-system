# Design: #190 repeat counter for a whole section

Spec: [spec.md](spec.md). Stack: #183 -> #186 -> #184 -> #190 (this).
Builds on the #124 design ([../124/design.md](../124/design.md), the badge,
Reset, member badge, announcements; ADR 0032), the #183 design
([../183/design.md](../183/design.md), the `spread` layout, ADR 0036) and the
#184 design ([../184/design.md](../184/design.md), note markers and the notes
section). Tokens: `apps/reader/src/styles/tokens.css`, ADR 0002.

Gate 1 (user, 2026-12-09, final): a counted section is a **wrapper block**
(`section` with `repeat` and its own `blocks`, never crossing a page); a verse
with its own `repeat` inside a counted section is a validator error; `when`
only on the wrapper, a hidden section shows no badge but keeps its ordinal
slot; badge at the **end** of the section (confirmed here, 4.2); accessible
name = optional `label`, else the section's first heading, else "section n";
one shared ordinal space, `counts` array and cap (256) with verse counts;
badge behaviour, solo/group/leader-only counting and late joiners exactly as
#124.

This design adds no screen, no sheet and no new colour. It adds one wrapper
(`RepeatSection`) with a visible boundary rule (4.1) and a footer row that
holds the existing `RepeatCounter` (4.2). Everything about the badge itself
(look, states, pending marker, group Reset confirmation, throttled member
announcements) is reused from #124 unchanged; only the name it carries and
where it sits are new.

Example text in this file and in fixtures is invented ("Passage A, line
one..."); no liturgical or external text.

## 1. Users and context

| User | Goal | Context |
|---|---|---|
| Solo reader | Recite a multi-line passage N times and keep count | Phone in one hand; finishes a recitation at the end of the passage, taps, goes back to its start |
| Leader | Count the passage for the whole group | Reading aloud; taps at the end of each round |
| Member / late joiner | See which round the group is on, and which passage is being counted | Read-only, follows the leader |
| Content author | Mark a run of blocks on one page as recited N times; two such runs on one page | Writes JSON; sees validator errors |

The driving case (downstream Hanukca #5): **one page, two counted sections
A and B, N = 7 each**. The group recites all of A seven times, then all of B
seven times. During A the reader's eyes loop: start of A -> end of A -> tap ->
start of A. So the design must make three things findable at a glance:
where A starts, where A ends (the badge), and where B starts.

## 2. Flows

### F1. Count a section (solo) (ACs 3, 4, 5)
1. The page shows section A (several blocks, a thin rule along its inline
   start, 4.1) ending in a footer row with the badge `+ 0/7` at the inline
   end (4.2). Section B follows, with its own rule and badge `+ 0/7`.
2. The reader recites A and taps A's badge (or Enter / Space): `1/7`; polite
   announcement "{name}: 1 of 7". Reset appears in its reserved slot (4.3).
   **(goal, repeated)**
3. Seventh tap: A's badge shows the done state (check, accent fill, as #124)
   and A's rule turns accent (4.1). Announcement "{name}: done, 7 of 7".
   Further taps do nothing and say nothing.
4. The reader continues straight into B, which begins right under A's
   footer, and counts B the same way.
5. Reset (solo: immediate, no dialog) returns that section to `0/7`; focus
   moves to its badge. Counts survive page turns; a reload clears them (#124).

### F2. Leader (ACs 6, 7)
Same as F1; each tap is sent to the group at once. Reset asks first
(#124 5.2, same dialog and copy). Offline taps show the pending marker and
are sent on reconnect (#124 F4). Leader handoff swaps the badge between
interactive and read-only and keeps the count (#124 F2).

### F3. Member and late joiner (AC 6)
Read-only badge (`<span>`, #124 4.4), live updates, remote announcements
throttled to one per second, completion never dropped. A late joiner sees
every section's current count with the page, no `0/N` flash. Preview (#25):
read-only, leader's counts.

### F4. Hidden section (`when` false on the wrapper)
Nothing of the section renders: no blocks, no rule, no badge; the page gap
closes as for any hidden block. Its count is untouched and its ordinal slot
kept. If every block of the page is hidden, the existing `AllHiddenNotice`
shows (unchanged).

### F5. Notes inside a section (#184)
1. A note marker inside A's text opens the note in the page's notes section,
   which stays **after all blocks and after all section footers**, never
   inside a section.
2. "Back to the text" returns to the marker inside A. Counts are untouched;
   opening notes never counts and counting never opens notes.
3. Note numbering is unchanged: first appearance in file order, descending
   into section children in order.

### F6. Edge cases
- Section longer than the screen: the badge is at the end; the reader scrolls
  back to the start (marked by the rule's top end, 4.1). No auto-scroll after
  a tap (out of scope; see open question O2).
- A counted verse (#124) right before or after a counted section: each keeps
  its own badge; the verse's badge is beside the verse (#124 4.1), the
  section's is in its own footer row, so they don't look like one cluster.
- Section with one block: still a section (rule + footer); looks like a
  verse with the badge below instead of beside it. Acceptable; authors who
  want the #124 look use verse `repeat`.
- Rapid taps, held keys, double-tap zoom: as #124 F5.
- Invalid received counts: ignored silently, last good value kept (#124).

## 3. Components

| Component | New / changed | Purpose |
|---|---|---|
| `RepeatSection` | new | Wrapper for a counted section: group semantics (6.1), boundary rule (4.1), children rendered by the existing block dispatch, then the footer row (4.2) |
| `RepeatCounter` | changed (small) | Takes the name string as today (`verseName` prop renamed or reused for any counted item, architect); new option to **reserve the Reset slot** (4.3), used by sections |
| `ContentBlock` dispatch | changed | Renders `type: "section"` via `RepeatSection`; children through the same dispatch (verse, paragraph, heading, instruction, whichever the ADR allows) |
| `LiveAnnouncer`, `ConfirmDialog`, `PlainText`, note components | reused | Unchanged |

## 4. Layout

### 4.1 Section boundary: a hanging rule (recommended)

Yes, the boundary is indicated: a thin vertical rule along the section's
inline start, placed **in the column's padding gutter**, so the text inside a
section keeps exactly the width and edges of every other block (important for
`spread`, where justified edges of neighbouring blocks must line up).

```
LTR, standard layout, page with sections A and B (N = 7 each):

     Heading of the page
  |  Passage A, line one, invented text for
  |  the example.
  |  Passage A, line two.
  |                                    [ + 3/7 ] [ ↺ ]
                                            (page block gap)
  |  Passage B, line one, invented text.
  |  Passage B, line two.
  |                                    [ + 0/7 ] [   ]   <- Reset slot reserved
     ──────────────────────────────
     Notes (#184), after everything

  ^ rule in the gutter: 2 px, centred in the column's inline padding
```

- Rule: `--focus-ring` (2 px) wide, colour `--color-text-muted` (6.3:1 light,
  7.8:1 dark on `--color-bg`; meets 3:1 for a graphic that carries meaning),
  rounded ends (`--radius-pill`). It runs from the top of the section's first
  block to the bottom of its footer row, so the badge is visibly inside the
  bracket it counts.
- Position: centred in the column's inline-start padding: offset
  `calc(var(--space-4) / 2)` in the standard column, `calc(var(--spread-pad) / 2)`
  in the spread column. It never needs more room than the padding, so no
  horizontal scroll at 320 px, at 200 % zoom or with large text (the offset
  follows the same unit as the padding it lives in).
- Done: the rule turns `--color-accent` (6.1:1 / 8.8:1). Supplementary only;
  the badge's check carries "done" without colour.
- Two consecutive sections: each has its own rule; the page block gap between
  A's footer and B's first block breaks the line, so they read as two
  brackets. A non-section block between them has no rule.
- No background tint, no box, no indent: a box would fight the spread
  layout's full-width justification and look like a callout; an indent would
  break edge alignment.
- Pure decoration in the DOM (border or pseudo-element), `aria-hidden` by
  nature; the meaning is in the group name (6.1) and the badge.
- No start label (`×7`) at the top: one count indicator per section (spec).
  The rule's top end marks the start.

Alternative considered (not recommended): no visual boundary at all, as in
the reference book. With A and B adjacent, the only cue for "where does A
start again" would be the heading or memory; the footer row would be the only
separator. Cheap to fall back to if the user dislikes the rule (one CSS rule).

### 4.2 Badge placement: end of the section, own footer row (confirmed)

- The cluster (`RepeatCounter`) sits in a **footer row after the section's
  last block**, aligned to the **inline end** (right in LTR, left in RTL).
- Why the end: a round finishes there and the tap marks "round done"; in the
  spread layout the last justified line ends exactly at the inline-end edge,
  so the eye and thumb are already there. Why its own row, not beside the
  last block as #124 does for a verse: the last block keeps its full width
  (no narrower, differently justified last paragraph), and the badge reads
  as belonging to the whole passage, not to its last line.
- Gap above the footer row: the verse-run gap (`var(--verse-run-gap,
  var(--space-2))`, so `spread-block-gap / 3` in spread) so it sticks to its
  section; gap below: the normal page block gap.
- Blocks inside a section keep the gaps they would have outside it (same
  page block gap, same verse-run gap between consecutive verses). The gap
  between a block outside and the first block inside is always the full page
  block gap (the boundary).
- Spread layout: children get the spread rules exactly as outside a section
  (justify, word spacing, 150 % scale); the badge and Reset keep their
  unscaled #124 size (as #183 4.3 states for the counter).

```
RTL (Hebrew interface and content), spread layout, phone:

  ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─
  שורה ראשונה של קטע א טקסט לדוגמה   |
  ושורה שנייה של אותו קטע לדוגמה      |
  [ ↺ ] [ 3/7 + ]                     |
                                (gap)
  שורה ראשונה של קטע ב טקסט לדוגמה   |
  [   ] [ 0/7 + ]                     |

  rule on the right (inline start), cluster on the left (inline end);
  fraction is an LTR isolate: always 3/7.
```

(Hebrew lines above are invented placeholder text.)

### 4.3 Reset slot reserved (sections only)

In #124 the cluster is [badge][Reset] and Reset appears after the first
tap. At the inline end of a footer row that would push the badge inward by
one target width at the first tap, under the reader's thumb, and put Reset
where the badge was. For sections the Reset slot is therefore **reserved**
while the user may count (solo, leader): at `0/N` it takes its space but is
not rendered visibly (`visibility: hidden`, not in the tab order or the
accessibility tree). The badge never moves. Members have no Reset and no
reserved slot. On leader handoff the badge shifts by one slot; acceptable
(rare, announced by the existing handoff UI).

Gap between badge and Reset stays `--space-3` (#124 4.3).

### 4.4 Narrow and zoom
The footer row is a wrapping flex row; at 200 % zoom Reset may wrap under
the badge (still at the inline end). Nothing overlaps, no horizontal scroll.

## 5. States

| Element | States |
|---|---|
| Section | visible (counting); visible (done: accent rule); hidden by `when` (nothing rendered); on a page with all blocks hidden (`AllHiddenNotice`) |
| Badge | as #124: idle `0/N`, counting, done (`aria-disabled`), pending (leader offline), read-only (member), read-only done |
| Reset | reserved (0, interactive modes), shown (c > 0), absent (member) |
| Loading / unknown position | no badge until the position is known (#124) |
| Error | none in the reader (invalid counts ignored); authoring errors are validator messages (architect) |

## 6. Accessibility

### 6.1 Semantics and name
- `RepeatSection` is a `<div role="group">` named by the section name:
  `aria-labelledby` the first heading when the name comes from it, else
  `aria-label` = `label` or "section n". Not a `<section>`/region: two or
  more landmarks per page would clutter landmark navigation.
- **Section name** (`{name}` below, filling the `{verse}` slot of the #124
  strings): the `label` (plain text, in a bidi isolate with the content's
  `dir`/`lang`), else the plain text of the section's first heading block
  (emphasis markers and note markers removed, #186/#184), else
  `repeatSectionN` "section {n}" where n = the section's order among the
  **counted sections on this page, hidden ones included** (stable across
  members whatever their flags, like note numbers in #184).
- `label` is never visible; it exists for the name only. A visible title is a
  heading block inside the section.
- DOM order: section blocks, then the footer row, so a screen reader reads
  the passage, then "Repeat counter, {name}: 3 of 7...". Badge names, Reset
  name and member sentence exactly as #124 8.1 with `{name}`.

### 6.2 Keyboard and focus
- Tab order: note markers inside A (text order), A's badge, A's Reset (if
  shown), then B's markers, B's badge, B's Reset, then the notes section.
- Focus stays on the badge after a tap and at done; after Reset it moves to
  the badge (#124 8.3). The reserved slot is never focusable.

### 6.3 Announcements
Reused #124 keys with `{verse}` = section name. Remote throttle and
completion rule unchanged. No announcement on join/reconnect.

### 6.4 Motion, contrast, colour
- No animation beyond #124's done fill change; the rule's colour change is
  instant (`--duration-fast` at most; instant under reduced motion).
- Not colour alone: done = check icon + fill; the rule colour is extra.
- Contrast: only existing pairs (muted/bg, accent/bg; #124 10).

## 7. Microcopy

New key only for the fallback name; every other string is #124's.

| Key | en | he |
|---|---|---|
| `repeatSectionN` | section {n} | קטע {n} |

Note: the header's flags control is already called "Sections" / "קטעים"
(#123, `sectionsButton`). The fallback appears only inside the counter's
name ("Repeat counter, section 2: 3 of 7"), so confusion is limited; see O1.

## 8. Tokens
Reused only: `--focus-ring` (rule width), `--color-text-muted`,
`--color-accent`, `--radius-pill`, `--space-2/3/4`, `--spread-pad`,
`--verse-run-gap`/`--page-block-gap` (#183 custom properties), plus all
#124 badge tokens. **No new token, no new colour.**

## 9. Acceptance criteria mapping

| AC | Where it shows up |
|---|---|
| Content marks a section N times | No UI; author-facing validator errors (architect). Rendering: 3, 4.1 |
| Several sections per page, own N and count | F1, 4.1 (two brackets), 4.2 (one footer each) |
| One badge `c/N`, #124 behaviour | 4.2, 4.3, 5 (reused `RepeatCounter`) |
| Accessible name from the section, keyboard operable | 6.1, 6.2, 7 |
| Solo in memory, survives page turns | F1 step 5 |
| Group leader-only, members/late joiners, offline | F2, F3 |
| `keepFinished` on section taps | No UI (architect, ADR 0039) |
| Shared ordinal space, cap, payload | No UI; 6.1 "section n" numbering is display only |
| Schema v3, validator errors | No reader UI; CLI/validator wording (architect) |
| Older readers refuse | Existing `unsupported-schema` / `different-version` screens, unchanged |
| Verse `repeat` inside forbidden, `when`, hidden | F4, F6; validator (architect) |
| No server change | n/a |
| Docs, fixtures invented | Example text here is invented; fixtures likewise |

## 10. Decisions needed (for the architect)
- **No design-system decision**; ADR 0002 stands, no new tokens.
- **D1. Rule implementation** in the gutter: e.g. `position: relative` on
  the wrapper and a `::before` at `inset-inline-start: calc(-1 * offset)`,
  with `--section-rule-offset` set by the standard and spread column rules.
  Check nothing between `.article` and the wrapper clips overflow (page
  transition frames).
- **D2. Gap rules**: `.page > * + *` applies to the wrapper; the same gap
  rules must apply between the wrapper's children (and verse-run rules work
  between siblings inside it). The footer row uses the verse-run gap.
- **D3. `layout` on the wrapper**: whether a `section` may carry `layout`
  (ADR 0036, closest wins). Design assumption: it may not; children inherit
  from the page as if the wrapper weren't there.
- **D4. Allowed child block types** (verse, paragraph, heading,
  instruction?) and whether a heading-first fallback name uses the first
  heading anywhere in the section or only when it is the first block. Design
  prefers "first heading block in the section".
- **D5. `RepeatCounter` API**: generic item name prop and the reserved Reset
  slot option (4.3); verse counters keep today's behaviour.
- **D6. Validator messages** for authors (bad N, empty section, nested
  section, verse `repeat` inside, `when` on a child): short, name the page and
  block index, CLI English as today.

## 11. Open questions (defaults applied; non-blocking, the user may veto at Gate 2)
- **O1. Fallback word.** "section {n}" / "קטע {n}" as decided at Gate 1,
  although "Sections"/"קטעים" already names the flags control. Alternative:
  "passage {n}" / "פסקה {n}". Default: keep the Gate 1 wording.
- **O2. No jump back after a tap.** After a non-final tap the view stays put;
  the reader scrolls to the section start. A "scroll to the section start
  after each tap" option is out of scope (would move the page under a group
  member's eyes). Default: none.
- **O3. Boundary rule.** Recommended hanging rule (4.1). Alternative: no
  visual boundary (closer to the reference book). Default: the rule.
- **O4. Reserved Reset slot** for sections only (4.3); #124 verse counters
  unchanged. Default as stated.
