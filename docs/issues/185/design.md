# Design: finished button (#185)

Spec: `docs/issues/185/spec.md`. Reader app only (`apps/reader`). No new screens and no new design-system pieces: one slot in the page-nav bar, one switch row in the leader's controls. The reader is bilingual (`src/i18n/en.ts`, `he.ts`, ADR 0003), so every string below has Hebrew, and the layout is checked in RTL.

## 1. Who and why
- Member: reading along, wants to signal "I'm done" with one tap, no speaking, and to take it back if mistaken.
- Leader: reading aloud, glances at the bottom bar to decide when to turn the page. Wants a number, not names.
- Both are on phones mostly, one-handed, often looking at the text, not the UI. So: one big tap target, no dialogs, no motion.

## 2. Flows
Member
1. Page shows in the nav bar a row with the "Finished" button, unpressed.
2. Tap: button turns pressed at once (filled, check icon, `aria-pressed="true"`). Goal achieved.
3. Tap again: back to unpressed (free toggle, no confirm).
4. Leader turns the page (group move): button returns to unpressed. Nothing is announced beyond the existing "Page n of N".
5. Disconnect: button inactive while not connected. On reconnect/resume it is unpressed (server cleared the flag).
6. Rate limited (`RATE_LIMITED`): button reverts to its last confirmed state and a one-line note shows under the row: "Too fast. Try again in a moment." (`role="status"`, clears after `retryAfterMs` or the next successful press). Reuses the `ActionErrorLine` wait idea but quieter.
7. Leader switches the feature off: the row disappears. If focus was on the button, focus moves to the article (existing `focusArticle`). A polite announcement says why.
8. Member is looking at a page other than the group's current one (after "Stay here", `follow.ts`): the row is hidden, because "finished" refers to the group's page. It returns when they are back on it.

Leader
1. Members present and feature on: the bar shows `7/12 finished`, updating live.
2. Leader turns the page: shows `0/12 finished`.
3. 0 members connected, or feature off, or the leader is previewing pages: the row is not rendered (no `0/0`).
4. Everyone finished: count shows `12/12 finished` with a check icon and accent colour, and one polite announcement (see 5).
5. The same `N/T finished` line also shows in the Group sheet / panel under the switch, with the same hide rules.
6. Switch: in the leader controls (Group sheet and the 1024 px panel), next to Lock group, a switch row "Finished button for members". Tap toggles at once; pending state while the request is in flight; errors under it.

## 3. Placement and component list
| Piece | Where | New or reuse |
|---|---|---|
| `FinishedRow` (container) | A new optional `extra` slot in `PageNav` (`components/PageNav.tsx`), rendered between the progress bar and the prev/next buttons, inside the sticky `.nav`. `ReadingScreen` gets one pass-through prop `navExtra?: ReactNode`; `GroupReading` supplies it. | New, tiny |
| `FinishedButton` (member) | Inside the row | New, `components/group/FinishedControl.tsx` |
| `FinishedCount` (leader) | Inside the row | New, same file |
| `FinishedCount` (second instance) | Leader Group sheet and 1024 px panel, directly under `FinishedSwitch` (same `controls` fragment in `GroupReading.tsx`) | Same component, no new code |
| `FinishedSwitch` (leader setting) | `controls` fragment in `GroupReading.tsx` beside `<LockControl>` | New, same file; reuses the `role="switch"` row look from `components/WhatToShowSheet.tsx` / `components/Flags.module.css` (`.switchRow`, `.track`, `.thumb`, `.stateWord`) |

Why the nav bar and not the header or overlay: it is the "page controls" the spec names, it is sticky so it is always reachable, it sits at the thumb, and nothing in the header/code strip/overlay (where #183, #186, #184 and the group work happen) needs to change. Files touched by this design: `PageNav.tsx`, `ReadingScreen.tsx` (one prop), `GroupReading.tsx` (supply slot and switch), `i18n/en.ts`, `i18n/he.ts`, one new component file and its CSS module.

## 4. Layout (text wireframes)
Member, unpressed / pressed (nav bar, bottom of screen, 360 px):
```
+--------------------------------------+
| ==============------------ progress   |
|        [  Finished  ]                |   <- row, centred, 44 px min
| [< Previous]                [Next >] |
+--------------------------------------+
        pressed:  [ check Finished ]  (filled)
```
Leader:
```
|          7/12 finished               |   <- row, centred text
| [< Previous]                [Next >] |
```
- Row: `display:flex; justify-content:center; align-items:center; min-block-size: var(--size-target); padding-block: var(--space-1); max-inline-size` like `.navButtons` (`--measure-text` + 2 * `--space-8`). Row is rendered only when it has content, so the bar keeps its normal height otherwise.
- Nav bar grows by about 44 px on phones while the row shows. Acceptable; text area is scrollable and the bar was 56 px. If the architect finds this too tall for landscape phones, fall back to placing the button in the centre of `.navButtons` (hidden text label under 360 px). Not recommended.
- The row is direction-neutral: centred, so it needs no mirroring. Its text uses the interface direction (`dir={uiDir}` like the nav labels), the same as the existing nav labels, not the document direction.

## 5. Component specs

### FinishedButton (member)
Anatomy: `<button type="button" aria-pressed>` with a check icon (inline SVG, 20 px, `aria-hidden`, shown only when pressed; space reserved so the width does not jump) and the label.
Label: constant "Finished" (he: "סיימתי"). The accessible name never changes; `aria-pressed` carries the state, so screen readers say "Finished, toggle button, pressed".

| State | Look | Behaviour |
|---|---|---|
| Unpressed | `background: transparent`, `1px solid var(--color-accent)`, text `var(--color-accent)`, radius `--radius-pill`, `min-block-size: var(--size-target)`, `padding-inline: var(--space-6)`, weight `--weight-strong` | tap presses |
| Hover | `background: var(--color-accent-subtle)` | |
| Pressed | `background: var(--color-accent)`, text `var(--color-on-accent)`, check icon visible | tap unpresses |
| Focus-visible | existing focus ring (`--color-focus`) as other nav buttons | Enter / Space toggle (native button) |
| Sending (in flight) | pressed/unpressed look is already the new value (optimistic); `aria-disabled="true"`, opacity unchanged, no spinner (the call is short) | clicks ignored but still focusable, like `Button` `pending` in `controls.tsx` |
| Not connected / reconnecting | `aria-disabled="true"`, muted text `--color-text-muted`, border `--color-border`, unpressed | focusable; no click effect |
| Error (rate limited) | reverts to confirmed state; note under row | note `role="status"`, `--color-text-muted`, small text |

State is not colour alone: pressed adds the fill, the check icon and `aria-pressed`. Contrast: unpressed accent text on `--color-bg`/`--color-surface` and `--color-on-accent` on `--color-accent` are existing token pairs already used by primary buttons, in light and dark. No new tokens.
Reduced motion: no transition beyond the existing `background` colour change (no transform or animation).

### FinishedCount (leader)
- Text: `7/12 finished` (en), he: `סיימו 7 מתוך 12`. Numbers are wrapped in `<bdi dir="ltr">` so they do not reorder in Hebrew; the sentence follows the interface direction.
- Style: `font-size` as nav labels, `--color-text-muted`; when `finished === total` : `--color-positive` plus a check icon (not colour alone) and `font-weight: var(--weight-strong)`.
- Accessible text: a visually-hidden full phrase "7 of 12 finished" with the visual `7/12 finished` marked `aria-hidden`, so it is not read "7 slash 12".
- No pending or error state (display only). While the leader is disconnected the last value stays, muted; on resume it refreshes from the server (the existing connection banner already explains the state).
- Hidden entirely when: total is 0, feature off, previewing pages.
- Second instance in the Group sheet/panel under the switch: same component, left-aligned in the stack (`styles.muted` spacing), same hide rules. It is never a live region and has no announcement of its own; the single "Everyone has finished this page." message in section 6 stays the only one, fired once from shared state, not per instance. The all-finished check icon and colour apply to both.

### FinishedSwitch (leader setting)
- A switch row, `role="switch"` `aria-checked`, same markup/CSS as `FlagSwitch`: label "Finished button for members", state word "On"/"Off" (visual only), track and thumb. Under it a muted hint (via `aria-describedby`): "Members can tell you quietly when they have finished a page. You only see a count." Hint is always shown (one line).
- States: default, hover, focus-visible, pending (`aria-disabled`, thumb at the target position, no spinner), error (`ActionErrorLine` under it, `role="alert"`, same as Lock), inactive while `error.waitLeft > 0`.
- Succeeded: polite announcement via the shared `announce`: "Finished button is on for members." / "Finished button is off for members."
- Switching off hides the leader's count immediately; switching on shows `0/<total>`.
- Keyboard: Space/Enter, native button.

## 6. Accessibility and live regions
- The member button: native button, `aria-pressed`, 44 px target, visible focus, no focus loss on press or page reset. Pressing does not need an extra announcement; the screen reader says the new state itself. The reset on page change is already covered by "Page n of N"; no second message.
- The leader count is not a live region: announcing every change in a 12 to 100 person group would spam. It stays readable by moving to it. Instead the shared polite region gets one message per page, when everyone has finished: "Everyone has finished this page." (he: "כולם סיימו את העמוד."). Rules: only when total >= 2... exactly when `finished === total && total > 0`, fired once after the count has been stable for 1 second, not again until the leader changes page, never on reset to 0, and not within 100 ms of a page announcement (existing `ReadingScreen` rule). If the count drops and rises again on the same page it is not repeated.
- Members who lose the button because the leader switched it off hear: "The leader turned off the finished button." (polite, same shared region); when it turns on again nothing is announced.
- Switch: name, role, state, hint as above. All colour changes also have a non-colour cue.
- Zoom 200%: row wraps; the button keeps its width (`white-space: nowrap`, row can stack under the count if both ever appear; they never appear together).

## 7. Microcopy
Keys are proposals; the engineer matches the file's naming.
| Key | en | he |
|---|---|---|
| `finishedButton` | Finished | סיימתי |
| `finishedCount` | `{finished}/{total} finished` | סיימו `{finished}` מתוך `{total}` |
| `finishedCountSpoken` | `{finished} of {total} finished` | סיימו `{finished}` מתוך `{total}` |
| `finishedTooFast` | Too fast. Try again in a moment. | מהר מדי. אפשר לנסות שוב עוד רגע. |
| `finishedSwitchLabel` | Finished button for members | כפתור "סיימתי" לחברי הקבוצה |
| `finishedSwitchHint` | Members can tell you quietly when they have finished a page. You only see a count. | חברים יכולים לסמן בשקט שסיימו את העמוד. אתה רואה רק מספר. |
| `finishedOn` / `finishedOff` (state word) | On / Off | פועל / כבוי |
| `announceFinishedOn` | Finished button is on for members. | כפתור "סיימתי" פועל אצל החברים. |
| `announceFinishedOff` | Finished button is off for members. | כפתור "סיימתי" כבוי אצל החברים. |
| `announceFinishedAll` | Everyone has finished this page. | כולם סיימו את העמוד. |
| `announceFinishedMemberOff` | The leader turned off the finished button. | המנהיג כיבה את כפתור "סיימתי". |
Hebrew wording should be checked against the existing leader term in `he.ts` ("המנהיג" vs another word) by the engineer; use whatever the file already uses for "leader". The switch uses the existing leader-action error strings through `leaderActionError`.

## 8. Mapping: acceptance criteria to UI
| Criterion | Where |
|---|---|
| Member sees unpressed button; press/unpress toggles visibly | `FinishedButton`, section 5 |
| Member never sees count | Only `FinishedCount` shows numbers, rendered for the leader only |
| Leader has no button | Row renders `FinishedCount` for the leader, `FinishedButton` for members |
| Leader count beside page controls, live | `FinishedCount` in the nav row |
| Hidden with 0 members; leader excluded from denominator | Row not rendered when total is 0 (the numbers come from the server) |
| No names anywhere | Only two numbers are shown or announced |
| Reset on page change; back to 0 | Button returns to unpressed; count shows `0/<total>`; no extra announcement |
| Disconnect/reconnect/resume; late joiner | Button inactive while offline, unpressed after; leader count refreshes from the server on resume |
| Leader switch: default on, toggle, off hides all, live update for members | `FinishedSwitch`; members' row disappears with a polite announcement |
| Switch survives hand-off/resume | Switch reads the group setting, so it shows the right state for a new leader (data in architecture) |
| Rate limit, `RATE_LIMITED` | Member note "Too fast..." with revert, flow 6 |
| Count flooding bounded | Display shows the latest value only; no live region; one announcement per page at most |
| Reader UI tests for button states and count | State table (section 5) is the test list: unpressed, pressed, sending, offline, off, rate limited, count hidden at 0, count `n/t`, all-finished |

## 9. Decisions needed (for the architect)
- None for the design system: no new tokens, no new library. All styling is CSS modules with existing tokens (ADR 0002).
- The architect should decide whether member presses get an acknowledgement from the server (this design assumes either an ack or an optimistic update with rollback on error; the "sending" state exists only if there is an ack).
- Where the group-level `finishedEnabled` setting and the count/own flag are exposed to the UI (a hook in `@mosherw/sync-system-react` or a reader-side hook); the design only needs: `enabled`, `ownPressed`, `finished`, `total`, `connected`, `press(next)`, `setEnabled(next)`.

## 10. User decisions
- Hide the member's button when the member is on a page other than the group's current one (flow 8): confirmed.
- The leader's Group sheet also shows the `N/T finished` count next to the on/off switch, same hide rules, not a live region, no duplicate announcements.

## 11. Open questions
- None for the user. For the architect: server ack vs optimistic update, and which hook exposes the finished state (section 9).
