# State: #184 feat(reader): collapsible notes section linked to the page text, leader-synced
- Path: full
- Phase: design
- Branch: feat/184-reader-linked-notes
- PR: none
- Plan approved by user: no
- Security-sensitive: no (touches the group position message; plan review if the architect adds input handling)
- Review rounds: 0
- Last updated by: designer
- Stack: #183 (bottom) → #186 → #184; merge bottom-up. Stacked on #186.
## Model log
- pm grooming: sonnet (default) → DONE
## Gate 1 decisions (user, 2026-12-08)
- All acceptance criteria approved; spec recommendations accepted.
- Note text allows bold/italic (#186 syntax) but no `[^id]` markers inside
  notes.
- A note referenced twice keeps one number.
- Limits: 20 notes per page, 80-char titles, 2000-char text (architect
  confirms against ADR 0004/0028).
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
## Open questions
- none blocking; design defaults to revisit: off-screen "Show" banner,
  numbering that counts markers in flag-hidden blocks (design.md 11).
## Deviations from plan
- Possible merge overlap: parallel session works #185 ("finished" button, protocol/server change) touching apps/reader/src/group/*. Expect conflicts in the position message code; rebase/merge order to be handled by the architect.
