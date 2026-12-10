# Triage: #184 reader linked notes (PR #192)

Stack (merge bottom-up): #183 PR #189 → #186 PR #191 → #184 PR #192 →
#190 PR #193. Fixes land on the lowest branch that owns the code and are
merged upward.

## Round 1

Inputs: security code review round 1 (PASS, 1 low advisory) and QA round 1
(PASS, 3 notes) on PR #192.

### Counts
- Findings: 4 (REAL 4, NOISE 0, UNSURE 0); Q1 is a duplicate of S1
- FIX-NOW 2 (S1, with Q1 folded in), FOLLOW-UP-NOW 0, FOLLOW-UP-LATER 0, ACCEPT 1, DISMISS 0, ASK-USER 1

### Findings

| ID | Source | Severity (reported → rated) | Verdict | Disposition | Evidence | Reason |
|---|---|---|---|---|---|---|
| S1 | security (PR #192) A1 | low → low | REAL | FIX-NOW (`feat/184-reader-linked-notes`) | `apps/reader/test/deep-link.test.ts:40-44` only covers `#chapter-2` through `takeQrTicket`. There is no `stripLaterTickets` (hashchange) case with a `note-…` fragment. The behaviour is correct (`src/group/deep-link.ts:35`, `startsWith('#t=')`). | Plan advisory L2 asked for this exact test. It's a test gap, not a bug, and costs about 10 lines: dispatch `hashchange` with `#note-r1-0` through `stripLaterTickets`, then expect no `replaceState`, no `onIgnored` call, and the hash unchanged. It pins the coupling between the marker id prefix and the ticket prefix. |
| Q1 | QA (PR #192) note 1 | note | REAL | FIX-NOW, same item as S1 | Same as S1 | Duplicate of S1. |
| Q2 | QA (PR #192) note 2 | note → none | REAL | ACCEPT | On this branch, `apps/reader/test/group-repeat.test.tsx:367-382` sends counts only with `notes: []`. The e2e test "repeat counts and notes reach the member together" covers a non-empty set. On `feat/190-reader-section-repeat`, `group-repeat.test.tsx:447` asserts `{ v: 3, pageIndex: 0, counts: [0, 1, 0, 0, 0, 0], notes: [0] }` for a section tap, which goes through the same `send` path. | The composition is covered by e2e here and by a unit test at the top of the stack, which merges together with this PR. A duplicate unit test adds nothing. |
| Q3 | QA (PR #192) note 3 | design nuance → low | REAL | ASK-USER | `design.md` F6.1: on join **or reconnect**, notes take the leader's state "silently (no glow, no banner, no announcement)". `architecture.md` 4.5 and `src/notes/state.ts:67-94`: the last leader state is kept across a reconnect, so a note the leader changed while the member was away is reported (glow and polite announcement) when the member is back on the same page. A late join is silent, as designed. | The approved plan and the design disagree, and choosing between them is a product decision, not a bug. |

### Follow-up groups
None.

### ASK-USER
- **Q3:** When a member reconnects and the leader opened or closed a note while they were away, should the member hear and see that change?
  - (a) Keep as built (architecture 4.5): the changed notes glow and get one polite announcement, so the member notices what changed. **Recommended**: the member missed the change, and announcements are already capped at 1 per second.
  - (b) Follow design F6.1: apply silently on reconnect, like a late join. This needs a small fix on `feat/184-reader-linked-notes` (drop the "leader change" report for the first leader state after a rejoin) plus a test.

## Review round 2

PR #192 was already merged into `main` (571ff1c) when this ran, so no
item can be `FIX-NOW`. Everything was verified against `main`.

Inputs: security code review round 2 (PASS, 0 findings), QA round 2 (PASS,
1 advisory in two parts) on PR #192. At the user's request, this round also
re-checks security's round-1 low A1 (the `#note-…` fragment test).

### Counts
- Findings: 3 (REAL 2, NOISE 1, UNSURE 0)
- FIX-NOW 0, FOLLOW-UP-NOW 0, FOLLOW-UP-LATER 2, ACCEPT 0, DISMISS 1, ASK-USER 0

### Findings

| ID | Source | Severity (reported → rated) | Verdict | Disposition | Evidence | Reason |
|---|---|---|---|---|---|---|
| Q4 | QA round 2, advisory (part 1) | advisory → low | REAL | FOLLOW-UP-LATER (group A) | `docs/issues/184/design.md:59-62` (F6.1) still says notes apply on reconnect "silently (no glow, no banner, no announcement…)". `design.md:185` says the same for late join only, which is correct. The user's Q3 decision (keep the glow and the announcement) is recorded only in `STATE.md:61-64`. | This is a docs mismatch, not a behaviour bug. A future reader could take the built behaviour for a bug. A one-line note in F6.1 fixes it. |
| Q5 | QA round 2, advisory (part 2) | advisory → low | REAL | FOLLOW-UP-LATER (group A) | `test/group-notes.test.tsx:213-219` (D3) and `e2e/notes.spec.ts:105-124` check only the open state after a reconnect. `test/notes-state.test.ts:104-113` checks overrides but not `changes.items`. The real path reports the change: `src/notes/state.ts:67-94` keeps `leader` across a rejoin (`forGroup` is a no-op for the same `groupId`), and `packages/client/src/client.ts:2357-2380` (`#admitted`) sets `status: 'active'` and the position in one `#startGroup` update. So `watching` (`src/group/use-group-notes.ts:279`) is true when the diff lands (`:286-290`). The D3 unit test, however, follows while still `rejoining`. In that state `watching` is false, so the hook marks the change as handled with no glow and no announcement. | The user decided this behaviour, but nothing pins it. Two things keep it working today: the client's single update on resume and the order of the two effects. A regression would turn reconnect silent and no test would fail. The value is low and the behaviour is correct now, so this is not urgent. |
| S2 | security round-1 A1, re-raised for this round (same item as round-1 S1) | low → none | NOISE (already handled) | DISMISS | `apps/reader/test/deep-link.test.ts:55-67`, "ignores a note marker fragment (hashchange, #184 L2)". It dispatches `hashchange` with `#note-r1-0` through `stripLaterTickets` and expects the hash kept, no `replaceState` and no `onIgnored`. Commit `b5e9193`; `git merge-base --is-ancestor b5e9193 origin/main` → on main. QA round 2 mutation check: loosening the `#t=` prefix in `deep-link.ts` to `#` fails this test. Security round 2 reviewed it: 0 findings. | The exact `#note-…` fragment shape is already pinned on `main`. Nothing is left to do. |

Not run here: the reader unit tests (the worktree has no `node_modules`,
and installing is out of scope). S2 rests on the test source above, on
QA's round-2 mutation check and on the full suite passing at `aa28e1c`.

### Follow-up groups (drafts for `pm`)
Duplicate search: `gh issue list --state open --search "reconnect note"` → none.
The open issues (#194, #195, #200) cover other areas.

- **A (later): `test(reader): pin the reconnect glow and announcement for leader note changes`**
  - Problem: the user decided (Q3, 2026-12-10) that a note the leader
    changed while a member was away glows and is announced after the
    reconnect. No test pins this. The D3 unit test follows while
    `rejoining`, where feedback is off, and `design.md` F6.1 still says
    "silently".
  - Findings: Q4, Q5
  - Acceptance criteria:
    1. A `group-notes.test.tsx` case resumes a member the way the client
       does (status `active` and the new position in one update, same
       page, the leader changed a note meanwhile). It asserts the row
       glows and one polite "The leader opened note …" announcement is
       made.
    2. A late join (no earlier leader state) is still asserted silent: no
       glow, no announcement.
    3. `docs/issues/184/design.md` F6.1 notes that reconnect keeps the glow
       and the announcement for changed notes (user decision, 2026-12-10),
       and that late join stays silent.

### ASK-USER
None.
