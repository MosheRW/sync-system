# State: #184 feat(reader): collapsible notes section linked to the page text, leader-synced
- Path: full
- Phase: merged (571ff1c)
- Branch: feat/184-reader-linked-notes
- PR: #192 (ready for review, base `feat/186-reader-inline-emphasis`)
- Plan approved by user: yes (Gate 2, 2026-12-09: ADR 0038 A1-G1 as recommended)
- Security-sensitive: yes (v3 `notes` content + peer-input position v3 decoder; see architecture.md 11)
- Review rounds: 2
- Last updated by: triage
- QA verdict (round 1): PASS (audit, lint, typecheck, build, unit, e2e 55/55 all green; 14/14 AC met; review comment on PR #192)
- Stack: #183 (PR #189, bottom) → #186 (PR #191) → #184 (this) → #190; merge bottom-up. Stacked on #186 (draft PR base `feat/186-reader-inline-emphasis`).
## Model log
- pm grooming: sonnet (default) → DONE
- architect architecture: opus (default) → DONE (run resumed after a usage-limit stop; nothing had been committed before)
- security plan: opus (rule) → PASS
- engineer implement: opus (rule: security-sensitive plan) → stopped at chunk 4 on a usage limit (chunks 1-3 pushed, nothing stashed)
- engineer continue: opus (rule) → DONE (chunks 4-10, #185 merged in via feat/186)
- qa validation (round 1): opus (orchestrator choice) → PASS
- engineer fix round 1: opus (rule) → DONE (S1 from triage.md)
- qa validation round 2: opus (rule: round 2) → PASS
- triage round-2: opus (rule: orchestrator choice) → PASS
## Gate 1 decisions (user, 2026-12-08)
- All acceptance criteria approved; spec recommendations accepted.
- Note text allows bold/italic (#186 syntax) but no `[^id]` markers inside
  notes.
- A note referenced twice keeps one number.
- Limits: 20 notes per page, 80-char titles, 2000-char text (architect
  confirms against ADR 0004/0028; confirmed in ADR 0038 A1).
- An unknown marker id renders as literal text.
- Changing page resets all notes to collapsed.
- Several notes may be open at once; a marker tap opens the note and
  scrolls to it; a "back" link returns to the marker.
- Leader open/close forces the state for all members; members may toggle
  locally until the leader's next change; late joiners see the current
  state.
- Designer to design how a member sees a leader open/close (subtle,
  accessible) and the notes section placement in the default and the #183
  hanukca layouts (done: design.md 4.2, 4.4).
## Cross-stack dependency
- #185 (PR #188, branch `feat/185-finished-button`, ADR 0039): any
  `position.update` without `keepFinished: true` clears every member's
  finished flag. #184's note open/close and the repeat-count sends go
  through `apps/reader/src/group/same-page.ts` `sendSamePage()`, which sets
  `keepFinished` and compiles before and after #185 (architecture.md 5.3,
  ADR 0038 F1). No merge order required: whichever lands second merges
  `main` (no rebase) and resolves the conflicts in `apps/reader/src/group/*`
  keeping `sendSamePage` as the single same-page path.
## Gate 2 decisions (user, 2026-12-09)
- ADR 0038 accepted with every recommendation: A1 (1-20 notes `{id,title,text}`),
  B1 (refuse unknown markers and markers in notes), C1 (numbering counts
  flag-hidden markers, then unreferenced notes), D1 (position v3 only for
  books with notes, at most 1375 bytes), E1 (member override until the
  leader changes that note; page change resets), F1 (`sendSamePage` with
  `keepFinished` for same-page updates only), G1 (v3 freezes at the first
  release after #190). Design defaults as in design.md.
## Fix round 1 (engineer, 2026-12-10)
- Merged origin/feat/186-reader-inline-emphasis (#183 and #186 round 1
  fixes).
- S1: `deep-link.test.ts` dispatches a `hashchange` with `#note-r1-0`
  through `stripLaterTickets`: the hash stays, `replaceState` and
  `onIgnored` are never called. Test only; the code was already correct.
- Q3 resolved (user, 2026-12-10): on reconnect, a note the leader changed
  while the member was away keeps the glow and the announcement, as built
  (architecture 4.5). Design F6.1 ("apply silently") is superseded for
  the reconnect case. No code change.
## QA verdict (round 2, 2026-12-10)
- PASS. Top-of-stack checks (aa28e1c) all exit 0: audit, lint,
  typecheck, build, test (reader 2779 passed), reader e2e 64/64. Reader
  unit tests on this branch tip (aa027fe): 2667 passed, 4 skipped.
- S1 resolved: changing the ticket prefix check in `deep-link.ts` to `#`
  fails the new `#note-r1-0` hashchange test.
- Q3 reconnect decision (user, keep glow + announce) is recorded in this
  file; behaviour unchanged. Advisory: `design.md` F6.1 still says
  "silently" for reconnect and no unit test pins the reconnect
  announcement (only the open state).
- 14/14 acceptance criteria still met. No co-author trailers on the 24
  commits (session policy). Review comment on PR #192.
## Triage round 2 (2026-12-10, after the merge of PR #192)
- 3 findings: Q4/Q5 (QA advisory: design F6.1 still says "silently";
  no test pins the reconnect glow and announcement) → FOLLOW-UP-LATER,
  one group drafted in triage.md; S2 (the `#note-…` fragment test) →
  DISMISS, already on main (`deep-link.test.ts:55`, b5e9193).
## Open questions
- Follow-up #194 (not in #184): notes syntax for the authoring aid.
## Deviations from plan
- #186's fixtures and sample used `[^n1]` as a placeholder with no note,
  which B1 refuses: escaped to `\[^n1]` in `content/samples/emphasis-mixed.json`,
  `test/fixtures/fingerprint-vector-v3-inline.json` and
  `test/fixtures/author/emphasis-mixed.txt`; their fingerprints, the README
  vector and the pinned tests updated (commit 212c0bc).
- `pageNoteCounts(doc)` helper added to `content/notes.ts` (the decoder's
  per-page note counts).
- "Back to the text" finds the marker with a `[data-note-ref]` query on the
  page instead of a ref map.
- The note region fades in on open (keyframe) instead of animating its
  height; reduced motion turns it off.
- The note banner's title is a `dir="auto"` isolate.
- The title button's `aria-describedby` points at its own aria-hidden "Only
  on your screen" tag.
- Solo note state lives in `useGroupNotes` while groups are on
  (`useSoloNotes` otherwise); the #185 `viewIndex` state in `GroupReading`
  doubles as the notes' screen page after the merge.
- Two fixes found by the browser test: a space between the note number and
  its title in the accessible name (e3bcc08), and `data-own-keys` on the
  note buttons so Space never turns the page (a13b35e).
- Security L1: one note announcement a second globally and at most one note
  banner a second; L2: element IDs prefixed `note-` with the ID filtered to
  `[A-Za-z0-9_-]`; L3: an ID is quoted in a message only after it passed the
  pattern check.
- `samples/notes-mixed.json` has a `repeat` verse so the browser test covers
  counts and notes on one v3 position.
