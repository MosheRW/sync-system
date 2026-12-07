# State: #184 feat(reader): collapsible notes section linked to the page text, leader-synced
- Path: full
- Phase: grooming
- Branch: feat/184-reader-linked-notes
- PR: none
- Plan approved by user: no
- Security-sensitive: no (touches the group position message; plan review if the architect adds input handling)
- Review rounds: 0
- Last updated by: pm
- Stack: #183 (bottom) → #186 → #184; merge bottom-up. Stacked on #186.
## Model log
- pm grooming: sonnet (default) → DONE
## Open questions
- Note text syntax, per-page reset of leader state, limits, duplicate marker numbering (recommendations in spec).
## Deviations from plan
- Possible merge overlap: parallel session works #185 ("finished" button, protocol/server change) touching apps/reader/src/group/*. Expect conflicts in the position message code; rebase/merge order to be handled by the architect.
