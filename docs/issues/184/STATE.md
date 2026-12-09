# State: #184 feat(reader): collapsible notes section linked to the page text, leader-synced
- Path: full
- Phase: architecture
- Branch: feat/184-reader-linked-notes
- PR: #192 (draft, base `feat/186-reader-inline-emphasis`)
- Plan approved by user: no
- Security-sensitive: yes (v3 `notes` content + peer-input position v3 decoder; see architecture.md 11)
- Review rounds: 0
- Last updated by: security
- Stack: #183 (PR #189, bottom) → #186 (PR #191) → #184 (this) → #190; merge bottom-up. Stacked on #186 (draft PR base `feat/186-reader-inline-emphasis`).
## Model log
- pm grooming: sonnet (default) → DONE
- architect architecture: opus (default) → DONE (run resumed after a usage-limit stop; nothing had been committed before)
- security plan: opus (rule) → PASS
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
## Open questions
- Gate 2: ADR 0038 options A-G (architecture.md 2).
- Gate 2: confirm no reader release between the #183 merge and the top of
  the stack (#190) (ADR 0038 G1, extends ADR 0036 D1).
- Follow-up (not in #184): notes syntax for the authoring aid (#125).
- Design defaults to revisit: off-screen "Show" banner, numbering that
  counts markers in flag-hidden blocks (design.md 11; ADR 0038 C1).
## Deviations from plan
- none
