# Design: #124 repeat counter badge

Inputs: [`spec.md`](spec.md) (22 ACs; Gate 1 approved 2026-12-03, all
recommendations), [#123 design](../123/design.md) (verse block, tokens,
`Dialog`, `LiveAnnouncer`), `apps/reader/src/styles/tokens.css`,
`apps/reader/src/components/{VerseBlock,ContentBlock,ConfirmDialog}`,
ADR 0002 (tokens, CSS Modules, logical properties), ADR 0003 (`en`/`he`).

This design adds no screen and no sheet. It adds one control to the verse
block (the badge), one small reset control beside it, and the announcements
that go with them. Content field: the optional verse attribute `repeat`
(integer 2 to 1000, schema v2). Wire shape is the architect's.

Sample text (sample book and tests): Psalm 136, public domain only. Mark
the refrain line as one verse with a `repeat` count (the engineer picks N,
for example 3, to keep the demo short). No other source text and nothing from
any external text service.

## 1. Users and context

| User | Goal | Context |
|---|---|---|
| Solo reader | Keep count of a verse said several times | Phone in one hand, eyes on the text, maybe dim room; taps without looking |
| Leader | Count for the whole group; keep the group together | Reading aloud; counts while speaking; may lose connection |
| Member | See where the group is in the repetition | Following the leader's page; cannot count; wants no accidental taps |
| Late joiner / reconnecting member | See the current count at once | Arrives mid-verse |

Frequency: a counted verse is tapped N times in a row, one tap per
recitation, then not touched again (up to 1000 taps for one verse in the
extreme). Taps must be cheap, must not misfire, and must never scroll or zoom
the page.

## 2. Flows

### F1. Count (solo reader) (AC3-AC7)
1. The page shows a verse with a badge `0/7` at its inline end (4.1).
2. The reader taps the badge (or Enter or Space). The count goes to `1/7`;
   a polite announcement says "1 of 7" (8.2). **(goal, repeated)**
3. At the seventh tap the badge becomes the done state `7/7` with a check
   (4.2) and the announcement says "Done, 7 of 7". Further taps do nothing and
   say nothing.
4. The reader taps **Reset** (next to the badge, 4.3). The count returns to 0
   at once, no confirmation (solo, nobody else is affected). The announcement
   says "Reset to 0 of 7". Focus stays on Reset's place: because Reset
   disappears at 0, focus moves to the badge.
5. Turning pages and coming back keeps the counts of this session (AC7).
   A reload clears them (AC5): no storage, no message about it.

### F2. Count (leader in a group) (AC8, AC14, AC15)
- Same as F1. Each tap updates the leader's badge at once and is sent to the
  group; every member's badge shows the same `c/N` without a page turn.
- Reset in a group asks first (5.2): it clears the count for everyone.
- Vice-leader: interactive only if the app already gives the vice-leader
  leader powers over the position; otherwise a member (F3).
- Leader handoff (give or take back): the old leader's badge becomes
  read-only (F3), the new leader's becomes interactive; both keep the same
  count (AC14). If focus was on the badge being replaced, focus moves to the
  reading article (the "now leading" dialog and banners already carry the
  news, #24).

### F3. Watch (member) (AC8, AC9, AC13)
1. The badge shows the leader's count and cannot be tapped (4.4).
   No button, no hover or press state, not in the Tab order of controls; it
   is read as text.
2. When the leader counts, the number changes in place. A screen reader hears
   at most one update per second (8.2).
3. A late joiner or a reconnecting member gets the current counts with the
   current page (AC9); no `0/7` flash first: the badge renders only when the
   position (page and counts) is known, as the page itself does.
4. While in private preview (#25): the member sees the badges of the verses
   on the page they previewed with the leader's current counts, read-only as
   always. Preview changes nothing (AC13).

### F4. Connection lost (AC15)
- **Member:** badge keeps the last known count. The header's existing
  connection indication carries the state; the badge adds nothing and stays
  readable (no fading, no strike).
- **Leader:** taps still count on the leader's screen. While at least one
  change is not yet delivered, the badge shows the pending marker (5.1). The
  latest counts are sent when the connection returns; the marker disappears
  when they are acknowledged. No error dialog and no blocking.

### F5. Edge cases
- Rapid taps: each tap counts; the count stops at N (AC16). The button never
  shows a delay.
- Held key (Space or Enter auto-repeat): ignored after the first press
  (`event.repeat`), so a held key doesn't run to N.
- Double-tap zoom on a phone: disabled on the badge (`touch-action:
  manipulation`), so fast taps are taps.
- A received count that is invalid (AC10) is ignored; the badge keeps its
  last good value. No message.
- A verse with `repeat` on a page that is hidden by a flag (#123): no badge
  (the block isn't rendered); the count is untouched.

## 3. Components

| Component | New / changed | Purpose |
|---|---|---|
| `VerseBlock` (or `ContentBlock` dispatch) | changed | Wraps the `<p>` and the counter in a `VerseRow` when the verse has `repeat`; verses without it render exactly as in #123 |
| `RepeatCounter` | new | The badge and Reset, in one cluster; props: `count`, `total`, `mode` (`solo`, `leader`, `member`), `pending`, `verseName` |
| `LiveAnnouncer` | reused | New messages (8.2), remote ones throttled |
| `ConfirmDialog` | reused | Reset in a group (5.2) |
| `PlainText` | reused | The verse label inside names, isolated |

`RepeatCounter` has no knowledge of the transport: it receives the count and
an `onCount` / `onReset` (absent for members).

## 4. Layout

### 4.1 Placement

```
LTR, wide enough (>= ~28 rem of free width):

  [12] The LORD is my shepherd; I shall not   [ + 3/7 ]  [ ↺ ]
       want.                                     badge    reset
                                         (reset only when c > 0 and allowed)

RTL (mirrored by logical properties):

  [ ↺ ]  [ 3/7 + ]   .לא אחסר ה' רעי ,אשרי [12]

Narrow (the verse needs the line, badge wraps below, at the inline start):

  [12] The LORD is my shepherd; I shall
       not want.
  [ + 3/7 ] [ ↺ ]
```

- `VerseRow`: `display: flex; flex-wrap: wrap; align-items: start;
  column-gap: var(--space-3); row-gap: var(--space-2)`. The verse `<p>` is
  `flex: 1 1 16rem` (grows, so justified text keeps the full width when the
  badge wraps); the cluster is `flex: none`. No media query: the wrap decides.
- The cluster is on the inline end (right in LTR, left in RTL) when it fits,
  and on its own row at the inline start when it doesn't.
- The badge is a sibling of the verse `<p>`, never inside it, so the verse
  text, label, quote marks and copy-paste are unchanged (copy of the verse
  doesn't include `3/7`).
- Direction: the cluster takes the **interface** direction for its own layout
  order, the verse takes its own `dir`. Inside the badge the fraction is its
  own isolate with `dir="ltr"` so it reads `3/7` in Hebrew too (never `7/3`).
  Digits are Western (0-9) in both languages.
- Verse runs: the row keeps the verse run spacing of #123 (4.5: `--space-2`
  between consecutive verse blocks). A counted verse between plain verses
  doesn't change the gap.
- Two or more counted verses on a page: each has its own cluster; nothing
  aligns between them.
- Justified verses (#123 4.5): the `<p>` stays justified; the cluster is
  outside it.

### 4.2 Badge (interactive: solo, leader)

```
 idle      [ +  0/7 ]    --color-surface fill,
 counting  [ +  3/7 ]    --hairline --color-border, text --color-text
 done      [ ✓  7/7 ]    --color-accent fill, --color-on-accent text
```
- A `<button type="button">`. Min height and min width `--size-target`
  (44 px); padding-inline `--space-3`; radius `--radius-pill`; text
  `--text-md` / `--weight-strong`, `font-variant-numeric: tabular-nums` so the
  width doesn't jump as digits change.
- Content: icon (20 px inside the `--size-icon` box: plus while counting,
  check when done; `aria-hidden`), then the fraction `c/N`. With 3-digit
  numbers (`1000/1000`) the pill grows in width; it never truncates and never
  shrinks below its content.
- The icon is the non-colour cue: plus means "tap to add", check means done
  (AC17: no information by colour alone). Done also changes the fill, but the
  check and the strong weight say it without colour.

| State | Look |
|---|---|
| Idle / counting | `--color-surface` fill, `--hairline` `--color-border`, `--color-text` |
| Hover | `--color-surface-2` fill |
| Pressed | `--color-surface-2` fill, border `--color-text-muted` (instant) |
| Focus-visible | `--focus-ring` `--color-focus`, 2 px offset (as every control) |
| Done | `--color-accent` fill and border, `--color-on-accent` text, check icon; `aria-disabled="true"` (see below); hover = `--color-accent-hover` |
| Pending (leader, undelivered) | adds the marker (5.1) |

- **Done is `aria-disabled`, not `disabled`.** A disabled button drops focus
  and screen-reader context at the moment the count completes. It stays
  focusable; activating it does nothing and announces nothing.
- Colour change on count: none beyond the digits changing (the change itself is
  the feedback). Transition on background `--duration-fast` `--easing` (idle
  to done only); instant with reduced motion (8.4).

### 4.3 Reset control (leader and solo only)

```
 [ ↺ ]      icon button, 44 x 44, --radius-pill, transparent,
            --hairline --color-border, icon --color-text-muted
```
- Shown only when `c > 0` and the user may count. At 0 it is not rendered (a
  reset with nothing to reset is noise, and it can't be tapped by mistake).
- To the inline end of the badge with `--space-3` between (a deliberate gap:
  the two are tapped in rapid succession and in the same place, and Reset
  must not be hit by a late tap). Both are 44 px tall.
- A text-free icon button: accessible name "Reset counter, {verse}"; a
  visible tooltip is not used (touch). The icon is the standard counter-
  clockwise arrow (not a trash can: nothing is deleted from the book).
- States as the badge's (hover `--color-surface-2`, focus ring); icon
  `--color-text-muted` on `--color-bg`/`--color-surface` is 6.3:1 or better
  in both themes (see 9).
- Tab order: badge, then Reset.
- At 200 % zoom or a very narrow column the cluster wraps below the verse
  (4.1) and Reset can wrap to its own line; nothing overlaps.

### 4.4 Read-only badge (member)

```
 [ 3/7 ]     transparent, solid --hairline --color-border,
             text --color-text (readable at a glance)
```
- A `<span>`, not a button: same size, shape and typography as the badge so
  the layout doesn't shift on leader handoff, but **no plus icon, no fill,
  no hover or press state, `cursor: default`**. Transparent background, hairline
  `--color-border`, text `--color-text`.
- Done (read-only): same accent fill and check as 4.2, no hover. The check
  glyph and fill make the done state visible without being a control.
- Members have no Reset.
- Contains a visually hidden sentence (8.1) so a screen reader gets the full
  meaning; the visible `3/7` is `aria-hidden` inside it to avoid double
  reading.

## 5. States summary

| Who | Idle `0/N` | Counting | Done | Offline |
|---|---|---|---|---|
| Solo | button + | button + and Reset | check, `aria-disabled`, Reset | n/a |
| Leader | button + | button + and Reset (confirm) | check, `aria-disabled`, Reset (confirm) | works; pending marker |
| Member | read-only | read-only | read-only check | last known value; header shows state |
| Loading / unknown | no badge until position (and counts) is known | | | |
| Error | none: invalid counts are ignored silently (AC10) | | | |

No empty state (a verse without `repeat` has no badge) and no loading state of
its own.

### 5.1 Pending marker (leader, offline)
- A small hollow ring with a dot (`--size-dot` 10 px, `--color-text-muted`)
  at the badge's inline end inside the pill, plus the text in the accessible
  name ("not sent yet"). Not a colour-only cue: shape differs from the plus and
  the check. Disappears silently when delivered; delivery is not announced
  (it would be noise after N taps offline).
- A reconnect never re-announces the counts to the leader.

### 5.2 Reset in a group: confirmation
Reuses `ConfirmDialog` (`components/group/ConfirmDialog.tsx`), focus to the
dialog title on open and back to the badge on close.
- Title: "Reset the counter?"
- Body: "Everyone in the group will see it go back to 0."
- Actions: **Reset** (danger-neutral: `--color-accent`, not red, nothing is lost
  that can't be re-counted) and **Cancel**. Esc and the backdrop cancel.
- Solo: no dialog (F1 step 4).

## 7. Microcopy (en and he)

Keys are `repeat*`. `{verse}` is the verse's label (content text, in its own
bidi isolate) when it has one, else "verse {n}" where n is the verse's order
among the verses on this page (interface language). `{count}` and `{total}`
are numbers.

| Key | en | he |
|---|---|---|
| `repeatBadgeName` (button, c < N) | Repeat counter, {verse}: {count} of {total}. Tap to count. | מונה חזרות, {verse}: {count} מתוך {total}. אפשר להקיש כדי לספור. |
| `repeatBadgeNameDone` (done) | Repeat counter, {verse}: {total} of {total}. Done. | מונה חזרות, {verse}: {total} מתוך {total}. הושלם. |
| `repeatBadgeNamePending` (suffix, pending) | Not sent yet. | עוד לא נשלח. |
| `repeatReadOnlyName` (member, c < N) | Repeat counter, {verse}: {count} of {total}. The leader counts. | מונה חזרות, {verse}: {count} מתוך {total}. המוביל סופר. |
| `repeatReadOnlyNameDone` | Repeat counter, {verse}: {total} of {total}. Done. | מונה חזרות, {verse}: {total} מתוך {total}. הושלם. |
| `repeatResetName` | Reset counter, {verse} | איפוס המונה, {verse} |
| `repeatVerseN` (fallback for `{verse}`) | verse {n} | פסוק {n} |
| `repeatAnnounceCount` | {verse}: {count} of {total} | {verse}: {count} מתוך {total} |
| `repeatAnnounceDone` | {verse}: done, {total} of {total} | {verse}: הושלם, {total} מתוך {total} |
| `repeatAnnounceReset` | {verse}: reset to 0 of {total} | {verse}: אופס ל-0 מתוך {total} |
| `repeatResetTitle` | Reset the counter? | לאפס את המונה? |
| `repeatResetBody` | Everyone in the group will see it go back to 0. | כל חברי הקבוצה יראו אותו חוזר ל-0. |
| `repeatResetConfirm` | Reset | איפוס |
| (cancel) | reuse `cancel` | reuse `cancel` |

Style as earlier issues: short, says what to do, Hebrew in nominal or
neutral forms, no gendered verbs ("המוביל" is the existing leader term;
the architect should use the project's existing Hebrew word for leader).
No visible text other than the fraction on the badge itself; everything else
is in accessible names and announcements.

## 8. Accessibility

### 8.1 Semantics and names (AC17)
- Interactive badge: a real `<button>`. Its accessible name is
  `repeatBadgeName` (or the done version, plus the pending suffix when
  pending). The visible `c/N` and the icon are inside it; the visible text is
  contained in the name, so voice-control "click 3 of 7" matches. The fraction
  element is `dir="ltr"`.
- Member badge: a `<span>` containing the sentence `repeatReadOnlyName` as
  visually hidden text and the visible fraction `aria-hidden="true"`. It is
  plain text in the reading order immediately after the verse (the verse `<p>`
  comes first in the DOM, the cluster second), so a screen-reader user reads
  the verse then its count.
- Reset: a `<button>` with `repeatResetName`.
- The verse `<p>` is unchanged (#123 8.1).

### 8.2 Announcements (existing `LiveAnnouncer`, polite)
| Event | Message |
|---|---|
| Own tap (solo, leader) | `repeatAnnounceCount`; at N `repeatAnnounceDone` instead |
| Reset | `repeatAnnounceReset` |
| Remote change (member) | the same message, **throttled to at most one per second**: while changes arrive faster, only the latest value is kept and spoken once the second has passed. Completion is never dropped by the throttle: it replaces any pending message and is spoken |
| Join / reconnect with existing counts | none (the page announcement is enough); counts are in the badge names |
| Tap while done | none |
| Pending marker appear / disappear | none |

Own taps are not throttled by the app; the live region itself queues politely
and the screen reader reads the latest.

### 8.3 Focus and keyboard
- Tab order inside the page: verse (not focusable), badge, Reset; then the next
  block. The badge is the only new tab stop per counted verse (members: none).
- Enter and Space activate (native button); key repeat ignored (F5).
- Focus stays on the badge after a tap, including at N (it remains focusable,
  `aria-disabled`). After Reset (button disappears) focus moves to the badge;
  after the group confirm dialog closes, focus returns to the badge.
- Arrow-key page turns (item 7) must not fire from the badge: the badge
  ignores arrow keys as it does today for other focused controls, and Enter
  and Space never turn pages.
- Targets: badge and Reset at least 44 x 44 px with at least `--space-3`
  between them (4.3).

### 8.4 Reduced motion and zoom
- No animation is added beyond a `--duration-fast` background colour change
  on reaching done; with `prefers-reduced-motion: reduce` it is instant.
  Nothing slides, pulses or flashes; no count animation.
- 200 % zoom and large text: the cluster wraps below the verse (4.1); the
  badge grows in width with large digits; nothing is clipped or overlaps.
- No haptics, no sound (out of scope).

## 9. RTL and bidi (summary)
| Element | Direction |
|---|---|
| Verse `<p>` | the block's effective `dir` (unchanged) |
| Cluster placement | interface direction: inline end is left in RTL; a Hebrew verse in an English UI gets the cluster at the right |
| Fraction `c/N` | `dir="ltr"` isolate, always `3/7` |
| Icons | plus, check: symmetric. Reset arrow is **mirrored** in RTL (counter-clockwise reads as "back" in both) via a logical mirror (`scaleX(-1)` under `[dir=rtl]`) |
| Names and announcements | interface `lang` and `dir`; `{verse}` label isolated with the document's `dir`/`lang` |

## 10. Visual design: tokens

All reused from `apps/reader/src/styles/tokens.css`; **no new token and no new
colour**. Colours: `--color-surface`, `--color-surface-2`, `--color-border`,
`--color-text`, `--color-text-muted`, `--color-accent`,
`--color-accent-hover`, `--color-on-accent`, `--color-focus`. Type:
`--text-md`, `--weight-strong`. Space: `--space-2`, `--space-3`. Shape:
`--radius-pill`, `--hairline`, `--focus-ring`. Size: `--size-target`,
`--size-icon`, `--size-dot`. Motion: `--duration-fast`, `--easing`.
Logical properties only; CSS Modules (ADR 0002).

### Contrast (existing values, WCAG)
| Pair | Light | Dark | Need |
|---|---|---|---|
| text / surface (badge text) | 15.9:1 | 13.7:1 | 4.5:1 |
| text / surface-2 (hover) | 14.7:1 | 12.0:1 | 4.5:1 |
| on-accent / accent (done text, check) | 6.1:1 | 8.8:1 | 4.5:1 |
| border / surface (badge outline, UI) | 1.4:1 | 1.5:1 | not relied on: the fraction text and icon carry the meaning |
| text-muted / bg (Reset icon, pending marker, UI) | 6.3:1 | 7.8:1 | 3:1 |

(Ratios computed from the token values on 2026-12-03. The outline of the badge
is a hairline for shape only; the button is identified by its text, icon and
size, which pass.)

## 11. Acceptance criteria mapping

| AC | Where it shows up |
|---|---|
| AC1, AC2 | No UI (content and fingerprint). Sample uses `repeat` (AC19) |
| AC3 | 4.1 placement, 4.2 badge (44 px, tokens, both themes), 9 RTL/LTR |
| AC4 | F1, 4.2 (tap, Enter, Space; done is `aria-disabled`) |
| AC5 | F1 step 5: local, no storage; Reset clears |
| AC6 | 4.3 Reset (visible, keyboard, icon button with name) |
| AC7 | F1 step 5, F2: counts survive page turns |
| AC8 | F2, F3, 4.4 member badge shows the leader's count live |
| AC9 | F3 step 3: counts arrive with the page; no stale or `0/N` flash |
| AC10 | F5: invalid counts ignored silently, last good value kept |
| AC11, AC12 | No UI (payload, server) |
| AC13 | F3 step 4: preview is read-only and doesn't touch counts |
| AC14 | F2 handoff: badge changes role, count kept |
| AC15 | F4: last known value, pending marker (5.1), existing header indication |
| AC16 | F5 rapid taps, stops at N; read-only members can't write |
| AC17 | 8.1 names, 8.2 announcements (throttle, completion), icons for non-colour cues |
| AC18 | 7 microcopy (en and he) |
| AC19 | Sample text note at the top (Psalm 136, public domain) |
| AC20 | Testable hooks: roles (`button` vs plain), names (7), `aria-disabled` at N, the fraction text, `dir="ltr"` isolate, reset visible only when `c > 0` and allowed |
| AC21 | Docs: no UI; the architect lists microcopy keys in the reader docs |
| AC22 | 8.1: counts are numbers rendered as text children; names use text only |

## 12. Decisions needed (for the architect)

- **No design-system foundation decision** (ADR 0002 covers it); no new
  tokens.
- **Stable verse identity.** The badge and the announcements need a name for
  each counted verse (label or "verse n"); the count key is the architect's.
  The design assumes the badge can be told the verse's position among the
  page's verses.
- **Pending state source.** The leader's "not yet delivered" flag (5.1) must
  come from the position-sending code (queued write vs acknowledged).
- **Remote-change throttle** (8.2) lives in the announcer path or in the
  counter; it must keep the latest value and never drop completion.
- **Hebrew word for leader** in `repeatReadOnlyName`: use the project's
  existing term.

## 13. Open questions (defaults applied; the user may veto at Gate 2)

- **D1. Reset confirmation only in a group.** Solo resets at once; in a group
  Reset asks first because it changes everyone's screen and a mis-tap can
  undo a long count. Alternative: never confirm (simpler) or always confirm.
  Default: confirm in a group only.
- **D2. Member badge is plain text, not a disabled button.** Avoids a dead
  tab stop and an "unavailable" announcement. Alternative: a disabled-looking
  button. Default: plain text.
- **D3. Solo behaviour.** Solo (no group) behaves as the leader: interactive,
  local, with Reset, count starts at 0 on every load. Default as stated.
- **D4. Badge below the verse when narrow**, at the inline start, instead of
  always beside it. Default: wrap decides (4.1).
- **D5. Preview.** A previewing member sees the leader's live counts on the
  previewed page (read-only). Alternative: hide counts while previewing.
  Default: show them.
