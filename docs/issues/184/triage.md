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
